import type { ScopeMode, SequenceInfo, TimeRange } from "../../../shared/types";

/** The parts of the timeline that page 1's scope choice puts in play. */
export const getAnalyzedRanges = (
  scope: ScopeMode,
  sequence: SequenceInfo
): TimeRange[] => {
  if (scope === "in_out") {
    if (sequence.inPointSec === null || sequence.outPointSec === null) return [];
    return [{ startSec: sequence.inPointSec, endSec: sequence.outPointSec }];
  }
  if (scope === "selected_clips") return sequence.selectedRanges;
  return [{ startSec: 0, endSec: sequence.durationSec }];
};

export const invertRanges = (
  ranges: TimeRange[],
  durationSec: number
): TimeRange[] => {
  const gaps: TimeRange[] = [];
  let cursor = 0;
  ranges.forEach((range) => {
    if (range.startSec > cursor) {
      gaps.push({ startSec: cursor, endSec: range.startSec });
    }
    cursor = Math.max(cursor, range.endSec);
  });
  if (cursor < durationSec) gaps.push({ startSec: cursor, endSec: durationSec });
  return gaps;
};

export const intersectRanges = (a: TimeRange[], b: TimeRange[]): TimeRange[] => {
  const result: TimeRange[] = [];
  a.forEach((left) => {
    b.forEach((right) => {
      const startSec = Math.max(left.startSec, right.startSec);
      const endSec = Math.min(left.endSec, right.endSec);
      if (endSec - startSec > 0.001) result.push({ startSec, endSec });
    });
  });
  return result.sort((x, y) => x.startSec - y.startSec);
};

/** Merge overlapping/adjacent ranges (same role as ExtendScript mergeRanges). */
export const mergeRanges = (ranges: TimeRange[]): TimeRange[] => {
  if (ranges.length === 0) return [];
  const sorted = [...ranges].sort((a, b) => a.startSec - b.startSec);
  const merged: TimeRange[] = [
    { startSec: sorted[0].startSec, endSec: sorted[0].endSec },
  ];
  for (let i = 1; i < sorted.length; i++) {
    const previous = merged[merged.length - 1];
    if (sorted[i].startSec <= previous.endSec + 0.001) {
      if (sorted[i].endSec > previous.endSec) previous.endSec = sorted[i].endSec;
    } else {
      merged.push({ startSec: sorted[i].startSec, endSec: sorted[i].endSec });
    }
  }
  return merged;
};

/** Bounds covering every clip, used to focus the page-2 scrubber on real media. */
export const clipContentBounds = (
  clips: { timelineStartSec: number; timelineEndSec: number }[]
): TimeRange | null => {
  if (clips.length === 0) return null;
  let startSec = clips[0].timelineStartSec;
  let endSec = clips[0].timelineEndSec;
  clips.forEach((clip) => {
    if (clip.timelineStartSec < startSec) startSec = clip.timelineStartSec;
    if (clip.timelineEndSec > endSec) endSec = clip.timelineEndSec;
  });
  if (!isFinite(startSec) || !isFinite(endSec)) return null;
  if (endSec - startSec < 0.001) return null;
  return { startSec, endSec };
};

/** True for a usable (finite, positive-length) range. */
export const isRangeNonEmpty = (range: TimeRange) =>
  isFinite(range.startSec) &&
  isFinite(range.endSec) &&
  range.endSec - range.startSec > 0.001;

/**
 * Why page 1 cannot validate, or null when the scope is usable.
 * Pure helper so the empty-state copy is tested, not eyeballed.
 */
export const getScopeEmptyReason = (
  scope: ScopeMode,
  sequence: SequenceInfo
): string | null => {
  if (!isFinite(sequence.durationSec) || sequence.durationSec <= 0.001) {
    return "This sequence looks empty (duration is zero). Add clips to the timeline, then refresh.";
  }
  if (scope === "in_out") {
    if (sequence.inPointSec === null || sequence.outPointSec === null) {
      return sequence.selectedRanges.length > 0
        ? "No in/out points are set, but clips are selected. Switch to Selected clips, or mark In/Out with I / O and refresh."
        : "No in/out points are set. Mark In/Out with I / O, then refresh.";
    }
    return null;
  }
  if (scope === "selected_clips") {
    return sequence.selectedRanges.length === 0
      ? "Nothing is selected in the timeline. Select clips, then refresh."
      : null;
  }
  return null;
};

/**
 * Why page 2 shows zero cuts, or null when cuts exist.
 * Order matters: window exclusion is checked before pacing, pacing before
 * raw detection — the most actionable reason wins.
 */
export const getNoCutsReason = (args: {
  silencesCount: number;
  preWindowCutsCount: number;
  cutsCount: number;
}): string | null => {
  if (args.cutsCount > 0) return null;
  if (args.preWindowCutsCount > 0) {
    return "Cuts exist but fall outside the In/Out scrubber or decoded-audio coverage. Widen the In/Out range or re-analyze a wider scope.";
  }
  if (args.silencesCount > 0) {
    return "Silence was detected but pacing filtered it out. Lower “Remove Silences Longer Than”, reduce margins, or lower the noise threshold.";
  }
  return "No silence detected at the current threshold. Lower the noise threshold or run “Calculate by AI”.";
};
