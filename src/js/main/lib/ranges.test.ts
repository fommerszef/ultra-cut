import { describe, expect, it } from "vitest";
import type { SequenceInfo } from "../../../shared/types";
import {
  clipContentBounds,
  getAnalyzedRanges,
  getNoCutsReason,
  getScopeEmptyReason,
  intersectRanges,
  invertRanges,
  isRangeNonEmpty,
  mergeRanges,
} from "./ranges";

const sequence = (overrides: Partial<SequenceInfo> = {}): SequenceInfo => ({
  name: "Seq",
  durationSec: 100,
  zeroPointSec: 0,
  frameRate: 25,
  audioTracks: [],
  videoTrackCount: 1,
  inPointSec: null,
  outPointSec: null,
  selectedRanges: [],
  ...overrides,
});

describe("getAnalyzedRanges", () => {
  it("covers the whole timeline for entire_timeline", () => {
    expect(getAnalyzedRanges("entire_timeline", sequence())).toEqual([
      { startSec: 0, endSec: 100 },
    ]);
  });

  it("returns [] for in_out without usable points", () => {
    expect(getAnalyzedRanges("in_out", sequence())).toEqual([]);
    expect(
      getAnalyzedRanges("in_out", sequence({ inPointSec: 10, outPointSec: null }))
    ).toEqual([]);
  });

  it("returns the in/out span", () => {
    expect(
      getAnalyzedRanges("in_out", sequence({ inPointSec: 10, outPointSec: 40 }))
    ).toEqual([{ startSec: 10, endSec: 40 }]);
  });

  it("passes selected ranges through", () => {
    const selectedRanges = [
      { startSec: 5, endSec: 10 },
      { startSec: 20, endSec: 30 },
    ];
    expect(
      getAnalyzedRanges("selected_clips", sequence({ selectedRanges }))
    ).toEqual(selectedRanges);
  });
});

describe("invertRanges", () => {
  it("returns the full span when nothing is analyzed", () => {
    expect(invertRanges([], 60)).toEqual([{ startSec: 0, endSec: 60 }]);
  });

  it("returns [] when the whole timeline is covered", () => {
    expect(invertRanges([{ startSec: 0, endSec: 60 }], 60)).toEqual([]);
  });

  it("returns head, middle and tail gaps", () => {
    expect(
      invertRanges(
        [
          { startSec: 10, endSec: 20 },
          { startSec: 30, endSec: 40 },
        ],
        50
      )
    ).toEqual([
      { startSec: 0, endSec: 10 },
      { startSec: 20, endSec: 30 },
      { startSec: 40, endSec: 50 },
    ]);
  });
});

describe("intersectRanges", () => {
  it("intersects overlapping spans", () => {
    expect(
      intersectRanges(
        [{ startSec: 0, endSec: 10 }],
        [{ startSec: 5, endSec: 15 }]
      )
    ).toEqual([{ startSec: 5, endSec: 10 }]);
  });

  it("returns [] without overlap", () => {
    expect(
      intersectRanges(
        [{ startSec: 0, endSec: 5 }],
        [{ startSec: 6, endSec: 10 }]
      )
    ).toEqual([]);
  });

  it("drops slivers at or below the 1ms epsilon", () => {
    expect(
      intersectRanges(
        [{ startSec: 0, endSec: 5 }],
        [{ startSec: 5, endSec: 10 }]
      )
    ).toEqual([]);
    // 0.5ms overlap is well below the epsilon -> dropped
    expect(
      intersectRanges(
        [{ startSec: 0, endSec: 5.0005 }],
        [{ startSec: 5, endSec: 10 }]
      )
    ).toEqual([]);
    // 2ms overlap is above the epsilon -> kept
    expect(
      intersectRanges(
        [{ startSec: 0, endSec: 5.002 }],
        [{ startSec: 5, endSec: 10 }]
      )
    ).toHaveLength(1);
  });

  it("returns results sorted by start", () => {
    expect(
      intersectRanges(
        [
          { startSec: 20, endSec: 30 },
          { startSec: 0, endSec: 10 },
        ],
        [{ startSec: 0, endSec: 100 }]
      )
    ).toEqual([
      { startSec: 0, endSec: 10 },
      { startSec: 20, endSec: 30 },
    ]);
  });
});

describe("mergeRanges", () => {
  it("returns [] for empty input", () => {
    expect(mergeRanges([])).toEqual([]);
  });

  it("merges overlapping ranges", () => {
    expect(
      mergeRanges([
        { startSec: 0, endSec: 10 },
        { startSec: 5, endSec: 15 },
      ])
    ).toEqual([{ startSec: 0, endSec: 15 }]);
  });

  it("merges adjacent ranges within the 1ms epsilon", () => {
    expect(
      mergeRanges([
        { startSec: 0, endSec: 10 },
        { startSec: 10.001, endSec: 20 },
      ])
    ).toEqual([{ startSec: 0, endSec: 20 }]);
  });

  it("keeps separated ranges apart", () => {
    expect(
      mergeRanges([
        { startSec: 0, endSec: 10 },
        { startSec: 11, endSec: 20 },
      ])
    ).toHaveLength(2);
  });

  it("sorts unsorted input before merging", () => {
    expect(
      mergeRanges([
        { startSec: 20, endSec: 30 },
        { startSec: 0, endSec: 10 },
      ])
    ).toEqual([
      { startSec: 0, endSec: 10 },
      { startSec: 20, endSec: 30 },
    ]);
  });
});

describe("clipContentBounds", () => {
  it("returns null for no clips", () => {
    expect(clipContentBounds([])).toBeNull();
  });

  it("bounds a single clip", () => {
    expect(
      clipContentBounds([{ timelineStartSec: 4, timelineEndSec: 9 }])
    ).toEqual({ startSec: 4, endSec: 9 });
  });

  it("bounds scattered clips", () => {
    expect(
      clipContentBounds([
        { timelineStartSec: 10, timelineEndSec: 12 },
        { timelineStartSec: 2, timelineEndSec: 5 },
        { timelineStartSec: 7, timelineEndSec: 20 },
      ])
    ).toEqual({ startSec: 2, endSec: 20 });
  });

  it("returns null for degenerate bounds", () => {
    expect(
      clipContentBounds([{ timelineStartSec: 5, timelineEndSec: 5 }])
    ).toBeNull();
  });

  it("returns null for non-finite clip times", () => {
    expect(
      clipContentBounds([
        { timelineStartSec: NaN, timelineEndSec: 5 },
      ])
    ).toBeNull();
  });
});

describe("isRangeNonEmpty", () => {
  it("accepts finite positive-length ranges", () => {
    expect(isRangeNonEmpty({ startSec: 1, endSec: 2 })).toBe(true);
  });

  it("rejects empty, inverted and non-finite ranges", () => {
    expect(isRangeNonEmpty({ startSec: 5, endSec: 5 })).toBe(false);
    expect(isRangeNonEmpty({ startSec: 5, endSec: 5.0005 })).toBe(false);
    expect(isRangeNonEmpty({ startSec: 5, endSec: 4 })).toBe(false);
    expect(isRangeNonEmpty({ startSec: NaN, endSec: 5 })).toBe(false);
    expect(isRangeNonEmpty({ startSec: 0, endSec: Infinity })).toBe(false);
  });
});

describe("getScopeEmptyReason", () => {
  it("flags zero-duration sequences first", () => {
    expect(
      getScopeEmptyReason("entire_timeline", sequence({ durationSec: 0 }))
    ).toMatch(/empty/i);
    expect(
      getScopeEmptyReason("in_out", sequence({ durationSec: NaN }))
    ).toMatch(/empty/i);
  });

  it("explains missing in/out, with a selection hint when relevant", () => {
    expect(getScopeEmptyReason("in_out", sequence())).toMatch(/No in\/out/);
    expect(
      getScopeEmptyReason(
        "in_out",
        sequence({ selectedRanges: [{ startSec: 1, endSec: 2 }] })
      )
    ).toMatch(/Selected clips/);
  });

  it("returns null for a usable in/out range", () => {
    expect(
      getScopeEmptyReason(
        "in_out",
        sequence({ inPointSec: 1, outPointSec: 2 })
      )
    ).toBeNull();
  });

  it("explains missing selection", () => {
    expect(getScopeEmptyReason("selected_clips", sequence())).toMatch(
      /Nothing is selected/
    );
    expect(
      getScopeEmptyReason(
        "selected_clips",
        sequence({ selectedRanges: [{ startSec: 1, endSec: 2 }] })
      )
    ).toBeNull();
  });

  it("returns null for entire_timeline with a real duration", () => {
    expect(getScopeEmptyReason("entire_timeline", sequence())).toBeNull();
  });
});

describe("getNoCutsReason", () => {
  it("returns null when cuts exist", () => {
    expect(
      getNoCutsReason({
        silencesCount: 2,
        preWindowCutsCount: 2,
        cutsCount: 1,
      })
    ).toBeNull();
  });

  it("points at the scrubber/coverage window first", () => {
    expect(
      getNoCutsReason({
        silencesCount: 2,
        preWindowCutsCount: 3,
        cutsCount: 0,
      })
    ).toMatch(/scrubber/i);
  });

  it("points at pacing when silence exists but cuts do not", () => {
    expect(
      getNoCutsReason({
        silencesCount: 2,
        preWindowCutsCount: 0,
        cutsCount: 0,
      })
    ).toMatch(/pacing/i);
  });

  it("points at the threshold when nothing was detected", () => {
    expect(
      getNoCutsReason({
        silencesCount: 0,
        preWindowCutsCount: 0,
        cutsCount: 0,
      })
    ).toMatch(/threshold/i);
  });
});
