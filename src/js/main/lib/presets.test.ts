import { describe, expect, it } from "vitest";
import { BUILT_IN_PRESETS, BUILT_IN_PRESET_ORDER } from "./presets";
import { applyPacing } from "./audioProfile";

describe("BUILT_IN_PRESETS margin safety", () => {
  it.each(BUILT_IN_PRESET_ORDER)("preset %s margins do not cancel minimum silence", (key) => {
    const preset = BUILT_IN_PRESETS[key];
    const totalMarginsMs = preset.marginBeforeMs + preset.marginAfterMs;
    expect(totalMarginsMs).toBeLessThan(preset.removeSilencesLongerThanMs);
  });

  it.each(BUILT_IN_PRESET_ORDER)(
    "preset %s preserves a silence exactly at the minimum threshold",
    (key) => {
      const preset = BUILT_IN_PRESETS[key];
      const minDurationSec = preset.removeSilencesLongerThanMs / 1000;
      const silences = [{ startSec: 1.0, endSec: 1.0 + minDurationSec }];
      const { cuts } = applyPacing(silences, {
        ...preset,
        keepTalksLongerThanMs: 0,
        minTimeBetweenCutsEnabled: false,
      });

      expect(cuts.length).toBe(1);
      const remainingSec = cuts[0].endSec - cuts[0].startSec;
      expect(remainingSec).toBeGreaterThan(0.001);
    }
  );
});
