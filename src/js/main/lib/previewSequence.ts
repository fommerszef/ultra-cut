import type { SequenceInfo } from "../../../shared/types";

/**
 * Only used when the panel runs in a plain browser (`npm run dev` / `serve`),
 * where there is no Premiere to query. Inside Premiere the panel always uses
 * real data from `getSequenceInfo`.
 */
export const PREVIEW_SEQUENCE: SequenceInfo = {
  name: "Preview_Sequence",
  durationSec: 96,
  zeroPointSec: 0,
  frameRate: 25,
  videoTrackCount: 2,
  audioTracks: [
    { index: 0, name: "A1", label: "Interview Mic", clipCount: 8, muted: false },
    { index: 1, name: "A2", label: "Camera Scratch", clipCount: 8, muted: false },
    { index: 2, name: "A3", label: "Room Tone", clipCount: 3, muted: false },
    { index: 3, name: "A4", label: "Music Bed", clipCount: 1, muted: true },
  ],
  inPointSec: 21,
  outPointSec: 75,
  selectedRanges: [
    { startSec: 4, endSec: 26 },
    { startSec: 38, endSec: 61 },
    { startSec: 70, endSec: 88 },
  ],
};
