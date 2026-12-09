/**
 * Types shared across the three UltraCut layers:
 * UI (React) → analysis engine (JS/Node) → timeline engine (ExtendScript).
 */

export interface HostInfo {
  appVersion: string;
  projectName: string | null;
  activeSequenceName: string | null;
  videoTrackCount: number;
  audioTrackCount: number;
}

export interface AudioTrackInfo {
  /** Zero-based track index as Premiere reports it (A1 === index 0). */
  index: number;
  /** Editor-facing label, always "A<n>". */
  name: string;
  /** Premiere's own track name, when it has one. */
  label: string;
  clipCount: number;
  muted: boolean;
}

export interface SequenceInfo {
  name: string;
  /**
   * End of the sequence in absolute sequence time. All times in the panel —
   * clip positions, in/out points, the analysis profile — share this origin.
   */
  durationSec: number;
  /** Sequence start offset, non-zero when the timeline starts at a timecode. */
  zeroPointSec: number;
  frameRate: number;
  audioTracks: AudioTrackInfo[];
  videoTrackCount: number;
  /** In/out points, or null when the editor has not set a usable range. */
  inPointSec: number | null;
  outPointSec: number | null;
  /** Time ranges covered by the current clip selection, merged and sorted. */
  selectedRanges: TimeRange[];
}

/**
 * Wrapper so ExtendScript never has to return a bare `null` — bolt's evalTS
 * bridge rejects on a top-level null result.
 */
export interface SequenceResult {
  ok: boolean;
  message: string;
  sequence: SequenceInfo | null;
}

export type ClipSourceKind = "audio" | "video" | "unknown";

/** Everything the analysis pipeline needs to read one clip's audio (§4.2). */
export interface ClipAudioSource {
  trackIndex: number;
  name: string;
  mediaPath: string;
  /** Position on the timeline, in sequence time. */
  timelineStartSec: number;
  timelineEndSec: number;
  /** Trim points, in source-media time. */
  sourceInSec: number;
  sourceOutSec: number;
  /** 1 = normal; 2 = double speed, so source time advances twice as fast. */
  speed: number;
  /**
   * Reverse speed: the timeline plays the source range from sourceOutSec back
   * to sourceInSec, so the clip's first timeline frame is its last source frame.
   */
  reversed: boolean;
  sourceKind: ClipSourceKind;
  disabled: boolean;
  /**
   * Set when the clip cannot be read at all and the reason is known (nested
   * or multicam sequence). Empty otherwise.
   */
  unsupportedReason: string;
}

export interface ClipScanResult {
  ok: boolean;
  message: string;
  clips: ClipAudioSource[];
}

export interface QeProbeStep {
  label: string;
  ok: boolean;
  detail: string;
}

export interface MarkerSample {
  requestedStartSec: number;
  actualStartSec: number;
  requestedEndSec: number;
  actualEndSec: number;
}

export interface MarkerResult {
  ok: boolean;
  message: string;
  created: number;
  cleared: number;
  /** Which assignment form worked for the marker span on this version. */
  endStrategy: string;
  zeroPointSec: number;
  samples: MarkerSample[];
}

/** Outcome of duplicating the active sequence before a destructive run. */
export interface SequenceBackupResult {
  ok: boolean;
  message: string;
  /** Name given to the copy in the project panel ("" when none was made). */
  name: string;
}

export interface QeProbeReport {
  appVersion: string;
  sequenceName: string | null;
  steps: QeProbeStep[];
}

/** Per-track outcome of a timeline operation, for the diagnostics drawer. */
export interface TrackOpSummary {
  label: string;
  /** Boundaries that fell strictly inside a clip, so should have split it. */
  expectedRazors: number;
  razorErrors: number;
  clipsBefore: number;
  clipsAfter: number;
  /** Clips muted or lifted on this track. */
  affected: number;
  /** Clips slid left by the gap-closing sweep. */
  moved: number;
  note: string;
}

export interface TimelineOpResult {
  ok: boolean;
  message: string;
  mode: string;
  /** Which argument format QE's razor() accepted on this Premiere build. */
  razorFormat: string;
  /** Which undo-grouping mechanism was available, if any. */
  undoMethod: string;
  boundaries: number;
  razorErrors: number;
  affectedClips: number;
  durationBeforeSec: number;
  durationAfterSec: number;
  /** Gap-closing sweep (full Remove only). */
  moveStrategy: string;
  movedClips: number;
  /**
   * Worst gap between where a clip landed and where the shared offset math
   * said it should land. Anything above a frame means tracks drifted apart.
   */
  maxPositionErrorSec: number;
  tracks: TrackOpSummary[];
  steps: QeProbeStep[];
}

export type ScopeMode = "entire_timeline" | "in_out" | "selected_clips";

export interface Sections {
  scope: ScopeMode;
  /** Which A-tracks feed detection — separate from which tracks get cut. */
  guidanceAudioTrackIndices: number[];
}

export type PresetName =
  | "calm"
  | "measured"
  | "paced"
  | "energetic"
  | "jumpy"
  | "custom";

export interface PacingPreset {
  name: string;
  removeSilencesLongerThanMs: number;
  keepTalksLongerThanMs: number;
  marginBeforeMs: number;
  marginAfterMs: number;
  minTimeBetweenCutsEnabled: boolean;
  minTimeBetweenCutsMs: number;
}

export type SilenceManagement = "remove" | "keep" | "mute" | "remove_keep_spaces";

/** Container format ffmpeg pipes when extracting audio from video sources. */
export type ExtractAudioFormat = "wav" | "mp3";

export interface Settings {
  noiseThresholdDb: number;
  activePreset: PresetName;
  /** Active values, editable even when a preset is selected. */
  pacing: PacingPreset;
  silenceManagement: SilenceManagement;
  /**
   * ffmpeg stdout format for video → analysis. WAV is lossless for peak
   * detection; MP3 is smaller/faster but can soften quiet edges.
   */
  extractAudioFormat: ExtractAudioFormat;
}

/** Raw detection output, before pacing rules are applied. */
export interface SilenceRange {
  startSec: number;
  endSec: number;
}

/** After duration filter + margins + min-gap merge. */
export interface CutRange {
  startSec: number;
  endSec: number;
}

export interface TimeRange {
  startSec: number;
  endSec: number;
}
