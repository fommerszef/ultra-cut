import type {
  CutRange,
  ExtractAudioFormat,
  ScopeMode,
  Sections,
  SequenceInfo,
  Settings,
} from "../../../shared/types";
import {
  getAnalyzedRanges,
  getScopeEmptyReason,
  invertRanges,
} from "../lib/ranges";
import { formatTime } from "../lib/format";
import { MiniTimeline } from "./MiniTimeline";
import {
  Checkbox,
  Disclosure,
  Field,
  SegmentedTabs,
  type Option,
} from "./controls";
import { RefreshIcon, WarningIcon, WaveIcon } from "./icons";

const EXTRACT_OPTIONS: Option<ExtractAudioFormat>[] = [
  { value: "wav", label: "WAV" },
  { value: "mp3", label: "MP3" },
];

const SCOPE_OPTIONS: Option<ScopeMode>[] = [
  { value: "entire_timeline", label: "Timeline", hint: "The whole sequence" },
  { value: "in_out", label: "In/Out", hint: "Between the sequence In and Out points (I / O in Premiere)" },
  { value: "selected_clips", label: "Selection", hint: "Only where clips are selected in the timeline" },
];

const scopeHint = (scope: ScopeMode, sequence: SequenceInfo) => {
  if (scope === "in_out") {
    if (sequence.inPointSec === null || sequence.outPointSec === null) {
      if (sequence.selectedRanges.length > 0) {
        return "No In/Out points are set. You do have a clip selection — switch to Selection, or mark In/Out with I / O in Premiere.";
      }
      return "No In/Out points are set on this sequence. Mark them with I / O in Premiere.";
    }
    return `In ${formatTime(sequence.inPointSec)} → Out ${formatTime(
      sequence.outPointSec
    )}`;
  }
  if (scope === "selected_clips") {
    if (sequence.selectedRanges.length === 0) {
      return "Nothing is selected in the timeline. Select clips in Premiere.";
    }
    return `${sequence.selectedRanges.length} selected range${
      sequence.selectedRanges.length === 1 ? "" : "s"
    }`;
  }
  return `Whole sequence — ${formatTime(sequence.durationSec)}`;
};

export const SectionsPage = ({
  sequence,
  sections,
  onChange,
  settings,
  onSettingsChange,
  processed,
  onValidate,
  onRefresh,
  refreshing,
  error,
}: {
  sequence: SequenceInfo;
  sections: Sections;
  onChange: (sections: Sections) => void;
  settings: Settings;
  onSettingsChange: (settings: Settings) => void;
  processed: CutRange[];
  onValidate: () => void;
  onRefresh: () => void;
  refreshing: boolean;
  /** Last analysis failure, shown right above the button. */
  error: string | null;
}) => {
  const analyzed = getAnalyzedRanges(sections.scope, sequence);
  const ignored = invertRanges(analyzed, sequence.durationSec);
  const hasTracks = sections.guidanceAudioTrackIndices.length > 0;
  const hasRange = analyzed.some((range) => range.endSec > range.startSec);
  const isValid = hasTracks && hasRange;
  const scopeEmptyReason = hasRange
    ? null
    : getScopeEmptyReason(sections.scope, sequence);
  const totalAudioClips = sequence.audioTracks.reduce(
    (sum, track) => sum + track.clipCount,
    0
  );

  const toggleTrack = (index: number, checked: boolean) => {
    const next = checked
      ? [...sections.guidanceAudioTrackIndices, index].sort((a, b) => a - b)
      : sections.guidanceAudioTrackIndices.filter((i) => i !== index);
    onChange({ ...sections, guidanceAudioTrackIndices: next });
  };

  return (
    <div className="page">
      <Field
        label="What to analyze"
        action={
          <button
            className="link"
            disabled={refreshing}
            onClick={onRefresh}
            title="Re-read the sequence (also happens when you click back into this panel)"
          >
            <RefreshIcon size={12} />
            {refreshing ? "Reading…" : "Refresh"}
          </button>
        }
      >
        <SegmentedTabs
          options={SCOPE_OPTIONS}
          value={sections.scope}
          onChange={(scope) => onChange({ ...sections, scope })}
        />
        <p className="field-hint">{scopeHint(sections.scope, sequence)}</p>
      </Field>

      <Field
        label="Listen to tracks"
        hint="Silences are found on these tracks. Cuts still apply to every track."
      >
        <div className="track-list">
          {sequence.audioTracks.map((track) => (
            <Checkbox
              key={track.index}
              checked={sections.guidanceAudioTrackIndices.includes(track.index)}
              onChange={(checked) => toggleTrack(track.index, checked)}
              label={track.label ? `${track.name} · ${track.label}` : track.name}
              hint={`${track.clipCount} clip${track.clipCount === 1 ? "" : "s"}${
                track.muted ? " · muted" : ""
              }`}
            />
          ))}
        </div>
      </Field>

      <Field label="Timeline overview">
        <MiniTimeline
          durationSec={sequence.durationSec}
          analyzed={analyzed}
          ignored={ignored}
          processed={processed}
        />
      </Field>

      <Disclosure label="Advanced">
        <Field
          label="Video audio extract format"
          hint="How ffmpeg pulls audio out of video files before analysis. WAV is best for silence detection; MP3 only saves disk space."
        >
          <SegmentedTabs
            options={EXTRACT_OPTIONS}
            value={settings.extractAudioFormat}
            onChange={(extractAudioFormat) =>
              onSettingsChange({ ...settings, extractAudioFormat })
            }
          />
        </Field>
      </Disclosure>

      {totalAudioClips === 0 && (
        <p className="warning">
          <WarningIcon />
          <span>
            No clips on the audio tracks yet. Add audio to the timeline before
            analyzing — video-only sequences have nothing to detect.
          </span>
        </p>
      )}

      {error && (
        <p className="warning is-error selectable">
          <WarningIcon />
          <span>{error}</span>
        </p>
      )}

      {!isValid && (
        <p className="warning">
          <WarningIcon />
          <span>
            {!hasTracks
              ? "Pick at least one track to listen to."
              : scopeEmptyReason
                ? scopeEmptyReason
                : "The chosen range is empty."}
          </span>
        </p>
      )}

      <button
        className="primary primary-wide is-neutral"
        disabled={!isValid}
        onClick={onValidate}
      >
        <WaveIcon />
        <span className="primary-label">Analyze audio</span>
      </button>
    </div>
  );
};
