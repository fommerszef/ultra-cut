import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type {
  CutRange,
  PacingPreset,
  PresetName,
  Settings,
  SilenceManagement,
  SilenceRange,
} from "../../../shared/types";
import type { AudioProfile } from "../lib/audioProfile";
import { totalDuration } from "../lib/audioProfile";
import type { AnalysisResult } from "../lib/audioAnalysis";
import { startTimelinePlayback } from "../lib/timelineAudio";
import {
  BUILT_IN_PRESETS,
  BUILT_IN_PRESET_ORDER,
  pacingEquals,
} from "../lib/presets";
import { clamp, formatDuration, formatTime } from "../lib/format";
import { Waveform } from "./Waveform";
import { RangeScrubber } from "./RangeScrubber";
import {
  Chip,
  Disclosure,
  Field,
  NumberField,
  SegmentedTabs,
  Slider,
  Toggle,
  type Option,
} from "./controls";
import {
  AutoIcon,
  CheckIcon,
  CloseIcon,
  ExtractIcon,
  InfoIcon,
  KeyboardIcon,
  LiftIcon,
  MarkerIcon,
  MinusIcon,
  MuteIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  RefreshIcon,
  WarningIcon,
} from "./icons";

const SPEEDS = [1, 1.2, 1.5, 1.7, 2];
/** Powers of two; the usable top end depends on the range length. */
const ZOOM_LEVELS = [1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024, 2048, 4096];
/** Deepest zoom shows at least this much timeline, enough to judge a pause. */
const MIN_VIEW_SEC = 2;

const maxZoomIndexFor = (focusSpan: number) => {
  let index = 0;
  while (
    index < ZOOM_LEVELS.length - 1 &&
    focusSpan / ZOOM_LEVELS[index + 1] >= MIN_VIEW_SEC
  ) {
    index++;
  }
  return index;
};

/** Premiere's own words: Extract = ripple delete, Lift = leave a gap. */
const MODE_OPTIONS: Option<SilenceManagement>[] = [
  {
    value: "remove",
    label: "Extract",
    hint: "Remove silences and close the gaps on every track (ripple delete)",
    icon: <ExtractIcon size={14} />,
  },
  {
    value: "remove_keep_spaces",
    label: "Lift",
    hint: "Remove silences and leave a gap of the same length",
    icon: <LiftIcon size={14} />,
  },
  {
    value: "mute",
    label: "Disable",
    hint: "Disable the silent audio segments; video and duration stay",
    icon: <MuteIcon size={14} />,
  },
  {
    value: "keep",
    label: "Markers",
    hint: "Only drop red markers on the timeline; nothing is edited",
    icon: <MarkerIcon size={14} />,
  },
];

const MODE_VERB: Record<SilenceManagement, string> = {
  remove: "Extract",
  remove_keep_spaces: "Lift",
  mute: "Disable",
  keep: "Mark",
};

const MODE_ICON: Record<SilenceManagement, ReactNode> = {
  remove: <ExtractIcon />,
  remove_keep_spaces: <LiftIcon />,
  mute: <MuteIcon />,
  keep: <MarkerIcon />,
};

export const SHORTCUTS_HELP = [
  "Space — play / pause",
  "J / K / L — back 5 s / pause / play",
  "← / → — 1 s (Shift: 5 s)",
  "Home / End — range start / end",
  "I / O — set cut range start / end",
  "= / − — zoom in / out, \\ — fit",
  "Wheel over waveform — scroll, Ctrl/Alt + wheel — zoom",
  "Drag the cyan line — noise threshold",
].join("\n");

export type RunOutcome = {
  kind: "success" | "warning" | "error";
  title: string;
  detail?: string;
};

const OUTCOME_ICON = {
  success: <CheckIcon />,
  warning: <WarningIcon />,
  error: <WarningIcon />,
};

export const SettingsPage = ({
  profile,
  settings,
  onSettingsChange,
  customPresets,
  activeCustomName,
  onSelectPreset,
  onSelectCustomPreset,
  onAddPresetClick,
  onManagePresetsClick,
  onCalculateThreshold,
  silences,
  cuts,
  noCutsReason,
  rangeStartSec,
  rangeEndSec,
  onRangeChange,
  onExecute,
  executeDisabledReason,
  onClearMarkers,
  busy,
  outcome,
  onDismissOutcome,
  onShowDetails,
  analysis,
  stale,
  onReanalyze,
  onClearPreviewCache,
}: {
  profile: AudioProfile;
  settings: Settings;
  onSettingsChange: (settings: Settings) => void;
  customPresets: PacingPreset[];
  activeCustomName: string | null;
  onSelectPreset: (preset: Exclude<PresetName, "custom">) => void;
  onSelectCustomPreset: (preset: PacingPreset) => void;
  onAddPresetClick: () => void;
  onManagePresetsClick: () => void;
  onCalculateThreshold: () => void;
  silences: SilenceRange[];
  cuts: CutRange[];
  noCutsReason: string | null;
  rangeStartSec: number;
  rangeEndSec: number;
  onRangeChange: (startSec: number, endSec: number) => void;
  onExecute: () => void;
  /** Non-null keeps the primary button locked and explains why. */
  executeDisabledReason: string | null;
  onClearMarkers: (() => void) | null;
  busy: boolean;
  outcome: RunOutcome | null;
  onDismissOutcome: () => void;
  onShowDetails: () => void;
  analysis: AnalysisResult | null;
  stale: boolean;
  onReanalyze: () => void;
  /** Drops decoded audio kept for in-panel preview (peaks stay). */
  onClearPreviewCache: (() => void) | null;
}) => {
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [zoomIndex, setZoomIndex] = useState(0);
  const [playheadSec, setPlayheadSec] = useState(rangeStartSec);
  const [viewStartSec, setViewStartSec] = useState(rangeStartSec);
  const [playbackEpoch, setPlaybackEpoch] = useState(0);
  const playheadRef = useRef(playheadSec);
  playheadRef.current = playheadSec;
  const playbackRef = useRef<{ stop: () => void } | null>(null);
  const waveformPanelRef = useRef<HTMLElement | null>(null);
  const waveformFrameRef = useRef<HTMLDivElement | null>(null);
  const zoomIndexRef = useRef(zoomIndex);
  zoomIndexRef.current = zoomIndex;
  const viewRef = useRef({
    clampedViewStart: 0,
    viewDurationSec: 0.1,
    focusSpan: 0.1,
    rangeStartSec: 0,
    rangeEndSec: 0,
  });

  // Zoom 1x = the current cut range fills the waveform (not the whole
  // sequence). That way an empty head before the first clip never dominates.
  const focusSpan = Math.max(rangeEndSec - rangeStartSec, 0.1);
  const maxZoomIndex = maxZoomIndexFor(focusSpan);
  const effectiveZoomIndex = Math.min(zoomIndex, maxZoomIndex);
  const zoom = ZOOM_LEVELS[effectiveZoomIndex];
  const viewDurationSec = focusSpan / zoom;
  const maxViewStart = Math.max(rangeStartSec, rangeEndSec - viewDurationSec);
  const clampedViewStart = clamp(viewStartSec, rangeStartSec, maxViewStart);
  viewRef.current = {
    clampedViewStart,
    viewDurationSec,
    focusSpan,
    rangeStartSec,
    rangeEndSec,
  };

  /** Zoom while keeping an anchor time under the same spot in the viewport. */
  const zoomToIndex = useCallback((nextIndex: number, anchorSec?: number) => {
    const view = viewRef.current;
    const currentIndex = Math.min(
      zoomIndexRef.current,
      maxZoomIndexFor(view.focusSpan)
    );
    const next = clamp(nextIndex, 0, maxZoomIndexFor(view.focusSpan));
    if (next === currentIndex) return;
    const nextViewDuration = view.focusSpan / ZOOM_LEVELS[next];
    const nextMaxStart = Math.max(
      view.rangeStartSec,
      view.rangeEndSec - nextViewDuration
    );
    const anchor = clamp(
      anchorSec ?? playheadRef.current,
      view.rangeStartSec,
      view.rangeEndSec
    );
    const ratio =
      view.viewDurationSec > 0.001
        ? clamp((anchor - view.clampedViewStart) / view.viewDurationSec, 0, 1)
        : 0.5;
    setZoomIndex(next);
    setViewStartSec(
      clamp(anchor - ratio * nextViewDuration, view.rangeStartSec, nextMaxStart)
    );
  }, []);

  // New analysis: park at the range start, zoom out to the full range.
  useEffect(() => {
    setZoomIndex(0);
    setViewStartSec(rangeStartSec);
    setPlayheadSec(rangeStartSec);
    setPlaying(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile]);

  // Keep the viewport and playhead inside the range when the scrubber moves.
  useEffect(() => {
    setViewStartSec((current) =>
      clamp(current, rangeStartSec, Math.max(rangeStartSec, rangeEndSec - focusSpan / zoom))
    );
    setPlayheadSec((current) => clamp(current, rangeStartSec, rangeEndSec));
  }, [rangeStartSec, rangeEndSec, focusSpan, zoom]);

  // Real guidance-track audio when analysis kept buffers; otherwise silent playhead.
  useEffect(() => {
    playbackRef.current?.stop();
    playbackRef.current = null;
    if (!playing) return;

    const clips = analysis?.playbackClips ?? [];
    let cancelled = false;
    let raf: number | null = null;

    const fromSec = clamp(playheadRef.current, rangeStartSec, rangeEndSec);

    if (clips.length === 0) {
      let last = performance.now();
      const tick = (now: number) => {
        if (cancelled) return;
        const delta = ((now - last) / 1000) * speed;
        last = now;
        setPlayheadSec((current) => {
          const next = current + delta;
          if (next >= rangeEndSec) {
            setPlaying(false);
            return rangeEndSec;
          }
          return next;
        });
        raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
      return () => {
        cancelled = true;
        if (raf !== null) cancelAnimationFrame(raf);
      };
    }

    const run = (startSec: number) => {
      playbackRef.current?.stop();
      if (cancelled) return;
      playbackRef.current = startTimelinePlayback(
        clips,
        startSec,
        rangeEndSec,
        speed,
        (sec) => {
          if (!cancelled) setPlayheadSec(sec);
        },
        () => {
          if (cancelled) return;
          setPlaying(false);
          setPlayheadSec(rangeEndSec);
        }
      );
    };

    run(fromSec);

    return () => {
      cancelled = true;
      playbackRef.current?.stop();
      playbackRef.current = null;
    };
  }, [
    playing,
    speed,
    rangeStartSec,
    rangeEndSec,
    analysis,
    playbackEpoch,
  ]);

  // Keep the playhead in view while playing.
  useEffect(() => {
    if (!playing) return;
    const viewEnd = clampedViewStart + viewDurationSec;
    if (playheadSec < clampedViewStart || playheadSec > viewEnd - viewDurationSec * 0.1) {
      setViewStartSec(
        clamp(playheadSec - viewDurationSec * 0.4, rangeStartSec, maxViewStart)
      );
    }
  }, [
    playheadSec,
    playing,
    clampedViewStart,
    viewDurationSec,
    maxViewStart,
    rangeStartSec,
  ]);

  const scrubTo = (sec: number) => {
    const next = clamp(sec, rangeStartSec, rangeEndSec);
    setPlayheadSec(next);
    playheadRef.current = next;
    if (playing) setPlaybackEpoch((value) => value + 1);
    // A paused playhead that leaves the view drags the view along.
    const view = viewRef.current;
    if (next < view.clampedViewStart || next > view.clampedViewStart + view.viewDurationSec) {
      setViewStartSec(
        clamp(next - view.viewDurationSec * 0.4, rangeStartSec, maxViewStart)
      );
    }
  };
  const panTo = (sec: number) =>
    setViewStartSec(clamp(sec, rangeStartSec, maxViewStart));

  // Latest handlers for the long-lived keyboard listener.
  const keyActionsRef = useRef({
    togglePlay: () => {},
    play: () => {},
    pause: () => {},
    nudge: (_sec: number) => {},
    toStart: () => {},
    toEnd: () => {},
    markIn: () => {},
    markOut: () => {},
  });
  keyActionsRef.current = {
    togglePlay: () => setPlaying((value) => !value),
    play: () => setPlaying(true),
    pause: () => setPlaying(false),
    nudge: (sec: number) => scrubTo(playheadRef.current + sec),
    toStart: () => scrubTo(rangeStartSec),
    toEnd: () => scrubTo(rangeEndSec),
    markIn: () => {
      if (playheadRef.current < rangeEndSec - 0.25) {
        onRangeChange(playheadRef.current, rangeEndSec);
      }
    },
    markOut: () => {
      if (playheadRef.current > rangeStartSec + 0.25) {
        onRangeChange(rangeStartSec, playheadRef.current);
      }
    },
  };

  // Wheel over the waveform scrolls it like Premiere's timeline; Ctrl/Alt +
  // wheel zooms. Elsewhere in the panel the wheel scrolls the page.
  useEffect(() => {
    const panel = waveformPanelRef.current;
    if (!panel) return;

    const anchorAtClientX = (clientX: number) => {
      const frame = waveformFrameRef.current;
      const view = viewRef.current;
      if (!frame || frame.clientWidth <= 0) return playheadRef.current;
      const rect = frame.getBoundingClientRect();
      const ratio = clamp((clientX - rect.left) / rect.width, 0, 1);
      return view.clampedViewStart + ratio * view.viewDurationSec;
    };

    const onWheel = (event: WheelEvent) => {
      const frame = waveformFrameRef.current;
      const overWave = !!frame && frame.contains(event.target as Node);
      if (event.ctrlKey || event.metaKey || (event.altKey && overWave)) {
        event.preventDefault();
        const step = event.deltaY > 0 ? -1 : 1;
        zoomToIndex(zoomIndexRef.current + step, anchorAtClientX(event.clientX));
        return;
      }
      if (!overWave || !frame || frame.clientWidth <= 0) return;
      event.preventDefault();
      const view = viewRef.current;
      const delta =
        Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
      const shiftSec = (delta / frame.clientWidth) * view.viewDurationSec;
      const maxStart = Math.max(
        view.rangeStartSec,
        view.rangeEndSec - view.viewDurationSec
      );
      setViewStartSec(
        clamp(view.clampedViewStart + shiftSec, view.rangeStartSec, maxStart)
      );
    };

    // Non-passive so preventDefault stops the page scrolling underneath.
    panel.addEventListener("wheel", onWheel, { passive: false });
    return () => panel.removeEventListener("wheel", onWheel);
  }, [zoomToIndex]);

  // Editor shortcuts. Ignored while typing or while a dialog is open.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      if (target) {
        const tag = target.tagName;
        const type = (target as HTMLInputElement).type;
        const typing =
          (tag === "INPUT" && type !== "checkbox" && type !== "radio") ||
          tag === "TEXTAREA" ||
          tag === "SELECT" ||
          target.isContentEditable;
        if (typing) return;
      }
      if (document.querySelector(".modal-backdrop, .overlay")) return;
      if (event.altKey) return;

      const actions = keyActionsRef.current;
      const ctrl = event.ctrlKey || event.metaKey;
      const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;

      if (key === "=" || key === "+") {
        event.preventDefault();
        zoomToIndex(zoomIndexRef.current + 1, playheadRef.current);
        return;
      }
      if (key === "-" || key === "_") {
        event.preventDefault();
        zoomToIndex(zoomIndexRef.current - 1, playheadRef.current);
        return;
      }
      if (ctrl) return;

      const handled = (() => {
        switch (key) {
          case " ":
            actions.togglePlay();
            return true;
          case "k":
            actions.pause();
            return true;
          case "l":
            actions.play();
            return true;
          case "j":
            actions.nudge(-5);
            return true;
          case "ArrowLeft":
            actions.nudge(event.shiftKey ? -5 : -1);
            return true;
          case "ArrowRight":
            actions.nudge(event.shiftKey ? 5 : 1);
            return true;
          case "Home":
            actions.toStart();
            return true;
          case "End":
            actions.toEnd();
            return true;
          case "i":
            actions.markIn();
            return true;
          case "o":
            actions.markOut();
            return true;
          case "\\":
            zoomToIndex(0, playheadRef.current);
            return true;
          default:
            return false;
        }
      })();
      // Also stops Space from "clicking" whichever button has focus.
      if (handled) event.preventDefault();
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [zoomToIndex]);

  const patchPacing = (patch: Partial<PacingPreset>) => {
    const pacing = { ...settings.pacing, ...patch };
    // Editing values back onto a built-in preset re-selects that chip.
    const match = BUILT_IN_PRESET_ORDER.find((key) =>
      pacingEquals(BUILT_IN_PRESETS[key], pacing)
    );
    onSettingsChange({
      ...settings,
      activePreset: match ?? "custom",
      pacing: {
        ...pacing,
        name: match ? BUILT_IN_PRESETS[match].name : "Custom",
      },
    });
  };

  const mode = settings.silenceManagement;
  const removedSec = totalDuration(cuts);
  const modeHint = MODE_OPTIONS.find((option) => option.value === mode)?.hint;
  const cutWord = `${cuts.length} ${cuts.length === 1 ? "silence" : "silences"}`;
  const executeLabel =
    cuts.length === 0
      ? "Nothing to cut"
      : mode === "keep"
        ? `Mark ${cutWord}`
        : `${MODE_VERB[mode]} ${cutWord}`;
  const executeMeta =
    cuts.length === 0
      ? null
      : mode === "remove"
        ? `−${formatDuration(removedSec)}`
        : formatDuration(removedSec);
  const nextSpeed = () =>
    setSpeed((current) => SPEEDS[(SPEEDS.indexOf(current) + 1) % SPEEDS.length]);

  return (
    <div className="page cut-page">
      <div className="cut-scroll">
        {stale && (
          <p className="notice">
            <InfoIcon />
            <span className="notice-text">The sections changed since this analysis ran.</span>
            <button className="link" onClick={onReanalyze}>
              <RefreshIcon size={12} />
              Re-analyze
            </button>
          </p>
        )}

        {analysis && analysis.skipped.length > 0 && (
          <details className="notice notice-muted">
            <summary>
              {analysis.analyzedClips} clip
              {analysis.analyzedClips === 1 ? "" : "s"} analyzed ·{" "}
              {analysis.skipped.length} skipped
            </summary>
            <ul className="selectable">
              {analysis.skipped.map((item, index) => (
                <li key={index}>
                  <strong>{item.name}</strong> — {item.reason}
                </li>
              ))}
            </ul>
          </details>
        )}

        <section className="waveform-panel" ref={waveformPanelRef}>
          <div className="waveform-frame" ref={waveformFrameRef}>
            <Waveform
              profile={profile}
              viewStartSec={clampedViewStart}
              viewDurationSec={viewDurationSec}
              thresholdDb={settings.noiseThresholdDb}
              onThresholdChange={(noiseThresholdDb) =>
                onSettingsChange({ ...settings, noiseThresholdDb })
              }
              silences={silences}
              cuts={cuts}
              playheadSec={playheadSec}
              onViewStartChange={panTo}
              onScrub={scrubTo}
            />
          </div>

          <div className="waveform-bar">
            <button
              className="icon-button is-play"
              onClick={() => setPlaying((value) => !value)}
              title={playing ? "Pause (Space)" : "Play (Space)"}
              aria-label={playing ? "Pause" : "Play"}
            >
              {playing ? <PauseIcon size={14} /> : <PlayIcon size={14} />}
            </button>
            <div className="speed-chips">
              {SPEEDS.map((value) => (
                <Chip key={value} active={speed === value} onClick={() => setSpeed(value)}>
                  {value}×
                </Chip>
              ))}
            </div>
            <button
              className="icon-button speed-cycle"
              onClick={nextSpeed}
              title="Playback speed — click to change"
            >
              {speed}×
            </button>
            <span className="time-readout">
              {formatTime(playheadSec)}
              <span className="time-readout-total"> / {formatTime(rangeEndSec)}</span>
            </span>
            <div className="zoom-controls">
              <button
                className="icon-button is-ghost"
                disabled={effectiveZoomIndex === 0}
                onClick={() => zoomToIndex(effectiveZoomIndex - 1, playheadSec)}
                title="Zoom out (−)"
                aria-label="Zoom out"
              >
                <MinusIcon size={14} />
              </button>
              <button
                className="zoom-value"
                onClick={() => zoomToIndex(0, playheadSec)}
                title="Fit range (\)"
                disabled={effectiveZoomIndex === 0}
              >
                {zoom}×
              </button>
              <button
                className="icon-button is-ghost"
                disabled={effectiveZoomIndex >= maxZoomIndex}
                onClick={() => zoomToIndex(effectiveZoomIndex + 1, playheadSec)}
                title="Zoom in (=)"
                aria-label="Zoom in"
              >
                <PlusIcon size={14} />
              </button>
            </div>
            <span className="icon-button is-ghost shortcuts-hint" title={SHORTCUTS_HELP}>
              <KeyboardIcon size={14} />
            </span>
          </div>

          <ul className="legend">
            <li>
              <i className="swatch swatch-silence" />
              Cut
            </li>
            <li>
              <i className="swatch swatch-margin" />
              Kept margin
            </li>
            <li>
              <i className="swatch swatch-threshold" />
              Threshold
            </li>
          </ul>

          <RangeScrubber
            durationSec={profile.durationSec}
            startSec={rangeStartSec}
            endSec={rangeEndSec}
            onChange={onRangeChange}
            cuts={cuts}
            viewport={{
              startSec: clampedViewStart,
              endSec: clampedViewStart + viewDurationSec,
            }}
            playheadSec={playheadSec}
            onPlayheadChange={scrubTo}
          />
        </section>

        <Field
          label="Noise threshold"
          action={
            <button
              className="link"
              onClick={onCalculateThreshold}
              title="Suggest a threshold from the loudness of this audio"
            >
              <AutoIcon size={12} />
              Auto
            </button>
          }
        >
          <div className="slider-row">
            <Slider
              className="slider-threshold"
              min={-60}
              max={-5}
              step={1}
              value={settings.noiseThresholdDb}
              onChange={(noiseThresholdDb) =>
                onSettingsChange({ ...settings, noiseThresholdDb })
              }
            />
            <span className="slider-value">{settings.noiseThresholdDb} dB</span>
          </div>
        </Field>

        <Field label="Presets">
          <div className="chip-row">
            {BUILT_IN_PRESET_ORDER.map((key) => (
              <Chip
                key={key}
                active={settings.activePreset === key}
                onClick={() => onSelectPreset(key)}
              >
                {BUILT_IN_PRESETS[key].name}
              </Chip>
            ))}
            <Chip onClick={onAddPresetClick} title="Save the current values as a preset">
              <PlusIcon size={12} />
              Save
            </Chip>
          </div>

          {customPresets.length > 0 && (
            <div className="chip-row chip-row-custom">
              {customPresets.map((preset) => (
                <Chip
                  key={preset.name}
                  active={
                    settings.activePreset === "custom" &&
                    activeCustomName === preset.name
                  }
                  onClick={() => onSelectCustomPreset(preset)}
                >
                  {preset.name}
                </Chip>
              ))}
              <button className="link" onClick={onManagePresetsClick}>
                Manage
              </button>
            </div>
          )}
        </Field>

        <Field label="Pacing">
          <div className="grid-two">
            <NumberField
              label="Silences longer than"
              title="Only silences longer than this are cut"
              value={settings.pacing.removeSilencesLongerThanMs}
              onChange={(removeSilencesLongerThanMs) =>
                patchPacing({ removeSilencesLongerThanMs })
              }
            />
            <NumberField
              label="Keep talks longer than"
              title="Speech shorter than this between two silences is cut with them"
              value={settings.pacing.keepTalksLongerThanMs}
              onChange={(keepTalksLongerThanMs) => patchPacing({ keepTalksLongerThanMs })}
            />
            <NumberField
              label="Margin before"
              title="Silence kept before speech starts"
              value={settings.pacing.marginBeforeMs}
              onChange={(marginBeforeMs) => patchPacing({ marginBeforeMs })}
            />
            <NumberField
              label="Margin after"
              title="Silence kept after speech ends"
              value={settings.pacing.marginAfterMs}
              onChange={(marginAfterMs) => patchPacing({ marginAfterMs })}
            />
          </div>
        </Field>

        <Disclosure label="Advanced">
          <div className="inline-row">
            <Toggle
              checked={settings.pacing.minTimeBetweenCutsEnabled}
              onChange={(minTimeBetweenCutsEnabled) =>
                patchPacing({ minTimeBetweenCutsEnabled })
              }
              label="Minimum time between cuts"
            />
            <NumberField
              label=""
              value={settings.pacing.minTimeBetweenCutsMs}
              onChange={(minTimeBetweenCutsMs) => patchPacing({ minTimeBetweenCutsMs })}
              disabled={!settings.pacing.minTimeBetweenCutsEnabled}
            />
          </div>
          {onClearPreviewCache && (
            <button
              className="secondary secondary-wide"
              disabled={busy || playing}
              onClick={() => {
                setPlaying(false);
                onClearPreviewCache();
              }}
              title="Frees decoded audio kept for waveform playback. Peaks stay — re-analyze to hear preview again."
            >
              Free preview audio memory
            </button>
          )}
        </Disclosure>
      </div>

      <div className="action-bar">
        {outcome && (
          <div className={`outcome outcome-${outcome.kind}`} role="status">
            <span className="outcome-icon">{OUTCOME_ICON[outcome.kind]}</span>
            <div className="outcome-body">
              <strong>{outcome.title}</strong>
              {outcome.detail && <span className="selectable">{outcome.detail}</span>}
              <div className="outcome-actions">
                {outcome.kind !== "success" && (
                  <button className="link" onClick={onShowDetails}>
                    Details
                  </button>
                )}
                {executeDisabledReason && (
                  <button className="link" onClick={onReanalyze}>
                    <RefreshIcon size={12} />
                    Re-analyze
                  </button>
                )}
              </div>
            </div>
            <button
              className="icon-button is-ghost outcome-close"
              onClick={onDismissOutcome}
              aria-label="Dismiss"
              title="Dismiss"
            >
              <CloseIcon size={12} />
            </button>
          </div>
        )}

        <SegmentedTabs
          className="is-compactable mode-tabs"
          options={MODE_OPTIONS}
          value={mode}
          onChange={(silenceManagement) =>
            onSettingsChange({ ...settings, silenceManagement })
          }
        />

        <div className="action-meta">
          <span className="action-hint">{modeHint}</span>
          {cuts.length > 0 && (
            <span className="action-stats">
              Result{" "}
              <strong>
                {formatTime(
                  mode === "remove" ? profile.durationSec - removedSec : profile.durationSec
                )}
              </strong>
            </span>
          )}
        </div>

        {cuts.length === 0 && noCutsReason && (
          <p className="notice notice-muted">{noCutsReason}</p>
        )}

        {executeDisabledReason && !outcome ? (
          <p className="notice notice-muted">
            <span className="notice-text">{executeDisabledReason}</span>
            <button className="link" onClick={onReanalyze}>
              <RefreshIcon size={12} />
              Re-analyze
            </button>
          </p>
        ) : null}

        <button
          className="primary primary-wide"
          disabled={cuts.length === 0 || busy || executeDisabledReason !== null}
          onClick={onExecute}
          title={modeHint}
        >
          {MODE_ICON[mode]}
          <span className="primary-label">{busy ? "Working…" : executeLabel}</span>
          {!busy && executeMeta && <span className="primary-meta">{executeMeta}</span>}
        </button>

        {onClearMarkers && (
          <button className="link clear-markers" disabled={busy} onClick={onClearMarkers}>
            Remove UltraCut markers from the timeline
          </button>
        )}
      </div>
    </div>
  );
};
