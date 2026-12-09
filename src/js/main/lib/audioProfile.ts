import type {
  CutRange,
  PacingPreset,
  SilenceRange,
} from "../../../shared/types";

/** Analysis window size (§4.2 step 5). */
export const WINDOW_MS = 50;

/** Anything at or below this counts as digital silence. */
export const SILENCE_FLOOR_DB = -70;

export interface AudioProfile {
  durationSec: number;
  windowMs: number;
  /** Peak amplitude per window, 0..1. */
  peaks: number[];
  /** Peak level per window in dBFS. */
  db: number[];
}

export const amplitudeToDb = (amp: number) =>
  amp <= 0.00001 ? SILENCE_FLOOR_DB : Math.max(SILENCE_FLOOR_DB, 20 * Math.log10(amp));

export const dbToAmplitude = (db: number) => Math.pow(10, db / 20);

/** §4.2 step 5 — windows quieter than the threshold become raw silences. */
export const detectSilences = (
  profile: AudioProfile,
  thresholdDb: number
): SilenceRange[] => {
  const ranges: SilenceRange[] = [];
  const secPerWindow = profile.windowMs / 1000;
  let start: number | null = null;

  for (let i = 0; i < profile.db.length; i++) {
    const quiet = profile.db[i] < thresholdDb;
    if (quiet && start === null) start = i;
    if (!quiet && start !== null) {
      ranges.push({ startSec: start * secPerWindow, endSec: i * secPerWindow });
      start = null;
    }
  }
  if (start !== null) {
    ranges.push({
      startSec: start * secPerWindow,
      endSec: profile.db.length * secPerWindow,
    });
  }
  return ranges;
};

export interface PacingResult {
  /** Silences that survived the duration filters, before margins. */
  filtered: SilenceRange[];
  /** Final ranges to act on, after margins and the min-gap merge. */
  cuts: CutRange[];
}

/**
 * §4.2 step 6 — duration filters, then margins, then the min-gap merge pass.
 */
export const applyPacing = (
  silences: SilenceRange[],
  pacing: PacingPreset
): PacingResult => {
  if (silences.length === 0) return { filtered: [], cuts: [] };

  // Absorb speech islands shorter than "keep talks longer than".
  const absorbed: SilenceRange[] = [{ ...silences[0] }];
  for (let i = 1; i < silences.length; i++) {
    const previous = absorbed[absorbed.length - 1];
    const talkMs = (silences[i].startSec - previous.endSec) * 1000;
    if (talkMs < pacing.keepTalksLongerThanMs) {
      previous.endSec = silences[i].endSec;
    } else {
      absorbed.push({ ...silences[i] });
    }
  }

  // Drop silences shorter than "remove silences longer than".
  const filtered = absorbed.filter(
    (range) =>
      Math.round((range.endSec - range.startSec) * 1000) >=
      pacing.removeSilencesLongerThanMs
  );

  // Shrink each range inward by the margins.
  const withMargins: CutRange[] = [];
  filtered.forEach((range) => {
    const startSec = range.startSec + pacing.marginBeforeMs / 1000;
    const endSec = range.endSec - pacing.marginAfterMs / 1000;
    if (endSec - startSec > 0.001) withMargins.push({ startSec, endSec });
  });

  if (!pacing.minTimeBetweenCutsEnabled) {
    return { filtered, cuts: withMargins };
  }

  // Merge cuts that would leave an island shorter than the minimum.
  const cuts: CutRange[] = [];
  withMargins.forEach((range) => {
    const previous = cuts[cuts.length - 1];
    if (
      previous &&
      (range.startSec - previous.endSec) * 1000 < pacing.minTimeBetweenCutsMs
    ) {
      previous.endSec = range.endSec;
    } else {
      cuts.push({ ...range });
    }
  });

  return { filtered, cuts };
};

/**
 * "Calculate by AI" (§4.2) — a percentile heuristic, no model involved.
 * Windows sitting at the digital-silence floor are timeline gaps rather than
 * room tone, so they are excluded from the noise-floor estimate.
 */
export const suggestThresholdDb = (profile: AudioProfile) => {
  const sorted = profile.db
    .filter((db) => db > SILENCE_FLOOR_DB + 0.1)
    .sort((a, b) => a - b);
  if (sorted.length === 0) return -30;
  const percentile = (p: number) =>
    sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))];
  const noiseFloor = percentile(0.05);
  const speechLevel = percentile(0.7);
  const suggestion = noiseFloor + 0.3 * (speechLevel - noiseFloor);
  return Math.round(Math.min(-15, Math.max(-55, suggestion)));
};

export const totalDuration = (ranges: CutRange[]) =>
  ranges.reduce((sum, range) => sum + (range.endSec - range.startSec), 0);
