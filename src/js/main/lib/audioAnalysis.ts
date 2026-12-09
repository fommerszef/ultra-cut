import { fs } from "../../lib/cep/node";
import type {
  ClipAudioSource,
  ExtractAudioFormat,
  TimeRange,
} from "../../../shared/types";
import { amplitudeToDb, WINDOW_MS, type AudioProfile } from "./audioProfile";
import {
  AnalysisCancelledError,
  extractClipAudio,
  getFfmpegStatus,
  resetFfmpegStatus,
} from "./ffmpegExtract";
import { mergeRanges } from "./ranges";
import { getSharedAudioContext } from "./audioContext";
import { exceedsDirectDecodeBudget } from "./decodeBudget";
import {
  buildCompactSamples,
  MAX_PLAYBACK_BYTES,
  PLAYBACK_SAMPLE_RATE,
  type PlaybackClip,
} from "./playbackStore";

export { AnalysisCancelledError };
export type { PlaybackClip };

/**
 * The real audio pipeline (§4.2). Premiere does not expose a mixed-down stream
 * through ExtendScript, so the profile is assembled clip by clip from source
 * media and aligned back to absolute sequence time.
 *
 * Audio-only sources are read directly through Node `fs`. Video sources go
 * through the optional ffmpeg sidecar (§4.2 point 2), which extracts the
 * clip's SOURCE in/out range as mono WAV on stdout. Audio files too large to
 * decode whole (see decodeBudget.ts) take the ffmpeg route as well when it is
 * available. When ffmpeg is not bundled, video clips are skipped and the rest
 * of the run continues.
 */

export interface SkippedClip {
  name: string;
  reason: string;
}

export interface AnalysisResult {
  profile: AudioProfile;
  analyzedClips: number;
  decodedFiles: number;
  skipped: SkippedClip[];
  /** Guidance track indices that contributed audio. */
  tracksUsed: number[];
  /** Whether the ffmpeg sidecar was available for this run. */
  ffmpegAvailable: boolean;
  /**
   * Compact mono int16 copies of each clip's used range, for in-panel preview
   * playback (not written to disk). See playbackStore.ts.
   */
  playbackClips: PlaybackClip[];
  /** Bytes held by playbackClips. */
  playbackBytes: number;
  /** Clips analyzed but left out of preview because the memory cap was hit. */
  playbackDroppedClips: number;
  /**
   * Merged timeline spans where guidance audio was actually decoded.
   * Empty heads / gaps between clips stay out of this set so they are never
   * treated as cuttable "silence" (that would razor B-roll with no mic).
   */
  coverage: TimeRange[];
}

export type ProgressHandler = (pct: number, message: string) => void;

/** Supports both the promise and the callback form of decodeAudioData. */
const decode = (context: AudioContext, data: ArrayBuffer) =>
  new Promise<AudioBuffer>((resolve, reject) => {
    const maybePromise = context.decodeAudioData(data, resolve, reject);
    if (maybePromise && typeof maybePromise.then === "function") {
      maybePromise.then(resolve, reject);
    }
  });

const readFileAsArrayBuffer = (filePath: string): ArrayBuffer => {
  const buffer = fs.readFileSync(filePath);
  return buffer.buffer.slice(
    buffer.byteOffset,
    buffer.byteOffset + buffer.byteLength
  ) as ArrayBuffer;
};

const errorText = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/** False when the size cannot be read, so the direct path reports the real error. */
const isTooLargeToDecodeWhole = (mediaPath: string) => {
  try {
    return exceedsDirectDecodeBudget(mediaPath, fs.statSync(mediaPath).size);
  } catch {
    return false;
  }
};

const UNSUPPORTED_BROWSER_AUDIO = ",wma,caf,";
export const isUnsupportedBrowserAudio = (mediaPath: string) => {
  const dot = mediaPath.lastIndexOf(".");
  if (dot < 0) return false;
  const ext = mediaPath.substring(dot + 1).toLowerCase();
  return UNSUPPORTED_BROWSER_AUDIO.indexOf(`,${ext},`) > -1;
};

/** Lets the panel repaint between clips so the progress bar actually moves. */
const yieldToUi = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** The clip's source range as [low, high], whatever order in/out arrive in. */
export const sourceBounds = (clip: Pick<ClipAudioSource, "sourceInSec" | "sourceOutSec">) => ({
  lowSec: Math.min(clip.sourceInSec, clip.sourceOutSec),
  highSec: Math.max(clip.sourceInSec, clip.sourceOutSec),
});

/**
 * Source-time span heard during timeline [fromTimeline, toTimeline) of a clip.
 * Forward clips run lowSec -> highSec; reverse-speed clips run highSec ->
 * lowSec, so their first timeline frame is the LAST source frame.
 */
export const sourceSpanForTimeline = (
  clip: Pick<
    ClipAudioSource,
    "sourceInSec" | "sourceOutSec" | "timelineStartSec" | "speed" | "reversed"
  >,
  fromTimeline: number,
  toTimeline: number
) => {
  const speed = clip.speed > 0 ? clip.speed : 1;
  const { lowSec, highSec } = sourceBounds(clip);
  const a = (fromTimeline - clip.timelineStartSec) * speed;
  const b = (toTimeline - clip.timelineStartSec) * speed;
  return clip.reversed
    ? { fromSec: highSec - b, toSec: highSec - a }
    : { fromSec: lowSec + a, toSec: lowSec + b };
};

/**
 * Writes one clip's peak-per-window values into a track's profile.
 *
 * Timeline time is mapped back to source time through the clip's trim, speed
 * and direction (§4.2 point 1 / point 5): a retimed clip's source in/out span
 * a different length than its timeline placement, so `speed` stretches or
 * compresses the source window into the timeline windows, and a reversed clip
 * reads its source range back to front.
 *
 * When `bufferIsTrimmed` is true (ffmpeg extract), sample 0 of the buffer is
 * already at the low end of the source range, so that origin is subtracted
 * before indexing. Full-file audio reads leave the origin at 0.
 */
const writeClipPeaks = (
  peaks: Float32Array,
  channels: Float32Array[],
  sampleRate: number,
  clip: ClipAudioSource,
  windowSec: number,
  bufferIsTrimmed: boolean
) => {
  if (channels.length === 0) return;

  const sampleCount = channels[0].length;
  const bufferOriginSec = bufferIsTrimmed ? sourceBounds(clip).lowSec : 0;

  const firstWindow = Math.max(0, Math.floor(clip.timelineStartSec / windowSec));
  const lastWindow = Math.min(
    peaks.length - 1,
    Math.ceil(clip.timelineEndSec / windowSec) - 1
  );

  for (let w = firstWindow; w <= lastWindow; w++) {
    const fromTimeline = Math.max(w * windowSec, clip.timelineStartSec);
    const toTimeline = Math.min((w + 1) * windowSec, clip.timelineEndSec);
    if (toTimeline <= fromTimeline) continue;

    const span = sourceSpanForTimeline(clip, fromTimeline, toTimeline);
    const fromSource = span.fromSec;
    const toSource = span.toSec;

    const startSample = Math.max(
      0,
      Math.floor((fromSource - bufferOriginSec) * sampleRate)
    );
    const endSample = Math.min(
      sampleCount,
      Math.ceil((toSource - bufferOriginSec) * sampleRate)
    );
    if (endSample <= startSample) continue;

    let peak = 0;
    for (let ch = 0; ch < channels.length; ch++) {
      const data = channels[ch];
      for (let s = startSample; s < endSample; s++) {
        const value = data[s] < 0 ? -data[s] : data[s];
        if (value > peak) peak = value;
      }
    }
    if (peak > peaks[w]) peaks[w] = peak;
  }
};

const cacheKeyForClip = (
  clip: ClipAudioSource,
  trimmed: boolean,
  format: ExtractAudioFormat
) => {
  if (!trimmed) return clip.mediaPath;
  const { lowSec, highSec } = sourceBounds(clip);
  return `${clip.mediaPath}|${lowSec.toFixed(5)}|${highSec.toFixed(5)}|${format}`;
};

export interface AnalyzeClipsOptions {
  extractFormat?: ExtractAudioFormat;
  signal?: AbortSignal;
}

const throwIfAborted = (signal?: AbortSignal) => {
  if (signal?.aborted) throw new AnalysisCancelledError();
};

export const analyzeClips = async (
  clips: ClipAudioSource[],
  durationSec: number,
  onProgress: ProgressHandler,
  options: AnalyzeClipsOptions = {}
): Promise<AnalysisResult> => {
  const extractFormat: ExtractAudioFormat =
    options.extractFormat === "mp3" ? "mp3" : "wav";
  const signal = options.signal;
  const windowSec = WINDOW_MS / 1000;
  const windowCount = Math.max(1, Math.ceil(durationSec / windowSec));
  const skipped: SkippedClip[] = [];
  const usable: ClipAudioSource[] = [];

  throwIfAborted(signal);

  // Fresh probe each run so a newly-copied binary is noticed without a restart.
  resetFfmpegStatus();
  const ffmpeg = getFfmpegStatus();

  clips.forEach((clip) => {
    if (clip.disabled) {
      skipped.push({ name: clip.name, reason: "clip is disabled" });
      return;
    }
    if (clip.unsupportedReason) {
      skipped.push({ name: clip.name, reason: clip.unsupportedReason });
      return;
    }
    if (!clip.mediaPath) {
      skipped.push({
        name: clip.name,
        reason: "no media path (offline or synthetic clip)",
      });
      return;
    }
    if (clip.sourceKind === "audio") {
      if (isUnsupportedBrowserAudio(clip.mediaPath) && !ffmpeg.available) {
        skipped.push({
          name: clip.name,
          reason:
            "format unsupported by browser audio decoder (wma/caf) — ffmpeg not bundled",
        });
        return;
      }
      usable.push(clip);
      return;
    }
    if (clip.sourceKind === "video") {
      if (!ffmpeg.available) {
        skipped.push({
          name: clip.name,
          reason:
            "video source — ffmpeg not bundled (place binary under extension/ffmpeg/<platform>/)",
        });
        return;
      }
      usable.push(clip);
      return;
    }
    skipped.push({
      name: clip.name,
      reason: "unknown source kind — cannot extract audio",
    });
  });

  // Route and cache key for every clip, decided up front so each decoded
  // buffer can be dropped as soon as the last clip that needs it is done.
  const tooLargeByPath = new Map<string, boolean>();
  const plan = usable.map((clip) => {
    let viaFfmpeg =
      clip.sourceKind === "video" || isUnsupportedBrowserAudio(clip.mediaPath);
    if (!viaFfmpeg && ffmpeg.available) {
      let tooLarge = tooLargeByPath.get(clip.mediaPath);
      if (tooLarge === undefined) {
        tooLarge = isTooLargeToDecodeWhole(clip.mediaPath);
        tooLargeByPath.set(clip.mediaPath, tooLarge);
      }
      viaFfmpeg = tooLarge;
    }
    return { clip, viaFfmpeg, key: cacheKeyForClip(clip, viaFfmpeg, extractFormat) };
  });
  const usesLeft = new Map<string, number>();
  plan.forEach((step) => usesLeft.set(step.key, (usesLeft.get(step.key) ?? 0) + 1));

  // One decode per unique byte source. Full audio files share a path key;
  // ffmpeg extracts are keyed by path + source range so retimed/trimmed
  // ranges of the same file do not collide. Entries are released after their
  // last use: a full-file decode is float32 at the context rate, every
  // channel, and must not outlive the clips that read it.
  const decoded = new Map<
    string,
    { channels: Float32Array[]; sampleRate: number; trimmed: boolean }
  >();
  const perTrack = new Map<number, Float32Array>();
  const playbackClips: PlaybackClip[] = [];
  const playbackCache = new Map<string, Int16Array>();
  let playbackBytes = 0;
  let playbackDroppedClips = 0;
  const coverageRaw: TimeRange[] = [];
  let analyzedClips = 0;
  let decodedFiles = 0;

  for (let i = 0; i < plan.length; i++) {
    const { clip, viaFfmpeg, key } = plan[i];
    try {
      await analyzeOne(clip, viaFfmpeg, key, i);
    } finally {
      const left = (usesLeft.get(key) ?? 1) - 1;
      usesLeft.set(key, left);
      if (left <= 0) decoded.delete(key);
    }
  }

  async function analyzeOne(
    clip: ClipAudioSource,
    viaFfmpeg: boolean,
    key: string,
    i: number
  ) {
    throwIfAborted(signal);
    onProgress(
      20 + Math.round((i / Math.max(usable.length, 1)) * 70),
      viaFfmpeg
        ? `Extracting ${clip.name} (${i + 1}/${usable.length}) as ${extractFormat}`
        : `Reading ${clip.name} (${i + 1}/${usable.length})`
    );
    await yieldToUi();
    throwIfAborted(signal);

    let entry = decoded.get(key);

    if (!entry) {
      try {
        if (!fs.existsSync(clip.mediaPath)) {
          skipped.push({
            name: clip.name,
            reason: `file not found: ${clip.mediaPath}`,
          });
          return;
        }

        let bytes: ArrayBuffer;
        if (viaFfmpeg) {
          // SOURCE time, not timeline time — speed and direction are applied
          // later in writeClipPeaks. Always extracted forward, low -> high.
          const { lowSec, highSec } = sourceBounds(clip);
          bytes = await extractClipAudio({
            mediaPath: clip.mediaPath,
            sourceInSec: lowSec,
            sourceOutSec: highSec,
            format: extractFormat,
            signal,
          });
        } else {
          bytes = readFileAsArrayBuffer(clip.mediaPath);
        }

        throwIfAborted(signal);
        const buffer = await decode(getSharedAudioContext(), bytes);
        const channels: Float32Array[] = [];
        for (let c = 0; c < buffer.numberOfChannels; c++) {
          channels.push(buffer.getChannelData(c));
        }
        entry = { channels, sampleRate: buffer.sampleRate, trimmed: viaFfmpeg };
        decoded.set(key, entry);
        decodedFiles++;
      } catch (error) {
        if (error instanceof AnalysisCancelledError) throw error;
        skipped.push({
          name: clip.name,
          reason: viaFfmpeg
            ? `ffmpeg extract failed: ${errorText(error)}`
            : `could not decode ${clip.mediaPath}: ${errorText(error)}`,
        });
        return;
      }
    }

    let peaks = perTrack.get(clip.trackIndex);
    if (!peaks) {
      peaks = new Float32Array(windowCount);
      perTrack.set(clip.trackIndex, peaks);
    }
    writeClipPeaks(
      peaks,
      entry.channels,
      entry.sampleRate,
      clip,
      windowSec,
      entry.trimmed
    );
    coverageRaw.push({
      startSec: clip.timelineStartSec,
      endSec: clip.timelineEndSec,
    });
    analyzedClips++;

    // Preview copy: only the used source range, mono int16 at a low rate.
    const { lowSec, highSec } = sourceBounds(clip);
    const originSec = entry.trimmed ? lowSec : 0;
    const playbackKey = `${key}|${lowSec.toFixed(5)}|${highSec.toFixed(5)}|${
      clip.reversed ? "r" : "f"
    }`;
    let samples = playbackCache.get(playbackKey);
    if (!samples) {
      const expectedBytes = (highSec - lowSec) * PLAYBACK_SAMPLE_RATE * 2;
      if (playbackBytes + expectedBytes > MAX_PLAYBACK_BYTES) {
        playbackDroppedClips++;
        return;
      }
      samples = buildCompactSamples(
        entry.channels,
        entry.sampleRate,
        lowSec - originSec,
        highSec - originSec,
        PLAYBACK_SAMPLE_RATE,
        clip.reversed
      );
      playbackCache.set(playbackKey, samples);
      playbackBytes += samples.byteLength;
    }
    if (samples.length > 0) {
      playbackClips.push({
        timelineStartSec: clip.timelineStartSec,
        timelineEndSec: clip.timelineEndSec,
        speed: clip.speed > 0 ? clip.speed : 1,
        sampleRate: PLAYBACK_SAMPLE_RATE,
        samples,
      });
    }
  }

  onProgress(92, "Combining guidance tracks");
  await yieldToUi();

  // §4.2 step 4 — a moment is only silent when every guidance track is quiet,
  // so combine across tracks by taking the max. Timeline gaps stay at 0.
  const combined = new Float32Array(windowCount);
  perTrack.forEach((trackPeaks) => {
    for (let i = 0; i < windowCount; i++) {
      if (trackPeaks[i] > combined[i]) combined[i] = trackPeaks[i];
    }
  });

  onProgress(97, "Converting to dB");
  const peaks: number[] = new Array(windowCount);
  const db: number[] = new Array(windowCount);
  for (let i = 0; i < windowCount; i++) {
    peaks[i] = combined[i];
    db[i] = amplitudeToDb(combined[i]);
  }

  onProgress(100, "Analysis complete");

  return {
    profile: { durationSec, windowMs: WINDOW_MS, peaks, db },
    analyzedClips,
    decodedFiles,
    skipped,
    tracksUsed: Array.from(perTrack.keys()).sort((a, b) => a - b),
    ffmpegAvailable: ffmpeg.available,
    playbackClips,
    playbackBytes,
    playbackDroppedClips,
    coverage: mergeRanges(coverageRaw),
  };
};
