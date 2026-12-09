import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  csi,
  evalTS,
  evalTSWithTimeout,
  ExtendScriptTimeoutError,
  listenTS,
} from "../lib/utils/bolt";

/** Reading the sequence takes well under a second when Premiere is free. */
const SEQUENCE_READ_TIMEOUT_MS = 15000;
import type {
  ClipAudioSource,
  CutRange,
  HostInfo,
  MarkerSample,
  PacingPreset,
  PresetName,
  QeProbeStep,
  Sections,
  SequenceInfo,
  Settings,
  TrackOpSummary,
} from "../../shared/types";
import {
  applyPacing,
  detectSilences,
  suggestThresholdDb,
  totalDuration,
  type AudioProfile,
} from "./lib/audioProfile";
import {
  AnalysisCancelledError,
  analyzeClips,
  type AnalysisResult,
} from "./lib/audioAnalysis";
import { version as APP_VERSION } from "../../../package.json";
import { createPreviewAudioProfile } from "./lib/previewAudio";
import { BUILT_IN_PRESETS } from "./lib/presets";
import {
  DEFAULT_SETTINGS,
  isNodeAvailable,
  loadState,
  saveState,
} from "./lib/persistence";
import {
  getAnalyzedRanges,
  getNoCutsReason,
  intersectRanges,
  clipContentBounds,
} from "./lib/ranges";
import { PREVIEW_SEQUENCE } from "./lib/previewSequence";
import { useDebugLog } from "./lib/debugLog";
import { formatDuration } from "./lib/format";
import { StepIndicator } from "./components/StepIndicator";
import { SectionsPage } from "./components/SectionsPage";
import { SettingsPage, type RunOutcome } from "./components/SettingsPage";
import { ConfirmRunModal } from "./components/ConfirmRunModal";
import {
  BugIcon,
  ExtractIcon,
  LiftIcon,
  MuteIcon,
  RefreshIcon,
  WarningIcon,
} from "./components/icons";
import { AddPresetModal } from "./components/AddPresetModal";
import { ManagePresetsModal } from "./components/ManagePresetsModal";
import { DiagnosticsDrawer } from "./components/DiagnosticsDrawer";
import { AnalysisOverlay } from "./components/AnalysisOverlay";
import "./main.scss";

const isLive = typeof window !== "undefined" && Boolean(window.cep);

const describeError = (error: unknown) => {
  if (error instanceof Error) return `${error.name}: ${error.message}`;
  if (typeof error === "string") return error;
  try {
    return JSON.stringify(error, null, 2);
  } catch {
    return String(error);
  }
};

/** Premiere's marker colour palette: 0 green, 1 red, 2 purple, 3 orange... */
const MARKER_COLOR_RED = 1;

type TimelineOp = "mute" | "lift" | "remove";

const CONFIRM_COPY: Record<
  TimelineOp,
  { title: string; verb: string; description: string }
> = {
  remove: {
    title: "Extract silences?",
    verb: "Extract",
    description:
      "Every track is razored at each silence, the silent pieces are removed and everything after them slides left to close the gap.",
  },
  lift: {
    title: "Lift silences?",
    verb: "Lift",
    description:
      "Every track is razored at each silence and the silent pieces are removed, leaving gaps of the same length.",
  },
  mute: {
    title: "Disable silences?",
    verb: "Disable",
    description:
      "Audio tracks are razored at each silence and the silent pieces are disabled. Video and the sequence length stay as they are.",
  },
};

const OP_ICON: Record<TimelineOp, ReactNode> = {
  remove: <ExtractIcon />,
  lift: <LiftIcon />,
  mute: <MuteIcon />,
};

const BACKUP_PREF_KEY = "ultracut.backupBeforeCut";
const readBackupPref = () => {
  try {
    return window.localStorage.getItem(BACKUP_PREF_KEY) !== "0";
  } catch {
    return true;
  }
};
const writeBackupPref = (value: boolean) => {
  try {
    window.localStorage.setItem(BACKUP_PREF_KEY, value ? "1" : "0");
  } catch {
    // Per-machine convenience only.
  }
};

/** Keys the panel needs even though Premiere has shortcuts on them. */
const PANEL_KEYS_WIN = [32, 74, 75, 76, 73, 79, 37, 39, 35, 36, 187, 189, 220];
const PANEL_KEYS_MAC = [49, 38, 40, 37, 34, 31, 123, 124, 119, 115, 24, 27, 42];
const registerPanelKeys = () => {
  try {
    const isMac = navigator.platform.toUpperCase().indexOf("MAC") >= 0;
    const codes = isMac ? PANEL_KEYS_MAC : PANEL_KEYS_WIN;
    const arrows = isMac ? [123, 124] : [37, 39];
    const interest = [
      ...codes.map((keyCode) => ({ keyCode })),
      ...arrows.map((keyCode) => ({ keyCode, shiftKey: true })),
    ];
    csi.registerKeyEventsInterest(JSON.stringify(interest));
  } catch {
    // Outside Premiere there is nothing to register with.
  }
};

/** The track most likely to hold the voice: unmuted first, then most clips. */
const pickGuidanceTrack = (sequence: SequenceInfo) => {
  const tracks = [...sequence.audioTracks].sort(
    (a, b) =>
      Number(a.muted) - Number(b.muted) ||
      b.clipCount - a.clipCount ||
      a.index - b.index
  );
  return tracks.length ? [tracks[0].index] : [];
};

/** Identifies the inputs an analysis run was based on, to detect staleness. */
const sectionsKey = (sections: Sections, sequence: SequenceInfo) => {
  const inOut =
    sequence.inPointSec !== null && sequence.outPointSec !== null
      ? `${sequence.inPointSec.toFixed(3)}-${sequence.outPointSec.toFixed(3)}`
      : "none";
  const selection = sequence.selectedRanges
    .map((range) => `${range.startSec.toFixed(3)}-${range.endSec.toFixed(3)}`)
    .join(",");
  return [
    sequence.name,
    sections.scope,
    sections.guidanceAudioTrackIndices.join(","),
    inOut,
    selection || "none",
  ].join("|");
};

export const App = () => {
  const { entries, log, clear } = useDebugLog();

  const [step, setStep] = useState<1 | 2>(1);
  const [sectionsValidated, setSectionsValidated] = useState(false);
  const [hostInfo, setHostInfo] = useState<HostInfo | null>(null);

  const [sequence, setSequence] = useState<SequenceInfo | null>(
    isLive ? null : PREVIEW_SEQUENCE
  );
  const [sequenceMessage, setSequenceMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showDiagnostics, setShowDiagnostics] = useState(false);

  const [sections, setSections] = useState<Sections>({
    scope: "entire_timeline",
    guidanceAudioTrackIndices: [0],
  });

  // Settings live in a JSON file next to the extension's user data (§4.6).
  const [restored] = useState(() => loadState());

  const [settings, setSettings] = useState<Settings>(
    () => restored.state?.settings ?? DEFAULT_SETTINGS
  );

  const [customPresets, setCustomPresets] = useState<PacingPreset[]>(
    () => restored.state?.customPresets ?? []
  );
  const [activeCustomName, setActiveCustomName] = useState<string | null>(() => {
    const state = restored.state;
    if (!state || state.settings.activePreset !== "custom") return null;
    const name = state.settings.pacing.name;
    return state.customPresets.some((preset) => preset.name === name) ? name : null;
  });
  const [showAddPreset, setShowAddPreset] = useState(false);
  const [showManagePresets, setShowManagePresets] = useState(false);

  const [profile, setProfile] = useState<AudioProfile | null>(null);
  const [analysis, setAnalysis] = useState<AnalysisResult | null>(null);
  const [analyzedKey, setAnalyzedKey] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [cutting, setCutting] = useState(false);
  /** Set once a run has edited the timeline, so the profile no longer matches. */
  const [timelineDirty, setTimelineDirty] = useState(false);
  const [progress, setProgress] = useState({ pct: 0, message: "" });
  const [analysisError, setAnalysisError] = useState<string | null>(null);

  const [rangeStartSec, setRangeStartSec] = useState(0);
  const [rangeEndSec, setRangeEndSec] = useState(0);

  const [processed, setProcessed] = useState<CutRange[]>([]);
  const [outcome, setOutcome] = useState<RunOutcome | null>(null);
  const [toast, setToast] = useState<{ text: string; kind: "info" | "error" } | null>(
    null
  );
  const notify = useCallback(
    (text: string, kind: "info" | "error" = "info") => setToast({ text, kind }),
    []
  );
  const [confirmOp, setConfirmOp] = useState<TimelineOp | null>(null);
  const [backupFirst, setBackupFirst] = useState(readBackupPref);
  /** Until the user ticks a track, the panel picks the likely voice track. */
  const userPickedTracksRef = useRef(false);

  // Read inside async work without making the callback depend on them.
  const sectionsRef = useRef(sections);
  sectionsRef.current = sections;
  const sequenceRef = useRef(sequence);
  sequenceRef.current = sequence;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const analysisAbortRef = useRef<AbortController | null>(null);
  // The first settings effect run is the restored state, not a user edit.
  const skipFirstSave = useRef(true);

  const durationSec = sequence?.durationSec ?? 0;

  const refreshSequence = useCallback(async () => {
    if (!isLive) {
      setSequence(PREVIEW_SEQUENCE);
      setSequenceMessage(null);
      log(
        "getSequenceInfo (preview)",
        true,
        "Panel is running outside Premiere - using preview sequence data."
      );
      return;
    }
    setBusy(true);
    try {
      const result = await evalTSWithTimeout(
        SEQUENCE_READ_TIMEOUT_MS,
        "getSequenceInfo"
      );
      log("getSequenceInfo", result.ok, JSON.stringify(result, null, 2));
      setSequence(result.sequence);
      setSequenceMessage(result.ok ? null : result.message);
    } catch (error) {
      log("getSequenceInfo", false, describeError(error));
      setSequence(null);
      setSequenceMessage(
        error instanceof ExtendScriptTimeoutError
          ? "Premiere is not answering: its script engine is busy. Close any open Premiere dialog, wait for other panels (e.g. ULTRA Bridge) to finish, then press Refresh. If it keeps happening, restart Premiere."
          : "The ExtendScript call failed - see diagnostics."
      );
    } finally {
      setBusy(false);
    }
  }, [log]);

  const runAnalysis = useCallback(async () => {
    const currentSequence = sequenceRef.current;
    const currentSections = sectionsRef.current;
    if (!currentSequence) return;

    setAnalysisError(null);

    if (!isLive) {
      const previewProfile = createPreviewAudioProfile(
        Math.max(1, currentSequence.durationSec)
      );
      setProfile(previewProfile);
      setAnalysis(null);
      setAnalyzedKey(sectionsKey(currentSections, currentSequence));
      setSectionsValidated(true);
      setStep(2);
      return;
    }

    const ranges = getAnalyzedRanges(currentSections.scope, currentSequence);
    analysisAbortRef.current?.abort();
    const abort = new AbortController();
    analysisAbortRef.current = abort;

    setAnalyzing(true);
    setProgress({ pct: 0, message: "Scanning clips on the guidance tracks" });

    try {
      const scan = await evalTS(
        "getGuidanceClips",
        currentSections.guidanceAudioTrackIndices,
        ranges
      );
      if (abort.signal.aborted) throw new AnalysisCancelledError();
      log("getGuidanceClips", scan.ok, JSON.stringify(scan, null, 2));
      if (!scan.ok) {
        setAnalysisError(scan.message);
        return;
      }

      const extractFormat = settingsRef.current.extractAudioFormat;
      const result = await analyzeClips(
        scan.clips,
        currentSequence.durationSec,
        (pct, message) => setProgress({ pct, message }),
        { extractFormat, signal: abort.signal }
      );

      log(
        "analyzeClips",
        result.analyzedClips > 0,
        [
          `analyzed clips: ${result.analyzedClips}`,
          `decoded files: ${result.decodedFiles}`,
          `extract format: ${extractFormat}`,
          `ffmpeg: ${result.ffmpegAvailable ? "available" : "not bundled"}`,
          `tracks contributing audio: ${
            result.tracksUsed.map((index) => `A${index + 1}`).join(", ") || "none"
          }`,
          `windows: ${result.profile.db.length} @ ${result.profile.windowMs}ms`,
          `preview audio: ${result.playbackClips.length} clip(s), ${(
            result.playbackBytes /
            (1024 * 1024)
          ).toFixed(1)} MB${
            result.playbackDroppedClips
              ? ` (${result.playbackDroppedClips} clip(s) left out: memory cap reached)`
              : ""
          }`,
          result.skipped.length
            ? `skipped:\n${result.skipped
                .map((item) => `  - ${item.name}: ${item.reason}`)
                .join("\n")}`
            : "skipped: none",
        ].join("\n")
      );

      if (result.analyzedClips === 0) {
        // Keep the previous analysis: its coverage is what stops the current
        // profile from cutting through gaps that only look silent.
        const nested = (scan.clips as ClipAudioSource[]).some(
          (clip) => !!clip.unsupportedReason
        );
        setAnalysisError(
          nested
            ? "No audio could be decoded: the guidance tracks hold nested or multicam sequences, which have no media file to read. Flatten the multicam clip, use Render and Replace, or put the source audio on a guidance track. See diagnostics for the per-clip reason."
            : result.ffmpegAvailable
              ? "No audio could be decoded from the selected clips. See diagnostics for the per-clip reason."
              : "No audio could be decoded. Audio-only sources (WAV/MP3/AIFF/AAC) are read directly; video clips need the ffmpeg sidecar under extension/ffmpeg/<platform>/. See diagnostics for the per-clip reason."
        );
        return;
      }

      setProfile(result.profile);
      setAnalysis(result);
      setAnalyzedKey(sectionsKey(currentSections, currentSequence));
      setTimelineDirty(false);
      setProcessed([]);
      setOutcome(null);

      // Focus page-2 In/Out on real media ∩ the chosen scope, so the waveform
      // does not open on a long empty head before the first clip.
      const scope = getAnalyzedRanges(currentSections.scope, currentSequence);
      const content = clipContentBounds(scan.clips);
      const focus = content
        ? intersectRanges(scope, [content])
        : scope;
      if (focus.length > 0) {
        setRangeStartSec(focus[0].startSec);
        setRangeEndSec(focus[focus.length - 1].endSec);
      } else {
        setRangeStartSec(0);
        setRangeEndSec(currentSequence.durationSec);
      }

      log(
        "previewFocus",
        true,
        [
          `zeroPoint: ${currentSequence.zeroPointSec.toFixed(3)}s`,
          `duration: ${currentSequence.durationSec.toFixed(3)}s`,
          `premiere in/out: ${
            currentSequence.inPointSec !== null && currentSequence.outPointSec !== null
              ? `${currentSequence.inPointSec.toFixed(3)} -> ${currentSequence.outPointSec.toFixed(3)}`
              : "none"
          }`,
          `clip content: ${
            content
              ? `${content.startSec.toFixed(3)} -> ${content.endSec.toFixed(3)}`
              : "none"
          }`,
          `page-2 range: ${
            focus.length > 0
              ? `${focus[0].startSec.toFixed(3)} -> ${focus[focus.length - 1].endSec.toFixed(3)}`
              : "full sequence"
          }`,
        ].join("\n")
      );

      setSectionsValidated(true);
      setStep(2);
      notify(
        `Analyzed ${result.analyzedClips} clip${
          result.analyzedClips === 1 ? "" : "s"
        } from ${result.decodedFiles} file${result.decodedFiles === 1 ? "" : "s"}`
      );
    } catch (error) {
      if (error instanceof AnalysisCancelledError) {
        log("runAnalysis", true, "cancelled by user");
        notify("Analysis cancelled");
        setAnalysisError(null);
      } else {
        log("runAnalysis", false, describeError(error));
        setAnalysisError(`Analysis failed: ${describeError(error)}`);
      }
    } finally {
      if (analysisAbortRef.current === abort) analysisAbortRef.current = null;
      setAnalyzing(false);
    }
  }, [log]);

  const cancelAnalysis = useCallback(() => {
    analysisAbortRef.current?.abort();
    setProgress((current) => ({
      ...current,
      message: "Cancelling…",
    }));
  }, []);

  const runQeProbe = useCallback(async () => {
    if (!isLive) return;
    setBusy(true);
    try {
      const report = await evalTS("probeQeDom");
      const body = (report.steps as QeProbeStep[])
        .map((entry: QeProbeStep) => `${entry.ok ? "OK  " : "FAIL"} ${entry.label}\n${entry.detail}`)
        .join("\n\n");
      const failures = (report.steps as QeProbeStep[]).filter((entry: QeProbeStep) => !entry.ok).length;
      log(
        `probeQeDom - Premiere ${report.appVersion} - ${
          report.sequenceName ?? "no sequence"
        } - ${report.steps.length} steps, ${failures} failed`,
        failures === 0,
        body
      );
      notify(
        failures === 0
          ? "QE probe finished - all steps returned"
          : `QE probe finished - ${failures} step(s) failed`
      );
    } catch (error) {
      log("probeQeDom", false, describeError(error));
      notify("QE probe failed", "error");
    } finally {
      setBusy(false);
    }
  }, [log]);

  useEffect(() => {
    refreshSequence();
    if (!isLive) return;
    evalTSWithTimeout(SEQUENCE_READ_TIMEOUT_MS, "getHostInfo")
      .then(setHostInfo)
      .catch((error) => log("getHostInfo", false, describeError(error)));
  }, [log, refreshSequence]);

  useEffect(() => {
    log(
      "loadSettings",
      restored.state !== null,
      `${restored.filePath}\n${restored.message}`
    );
  }, [log, restored]);

  // Debounced write-through so every knob turn does not hit the disk.
  useEffect(() => {
    if (!isNodeAvailable()) return;
    if (skipFirstSave.current) {
      skipFirstSave.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      const result = saveState(settings, customPresets);
      if (!result.ok) {
        log("saveSettings", false, `${result.filePath}\n${result.message}`);
      }
    }, 500);
    return () => window.clearTimeout(timer);
  }, [settings, customPresets, log]);

  // Progress reported from the ExtendScript side (§4.1).
  useEffect(() => {
    if (!isLive) return;
    listenTS("progress", (data) => {
      setProgress({ pct: data.pct, message: data.message });
    });
  }, []);

  // Shortcuts like Space and J/K/L are Premiere's unless the panel asks.
  useEffect(() => {
    if (isLive) registerPanelKeys();
  }, []);

  // A mouse click must not leave focus on a button: Space / Enter would then
  // silently "click" it again. Keyboard (Tab) focus is untouched.
  useEffect(() => {
    const onPointerUp = () => {
      const active = document.activeElement as HTMLElement | null;
      if (!active || active === document.body) return;
      const type = (active as HTMLInputElement).type;
      if (
        active.tagName === "BUTTON" ||
        (active.tagName === "INPUT" &&
          (type === "checkbox" || type === "radio" || type === "range"))
      ) {
        active.blur();
      }
    };
    document.addEventListener("pointerup", onPointerUp);
    return () => document.removeEventListener("pointerup", onPointerUp);
  }, []);

  // Coming back to the panel after setting In/Out or a selection in Premiere
  // re-reads the sequence, so the editor never has to press Refresh. Only
  // before analysis: afterwards a re-read would hide the run result.
  const autoRefreshRef = useRef({ allowed: false, last: 0 });
  autoRefreshRef.current.allowed =
    isLive && (step === 1 || !profile) && !busy && !analyzing && !cutting;
  useEffect(() => {
    if (!isLive) return;
    const onFocus = () => {
      const state = autoRefreshRef.current;
      if (!state.allowed || document.hidden) return;
      const now = Date.now();
      if (now - state.last < 1500) return;
      state.last = now;
      refreshSequence();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [refreshSequence]);

  useEffect(() => writeBackupPref(backupFirst), [backupFirst]);

  // Keep the guidance selection valid across sequence changes.
  useEffect(() => {
    if (!sequence) return;
    setSections((current) => {
      const valid = current.guidanceAudioTrackIndices.filter((index) =>
        sequence.audioTracks.some((track) => track.index === index)
      );
      if (!userPickedTracksRef.current) {
        const picked = pickGuidanceTrack(sequence);
        return picked.join(",") === current.guidanceAudioTrackIndices.join(",")
          ? current
          : { ...current, guidanceAudioTrackIndices: picked };
      }
      if (valid.length > 0) {
        return valid.length === current.guidanceAudioTrackIndices.length
          ? current
          : { ...current, guidanceAudioTrackIndices: valid };
      }
      return { ...current, guidanceAudioTrackIndices: pickGuidanceTrack(sequence) };
    });
  }, [sequence]);

  // A different sequence length invalidates the analysis and the cut range.
  useEffect(() => {
    setRangeStartSec(0);
    setRangeEndSec(durationSec);
    setProcessed([]);
    setOutcome(null);
  }, [durationSec]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(
      () => setToast(null),
      toast.kind === "error" ? 7000 : 2600
    );
    return () => window.clearTimeout(timer);
  }, [toast]);

  const scopeRanges = useMemo(
    () => (sequence ? getAnalyzedRanges(sections.scope, sequence) : []),
    [sections.scope, sequence]
  );

  const { silences, cuts, noCutsReason } = useMemo(() => {
    if (!profile)
      return { silences: [], cuts: [], noCutsReason: null as string | null };
    const raw = detectSilences(profile, settings.noiseThresholdDb);
    const paced = applyPacing(raw, settings.pacing);
    // Scope ∩ page-2 In/Out ∩ guidance coverage — never cut empty heads/gaps
    // that only look silent because no mic clip was decoded there.
    let window = intersectRanges(scopeRanges, [
      { startSec: rangeStartSec, endSec: rangeEndSec },
    ]);
    if (analysis && analysis.coverage.length > 0) {
      window = intersectRanges(window, analysis.coverage);
    }
    const silences = intersectRanges(paced.filtered, window);
    const cuts = intersectRanges(paced.cuts, window);
    return {
      silences,
      cuts,
      noCutsReason: getNoCutsReason({
        silencesCount: silences.length,
        preWindowCutsCount: paced.cuts.length,
        cutsCount: cuts.length,
      }),
    };
  }, [
    analysis,
    profile,
    rangeEndSec,
    rangeStartSec,
    scopeRanges,
    settings,
  ]);

  const markSilences = useCallback(async () => {
    if (cuts.length === 0) return;
    if (!isLive) {
      setProcessed(cuts);
      setOutcome({
        kind: "success",
        title: `Preview: ${cuts.length} markers would be added`,
        detail: "Open the panel in Premiere to edit a real timeline.",
      });
      return;
    }
    setBusy(true);
    try {
      const result = await evalTS(
        "addSilenceMarkers",
        cuts.map((cut) => ({ startSec: cut.startSec, endSec: cut.endSec })),
        MARKER_COLOR_RED
      );
      log(
        "addSilenceMarkers",
        result.ok,
        [
          result.message,
          `end strategy: ${result.endStrategy || "n/a"}`,
          `sequence zeroPoint: ${result.zeroPointSec.toFixed(3)}s`,
          "first markers (requested -> actual):",
          ...((result.samples as MarkerSample[]) || []).map(
            (sample: MarkerSample) =>
              `  start ${sample.requestedStartSec.toFixed(
                3
              )} -> ${sample.actualStartSec.toFixed(3)}` +
              ` | end ${sample.requestedEndSec.toFixed(
                3
              )} -> ${sample.actualEndSec.toFixed(3)}`
          ),
        ].join("\n")
      );

      if (!result.ok) {
        setOutcome({ kind: "error", title: "Markers were not added", detail: result.message });
        return;
      }

      const drift = ((result.samples as MarkerSample[]) || []).reduce(
        (max: number, sample: MarkerSample) =>
          Math.max(max, Math.abs(sample.actualStartSec - sample.requestedStartSec)),
        0
      );
      const frameSec = 1 / (sequenceRef.current?.frameRate || 30);
      const pointsOnly = result.endStrategy === "unsupported";
      const drifted = drift > frameSec;

      setProcessed(cuts);
      setOutcome({
        kind: pointsOnly || drifted ? "warning" : "success",
        title: `Added ${result.created} red marker${result.created === 1 ? "" : "s"}`,
        detail: [
          `They cover ${formatDuration(totalDuration(cuts))} of silence. Nothing on the timeline was edited.`,
          pointsOnly
            ? "This Premiere version ignores marker length, so each marker is a point at the silence start."
            : "",
          drifted
            ? `Markers landed up to ${Math.round(drift * 1000)} ms from the silence.`
            : "",
        ]
          .filter(Boolean)
          .join(" "),
      });
    } catch (error) {
      log("addSilenceMarkers", false, describeError(error));
      setOutcome({
        kind: "error",
        title: "Markers were not added",
        detail: describeError(error),
      });
    } finally {
      setBusy(false);
    }
  }, [cuts, log]);

  const runTimelineOp = useCallback(
    async (op: TimelineOp, backupName = "") => {
      if (cuts.length === 0) return;
      if (!isLive) {
        notify("Timeline editing needs Premiere — preview mode is read-only.");
        return;
      }
      setCutting(true);
      setProgress({ pct: 0, message: "Preparing timeline" });
      try {
        const payload = cuts.map((cut) => ({
          startSec: cut.startSec,
          endSec: cut.endSec,
        }));
        const call =
          op === "mute"
            ? "muteSilences"
            : op === "lift"
              ? "liftSilences"
              : "removeSilences";
        const result = await evalTS(call as "muteSilences", payload);

        log(
          call,
          result.ok,
          [
            result.message,
            `razor format: ${result.razorFormat || "none accepted"}`,
            `undo group: ${result.undoMethod}`,
            `boundaries: ${result.boundaries}, razor errors: ${result.razorErrors}`,
            `duration: ${result.durationBeforeSec.toFixed(
              3
            )}s -> ${result.durationAfterSec.toFixed(3)}s`,
            op === "remove"
              ? `sweep: move strategy "${result.moveStrategy || "none"}", ${
                  result.movedClips
                } clip(s) moved, worst position error ${(
                  result.maxPositionErrorSec * 1000
                ).toFixed(1)} ms`
              : "sweep: not run",
            "tracks:",
            ...((result.tracks as TrackOpSummary[]) || []).map(
              (track: TrackOpSummary) =>
                `  ${track.label}: clips ${track.clipsBefore} -> ${track.clipsAfter}` +
                ` (expected +${track.expectedRazors}), affected ${track.affected}` +
                (op === "remove" ? `, moved ${track.moved}` : "") +
                (track.razorErrors ? `, ${track.razorErrors} razor errors` : "") +
                (track.note ? ` — ${track.note}` : "")
            ),
            "",
            ...((result.steps as QeProbeStep[]) || []).map(
              (step: QeProbeStep) => `${step.ok ? "OK  " : "FAIL"} ${step.label}\n      ${step.detail}`
            ),
          ].join("\n")
        );

        if (!result.ok) {
          // Abort / failed calibration may still have left razor cuts on the
          // timeline — block another destructive pass until re-analyze / undo.
          const mayHaveCut =
            Boolean(result.razorFormat) ||
            /stray|Ctrl\+Z|Aborted before editing/i.test(result.message);
          if (mayHaveCut) setTimelineDirty(true);
          setOutcome({
            kind: "error",
            title: "The cut did not finish",
            detail: [
              result.message,
              mayHaveCut
                ? "Some cuts may already be on the timeline — press Ctrl+Z in Premiere to undo them."
                : "",
              backupName ? `Your backup is “${backupName}”.` : "",
            ]
              .filter(Boolean)
              .join(" "),
          });
          return;
        }

        const durationDelta = result.durationBeforeSec - result.durationAfterSec;
        const frameSec = 1 / (sequenceRef.current?.frameRate || 30);
        const outOfSync = op === "remove" && result.maxPositionErrorSec > frameSec / 2;
        const razorTrouble = result.razorErrors > 0;
        setTimelineDirty(true);
        setProcessed(cuts);
        setOutcome({
          kind: outOfSync || razorTrouble ? "warning" : "success",
          title:
            op === "remove"
              ? `Removed ${formatDuration(durationDelta)} of silence`
              : op === "lift"
                ? `Lifted ${cuts.length} silence${cuts.length === 1 ? "" : "s"}`
                : `Disabled ${cuts.length} silent segment${cuts.length === 1 ? "" : "s"}`,
          detail: [
            op === "remove"
              ? outOfSync
                ? `Some clips landed up to ${Math.round(
                    result.maxPositionErrorSec * 1000
                  )} ms off — check sync around the cuts.`
                : `${cuts.length} cuts, every track stayed in sync.`
              : op === "lift"
                ? "Gaps were left where the silences were."
                : "Video untouched, sequence length unchanged.",
            razorTrouble
              ? `${result.razorErrors} razor cut(s) failed — see Details.`
              : "",
            result.undoMethod === "none"
              ? "Undo may need several Ctrl+Z presses."
              : "One Ctrl+Z in Premiere undoes it.",
            backupName ? `Backup: “${backupName}”.` : "",
          ]
            .filter(Boolean)
            .join(" "),
        });
      } catch (error) {
        log(op, false, describeError(error));
        setOutcome({
          kind: "error",
          title: "The cut did not finish",
          detail: `${describeError(error)} Check the timeline — press Ctrl+Z in Premiere if cuts were left behind.`,
        });
        setTimelineDirty(true);
      } finally {
        setCutting(false);
      }
    },
    [cuts, log, notify]
  );

  const confirmRun = useCallback(async () => {
    const op = confirmOp;
    setConfirmOp(null);
    if (!op) return;
    let backupName = "";
    if (backupFirst && isLive) {
      setCutting(true);
      setProgress({ pct: 0, message: "Duplicating the sequence as a backup" });
      try {
        const backup = await evalTS("backupActiveSequence");
        log("backupActiveSequence", backup.ok, backup.message);
        if (!backup.ok) {
          setCutting(false);
          setOutcome({
            kind: "error",
            title: "Backup failed — nothing was cut",
            detail: `${backup.message} Untick the backup option to cut without one.`,
          });
          return;
        }
        backupName = backup.name;
      } catch (error) {
        log("backupActiveSequence", false, describeError(error));
        setCutting(false);
        setOutcome({
          kind: "error",
          title: "Backup failed — nothing was cut",
          detail: describeError(error),
        });
        return;
      }
    }
    await runTimelineOp(op, backupName);
  }, [backupFirst, confirmOp, log, runTimelineOp]);

  const clearMarkers = useCallback(async () => {
    if (!isLive) {
      setProcessed([]);
      setOutcome(null);
      return;
    }
    setBusy(true);
    try {
      const result = await evalTS("clearSilenceMarkers");
      log("clearSilenceMarkers", result.ok, result.message);
      setProcessed([]);
      setOutcome(null);
      notify(result.message);
    } catch (error) {
      log("clearSilenceMarkers", false, describeError(error));
      notify("Could not clear markers", "error");
    } finally {
      setBusy(false);
    }
  }, [log]);

  const selectPreset = (key: Exclude<PresetName, "custom">) => {
    setActiveCustomName(null);
    setSettings((current) => ({
      ...current,
      activePreset: key,
      pacing: { ...BUILT_IN_PRESETS[key] },
    }));
  };

  const selectCustomPreset = (preset: PacingPreset) => {
    setActiveCustomName(preset.name);
    setSettings((current) => ({
      ...current,
      activePreset: "custom",
      pacing: { ...preset },
    }));
  };

  const addPreset = (name: string) => {
    const preset: PacingPreset = { ...settings.pacing, name };
    setCustomPresets((current) => [
      ...current.filter((item) => item.name !== name),
      preset,
    ]);
    setActiveCustomName(name);
    setSettings((current) => ({
      ...current,
      activePreset: "custom",
      pacing: { ...current.pacing, name },
    }));
    setShowAddPreset(false);
    notify(`Saved preset "${name}"`);
  };

  const builtInNameError = (name: string) =>
    Object.values(BUILT_IN_PRESETS).some(
      (preset) => preset.name.toLowerCase() === name.toLowerCase()
    )
      ? "That name matches a built-in preset"
      : null;

  const renameCustomPreset = (fromName: string, toName: string): string | null => {
    const taken = customPresets.some(
      (preset) =>
        preset.name.toLowerCase() === toName.toLowerCase() &&
        preset.name !== fromName
    );
    if (taken) return "That name is already used";
    const clashesBuiltIn = builtInNameError(toName);
    if (clashesBuiltIn) return clashesBuiltIn;

    setCustomPresets((current) =>
      current.map((preset) =>
        preset.name === fromName ? { ...preset, name: toName } : preset
      )
    );
    if (activeCustomName === fromName) {
      setActiveCustomName(toName);
      setSettings((current) =>
        current.activePreset === "custom"
          ? { ...current, pacing: { ...current.pacing, name: toName } }
          : current
      );
    }
    return null;
  };

  const deleteCustomPreset = (name: string) => {
    setCustomPresets((current) => current.filter((preset) => preset.name !== name));
    if (activeCustomName === name) {
      setActiveCustomName(null);
      setSettings((current) =>
        current.activePreset === "custom"
          ? {
              ...current,
              activePreset: "measured",
              pacing: { ...BUILT_IN_PRESETS.measured },
            }
          : current
      );
    }
    notify(`Deleted preset "${name}"`);
  };

  const overwriteCustomPreset = (name: string) => {
    setCustomPresets((current) =>
      current.map((preset) =>
        preset.name === name ? { ...settings.pacing, name } : preset
      )
    );
    if (activeCustomName === name) {
      setSettings((current) => ({
        ...current,
        activePreset: "custom",
        pacing: { ...settings.pacing, name },
      }));
    }
    notify(`Updated preset "${name}"`);
  };

  const calculateThreshold = () => {
    if (!profile) return;
    const suggestion = suggestThresholdDb(profile);
    setSettings((current) => ({ ...current, noiseThresholdDb: suggestion }));
    notify(`Suggested threshold: ${suggestion} dB`);
  };

  const mode = settings.silenceManagement;
  const isMarkerMode = mode === "keep";

  const execute = () => {
    setOutcome(null);
    if (mode === "keep") markSilences();
    else if (mode === "mute") setConfirmOp("mute");
    else if (mode === "remove_keep_spaces") setConfirmOp("lift");
    else setConfirmOp("remove");
  };

  // A second destructive pass is blocked: the profile no longer describes the
  // timeline once clips have moved.
  const executeDisabledReason =
    timelineDirty && mode !== "keep"
      ? "The timeline changed since this analysis. Re-analyze before cutting again."
      : null;

  const canWork = sequence !== null && sequence.audioTracks.length > 0;
  const isVideoOnly =
    sequence !== null &&
    sequence.audioTracks.length === 0 &&
    sequence.videoTrackCount > 0;
  const emptyStateMessage = sequenceMessage
    ? sequenceMessage
    : sequence === null
      ? "Open a sequence in Premiere's Timeline panel, then refresh."
      : isVideoOnly
        ? "This sequence has video tracks but no audio tracks. Add an audio clip (or audio on A1) before analyzing — video-only sequences have no silence to detect."
        : !isFinite(sequence.durationSec) || sequence.durationSec <= 0.001
          ? "This sequence looks empty (duration is zero). Add clips to the timeline, then refresh."
          : "Open a sequence in Premiere's Timeline panel, then refresh.";
  const stale =
    sequence !== null &&
    analyzedKey !== null &&
    analyzedKey !== sectionsKey(sections, sequence);

  return (
    <div className="app">
      <header className="app-header">
        <div className="brand">
          <h1>UltraCut V5</h1>
          <span className="tag">v{APP_VERSION}</span>
        </div>
        <StepIndicator
          step={step}
          sectionsValidated={sectionsValidated && profile !== null}
          onStepChange={setStep}
        />
      </header>

      <main
        className={
          canWork && step === 2 && profile ? "app-body is-split" : "app-body"
        }
      >
        {!canWork ? (
          <div className="page empty-state">
            <h2>Nothing to analyze yet</h2>
            <p>{emptyStateMessage}</p>
            <button
              className="primary is-neutral"
              disabled={busy}
              onClick={refreshSequence}
            >
              <RefreshIcon />
              {busy ? "Reading…" : "Refresh"}
            </button>
            {isLive && (
              <p className="empty-state-note">
                The panel also re-reads the sequence when you click back into it.
              </p>
            )}
          </div>
        ) : step === 1 || !profile ? (
          <>
            <SectionsPage
              sequence={sequence}
              sections={sections}
              onChange={(next) => {
                if (
                  next.guidanceAudioTrackIndices.join(",") !==
                  sections.guidanceAudioTrackIndices.join(",")
                ) {
                  userPickedTracksRef.current = true;
                }
                setSections(next);
              }}
              settings={settings}
              onSettingsChange={setSettings}
              processed={processed}
              onValidate={runAnalysis}
              onRefresh={refreshSequence}
              refreshing={busy}
              error={analysisError}
            />
          </>
        ) : (
          <>
          {analysisError && (
            <p className="warning is-error selectable">
              <WarningIcon />
              <span>{analysisError}</span>
            </p>
          )}
          <SettingsPage
            profile={profile}
            settings={settings}
            onSettingsChange={setSettings}
            customPresets={customPresets}
            activeCustomName={activeCustomName}
            onSelectPreset={selectPreset}
            onSelectCustomPreset={selectCustomPreset}
            onAddPresetClick={() => setShowAddPreset(true)}
            onManagePresetsClick={() => setShowManagePresets(true)}
            onCalculateThreshold={calculateThreshold}
            silences={silences}
            cuts={cuts}
            noCutsReason={noCutsReason}
            rangeStartSec={rangeStartSec}
            rangeEndSec={rangeEndSec}
            onRangeChange={(startSec, endSec) => {
              setRangeStartSec(startSec);
              setRangeEndSec(endSec);
            }}
            onExecute={execute}
            executeDisabledReason={executeDisabledReason}
            onClearMarkers={isMarkerMode ? clearMarkers : null}
            busy={busy || cutting}
            outcome={outcome}
            onDismissOutcome={() => setOutcome(null)}
            onShowDetails={() => setShowDiagnostics(true)}
            analysis={analysis}
            stale={stale}
            onReanalyze={runAnalysis}
            onClearPreviewCache={
              analysis && analysis.playbackClips.length > 0
                ? () =>
                    setAnalysis((current) =>
                      current
                        ? { ...current, playbackClips: [] }
                        : current
                    )
                : null
            }
          />
          </>
        )}
      </main>

      {showDiagnostics && (
        <DiagnosticsDrawer
          entries={entries}
          busy={busy}
          isLive={isLive}
          onRefreshSequence={refreshSequence}
          onRunProbe={runQeProbe}
          onClear={clear}
          onClose={() => setShowDiagnostics(false)}
        />
      )}

      <footer className="app-footer">
        <span className="footer-text">
          {sequence
            ? `${hostInfo?.projectName ?? (isLive ? "Project" : "Preview")} · ${
                sequence.name
              } · ${sequence.audioTracks.length} audio / ${
                sequence.videoTrackCount
              } video${sequence.frameRate ? ` · ${sequence.frameRate.toFixed(2)} fps` : ""}`
            : isLive
              ? "No sequence"
              : "Preview mode — no Premiere host"}
        </span>
        <button
          className={showDiagnostics ? "link is-active" : "link"}
          onClick={() => setShowDiagnostics((value) => !value)}
          title="Log of every call to Premiere — useful for bug reports"
        >
          <BugIcon size={12} />
          Diagnostics
        </button>
      </footer>

      {showAddPreset && (
        <AddPresetModal
          onCancel={() => setShowAddPreset(false)}
          onConfirm={addPreset}
          validate={builtInNameError}
        />
      )}

      {showManagePresets && (
        <ManagePresetsModal
          presets={customPresets}
          onClose={() => setShowManagePresets(false)}
          onRename={renameCustomPreset}
          onDelete={deleteCustomPreset}
          onOverwrite={overwriteCustomPreset}
        />
      )}

      {confirmOp && sequence && (
        <ConfirmRunModal
          title={CONFIRM_COPY[confirmOp].title}
          confirmLabel={`${CONFIRM_COPY[confirmOp].verb} ${cuts.length}`}
          icon={OP_ICON[confirmOp]}
          description={CONFIRM_COPY[confirmOp].description}
          cutsCount={cuts.length}
          affectedSec={totalDuration(cuts)}
          resultSec={
            confirmOp === "remove" && profile
              ? profile.durationSec - totalDuration(cuts)
              : null
          }
          sequenceName={sequence.name}
          backup={backupFirst}
          onBackupChange={setBackupFirst}
          onCancel={() => setConfirmOp(null)}
          onConfirm={confirmRun}
        />
      )}

      {(analyzing || cutting) && (
        <AnalysisOverlay
          title={cutting ? "Editing timeline" : "Analyzing audio"}
          pct={progress.pct}
          message={progress.message}
          note={
            cutting
              ? "Premiere may stop responding until this finishes. Don't click in the timeline."
              : undefined
          }
          onCancel={analyzing ? cancelAnalysis : undefined}
        />
      )}

      {toast && (
        <div className={`toast toast-${toast.kind}`} role="status">
          {toast.kind === "error" && <WarningIcon size={14} />}
          <span className="toast-text">{toast.text}</span>
          {toast.kind === "error" && (
            <button
              className="link"
              onClick={() => {
                setShowDiagnostics(true);
                setToast(null);
              }}
            >
              Details
            </button>
          )}
        </div>
      )}
    </div>
  );
};
