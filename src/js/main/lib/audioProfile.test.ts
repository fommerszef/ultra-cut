import { describe, expect, it } from "vitest";
import type { PacingPreset } from "../../../shared/types";
import {
  SILENCE_FLOOR_DB,
  WINDOW_MS,
  amplitudeToDb,
  applyPacing,
  dbToAmplitude,
  detectSilences,
  suggestThresholdDb,
  totalDuration,
  type AudioProfile,
} from "./audioProfile";

const pacing = (overrides: Partial<PacingPreset> = {}): PacingPreset => ({
  name: "Test",
  removeSilencesLongerThanMs: 300,
  keepTalksLongerThanMs: 250,
  marginBeforeMs: 150,
  marginAfterMs: 150,
  minTimeBetweenCutsEnabled: false,
  minTimeBetweenCutsMs: 1900,
  ...overrides,
});

const profileFromDb = (db: number[], windowMs = WINDOW_MS): AudioProfile => ({
  durationSec: (db.length * windowMs) / 1000,
  windowMs,
  peaks: db.map((v) => dbToAmplitude(v)),
  db: [...db],
});

describe("amplitudeToDb", () => {
  it("maps digital silence to the floor", () => {
    expect(amplitudeToDb(0)).toBe(SILENCE_FLOOR_DB);
    expect(amplitudeToDb(0.00001)).toBe(SILENCE_FLOOR_DB);
    expect(amplitudeToDb(-0.5)).toBe(SILENCE_FLOOR_DB);
  });

  it("maps full scale to 0 dB", () => {
    expect(amplitudeToDb(1)).toBeCloseTo(0, 10);
  });

  it("maps half amplitude to about -6 dB", () => {
    expect(amplitudeToDb(0.5)).toBeCloseTo(-6.0206, 3);
  });
});

describe("dbToAmplitude", () => {
  it("round-trips with amplitudeToDb", () => {
    for (const db of [-50, -30, -12, -6, 0]) {
      expect(amplitudeToDb(dbToAmplitude(db))).toBeCloseTo(db, 6);
    }
  });

  it("maps 0 dB to 1", () => {
    expect(dbToAmplitude(0)).toBeCloseTo(1, 10);
  });
});

describe("detectSilences", () => {
  it("returns no ranges when everything is loud", () => {
    const profile = profileFromDb([-10, -12, -20]);
    expect(detectSilences(profile, -30)).toEqual([]);
  });

  it("detects a single quiet block in the middle", () => {
    // 50ms windows: loud, quiet, quiet, loud
    const profile = profileFromDb([-10, -40, -45, -10]);
    const result = detectSilences(profile, -30);
    expect(result).toHaveLength(1);
    expect(result[0].startSec).toBeCloseTo(0.05, 10);
    expect(result[0].endSec).toBeCloseTo(0.15, 10);
  });

  it("uses strict < for the threshold boundary", () => {
    const profile = profileFromDb([-30, -30.5]);
    expect(detectSilences(profile, -30)).toEqual([
      { startSec: 0.05, endSec: 0.1 },
    ]);
  });

  it("closes a trailing silence at the profile end", () => {
    const profile = profileFromDb([-10, -40, -50]);
    const result = detectSilences(profile, -30);
    expect(result).toHaveLength(1);
    expect(result[0].startSec).toBeCloseTo(0.05, 10);
    expect(result[0].endSec).toBeCloseTo(0.15, 10);
  });

  it("detects leading silence from window 0", () => {
    const profile = profileFromDb([-50, -50, -10]);
    expect(detectSilences(profile, -30)).toEqual([
      { startSec: 0, endSec: 0.1 },
    ]);
  });

  it("returns empty for an empty profile", () => {
    const profile = profileFromDb([]);
    expect(detectSilences(profile, -30)).toEqual([]);
  });
});

describe("applyPacing", () => {
  it("returns empty for no silences", () => {
    expect(applyPacing([], pacing())).toEqual({ filtered: [], cuts: [] });
  });

  it("absorbs talk islands shorter than keepTalksLongerThanMs", () => {
    const silences = [
      { startSec: 0, endSec: 1 },
      // 100ms speech gap < 250ms keepTalks -> merged
      { startSec: 1.1, endSec: 2 },
    ];
    const { filtered } = applyPacing(silences, pacing());
    expect(filtered).toEqual([{ startSec: 0, endSec: 2 }]);
  });

  it("keeps talk islands at or above the threshold", () => {
    const silences = [
      { startSec: 0, endSec: 1 },
      // 250ms gap is NOT < 250, so it stays split
      { startSec: 1.25, endSec: 2 },
    ];
    const { filtered } = applyPacing(silences, pacing());
    expect(filtered).toHaveLength(2);
  });

  it("drops silences shorter than removeSilencesLongerThanMs", () => {
    const silences = [
      { startSec: 0, endSec: 0.2 }, // 200ms < 300ms -> dropped
      { startSec: 1, endSec: 1.5 }, // 500ms -> kept
    ];
    const { filtered } = applyPacing(
      silences,
      pacing({ keepTalksLongerThanMs: 0 })
    );
    expect(filtered).toEqual([{ startSec: 1, endSec: 1.5 }]);
  });

  it("shrinks cuts inward by margins", () => {
    const silences = [{ startSec: 1, endSec: 2 }];
    const { filtered, cuts } = applyPacing(
      silences,
      pacing({ keepTalksLongerThanMs: 0, removeSilencesLongerThanMs: 0 })
    );
    expect(filtered).toEqual([{ startSec: 1, endSec: 2 }]);
    expect(cuts).toEqual([{ startSec: 1.15, endSec: 1.85 }]);
  });

  it("drops cuts eaten entirely by margins", () => {
    const silences = [{ startSec: 1, endSec: 1.2 }]; // 200ms < 300ms margins
    const { cuts } = applyPacing(
      silences,
      pacing({ keepTalksLongerThanMs: 0, removeSilencesLongerThanMs: 0 })
    );
    expect(cuts).toEqual([]);
  });

  it("merges cuts closer than minTimeBetweenCuts when enabled", () => {
    const silences = [
      { startSec: 0, endSec: 1 },
      { startSec: 1.5, endSec: 2.5 },
    ];
    const base = pacing({
      keepTalksLongerThanMs: 0,
      removeSilencesLongerThanMs: 0,
      marginBeforeMs: 0,
      marginAfterMs: 0,
      minTimeBetweenCutsEnabled: true,
      minTimeBetweenCutsMs: 600,
    });
    const { cuts } = applyPacing(silences, base);
    // 500ms island between cuts < 600ms -> one merged cut
    expect(cuts).toEqual([{ startSec: 0, endSec: 2.5 }]);
  });

  it("leaves cuts alone when minTimeBetweenCuts is disabled", () => {
    const silences = [
      { startSec: 0, endSec: 1 },
      { startSec: 1.5, endSec: 2.5 },
    ];
    const { cuts } = applyPacing(
      silences,
      pacing({
        keepTalksLongerThanMs: 0,
        removeSilencesLongerThanMs: 0,
        marginBeforeMs: 0,
        marginAfterMs: 0,
      })
    );
    expect(cuts).toHaveLength(2);
  });
});

describe("suggestThresholdDb", () => {
  it("falls back to -30 when only digital silence exists", () => {
    const profile = profileFromDb([SILENCE_FLOOR_DB, SILENCE_FLOOR_DB]);
    expect(suggestThresholdDb(profile)).toBe(-30);
  });

  it("falls back to -30 for an empty profile", () => {
    expect(suggestThresholdDb(profileFromDb([]))).toBe(-30);
  });

  it("suggests between noise floor and speech level", () => {
    // 5th percentile ~ -50 (noise), 70th ~ -10 (speech):
    // -50 + 0.3 * 40 = -38
    const db = [...Array(10).fill(-50), ...Array(20).fill(-10)];
    expect(suggestThresholdDb(profileFromDb(db))).toBe(-38);
  });

  it("clamps to [-55, -15]", () => {
    expect(
      suggestThresholdDb(profileFromDb([...Array(10).fill(-60), ...Array(20).fill(-58)]))
    ).toBeGreaterThanOrEqual(-55);
    expect(
      suggestThresholdDb(profileFromDb([...Array(10).fill(-16), ...Array(20).fill(-10)]))
    ).toBeLessThanOrEqual(-15);
  });

  it("ignores digital-silence floor windows in the estimate", () => {
    const withGaps = profileFromDb([
      ...Array(50).fill(SILENCE_FLOOR_DB),
      ...Array(10).fill(-50),
      ...Array(20).fill(-10),
    ]);
    const withoutGaps = profileFromDb([
      ...Array(10).fill(-50),
      ...Array(20).fill(-10),
    ]);
    expect(suggestThresholdDb(withGaps)).toBe(suggestThresholdDb(withoutGaps));
  });
});

describe("totalDuration", () => {
  it("sums cut lengths", () => {
    expect(
      totalDuration([
        { startSec: 0, endSec: 1.5 },
        { startSec: 2, endSec: 2.25 },
      ])
    ).toBeCloseTo(1.75, 10);
  });

  it("is 0 for no cuts", () => {
    expect(totalDuration([])).toBe(0);
  });
});
