import type { PacingPreset, PresetName } from "../../../shared/types";

/**
 * Built-in pacing presets (§3.2). Only "Jumpy" is taken from the reference
 * product; the rest are extrapolations to be tuned against real footage.
 */
export const BUILT_IN_PRESETS: Record<
  Exclude<PresetName, "custom">,
  PacingPreset
> = {
  calm: {
    name: "Calm",
    removeSilencesLongerThanMs: 500,
    keepTalksLongerThanMs: 400,
    marginBeforeMs: 200,
    marginAfterMs: 200,
    minTimeBetweenCutsEnabled: false,
    minTimeBetweenCutsMs: 2500,
  },
  measured: {
    name: "Measured",
    removeSilencesLongerThanMs: 300,
    keepTalksLongerThanMs: 250,
    marginBeforeMs: 100,
    marginAfterMs: 100,
    minTimeBetweenCutsEnabled: false,
    minTimeBetweenCutsMs: 1900,
  },
  paced: {
    name: "Paced",
    removeSilencesLongerThanMs: 180,
    keepTalksLongerThanMs: 150,
    marginBeforeMs: 60,
    marginAfterMs: 60,
    minTimeBetweenCutsEnabled: false,
    minTimeBetweenCutsMs: 1400,
  },
  energetic: {
    name: "Energetic",
    removeSilencesLongerThanMs: 120,
    keepTalksLongerThanMs: 100,
    marginBeforeMs: 40,
    marginAfterMs: 40,
    minTimeBetweenCutsEnabled: false,
    minTimeBetweenCutsMs: 1100,
  },
  jumpy: {
    name: "Jumpy",
    removeSilencesLongerThanMs: 80,
    keepTalksLongerThanMs: 80,
    marginBeforeMs: 25,
    marginAfterMs: 25,
    minTimeBetweenCutsEnabled: false,
    minTimeBetweenCutsMs: 1000,
  },
};

export const BUILT_IN_PRESET_ORDER: Exclude<PresetName, "custom">[] = [
  "calm",
  "measured",
  "paced",
  "energetic",
  "jumpy",
];

export const DEFAULT_PRESET: Exclude<PresetName, "custom"> = "measured";

export const DEFAULT_NOISE_THRESHOLD_DB = -30;

/** True when the two presets describe the same pacing (name aside). */
export const pacingEquals = (a: PacingPreset, b: PacingPreset) =>
  a.removeSilencesLongerThanMs === b.removeSilencesLongerThanMs &&
  a.keepTalksLongerThanMs === b.keepTalksLongerThanMs &&
  a.marginBeforeMs === b.marginBeforeMs &&
  a.marginAfterMs === b.marginAfterMs &&
  a.minTimeBetweenCutsEnabled === b.minTimeBetweenCutsEnabled &&
  a.minTimeBetweenCutsMs === b.minTimeBetweenCutsMs;
