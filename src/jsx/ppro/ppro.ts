/**
 * UltraCut - Premiere Pro ExtendScript layer.
 *
 * Every call that talks to Premiere lives in this module (see section 1 of the build
 * spec): if a UXP port is ever needed, only this layer is rewritten.
 *
 * This runs in ExtendScript (ES3), so no Array.forEach/map/filter and no
 * Object.keys - plain for-loops only.
 */

import type {
  AudioTrackInfo,
  ClipAudioSource,
  ClipScanResult,
  ClipSourceKind,
  HostInfo,
  MarkerResult,
  MarkerSample,
  QeProbeReport,
  QeProbeStep,
  SequenceBackupResult,
  SequenceInfo,
  SequenceResult,
  TimeRange,
  TimelineOpResult,
  TrackOpSummary,
} from "../../shared/types";
import { dispatchTS } from "../utils/utils";

const TICKS_PER_SECOND = 254016000000;

const ticksToSeconds = (ticks: string | number) => {
  const value = typeof ticks === "number" ? ticks : parseFloat(ticks);
  return isNaN(value) ? 0 : value / TICKS_PER_SECOND;
};

/**
 * How one sequence reports time. TrackItem times are normally 0-based, but a
 * build may add the zero point (start timecode) to them, and sequence.end may
 * or may not include it. Both are decided once per sequence from the clip
 * layout rather than per value, because "is this value past the zero point"
 * cannot tell an absolute time from a late relative one: on a 90-minute edit
 * starting at 01:00:00:00, everything after the hour mark looks absolute.
 */
interface TimeBase {
  zeroPointSec: number;
  durationSec: number;
  /** True when TrackItem times already include the zero point. */
  clipsAbsolute: boolean;
}

/** Earliest clip start and latest clip end over every track, or -1 when empty. */
const getClipExtents = (sequence: Sequence) => {
  let first = -1;
  let last = -1;
  const scan = (tracks: TrackCollection) => {
    for (let t = 0; t < tracks.numTracks; t++) {
      try {
        const clips = tracks[t].clips;
        const count = clips.numItems;
        if (count === 0) continue;
        const start = clips[0].start.seconds;
        const end = clips[count - 1].end.seconds;
        if (first < 0 || start < first) first = start;
        if (end > last) last = end;
      } catch (e) {}
    }
  };
  try {
    scan(sequence.videoTracks);
  } catch (e) {}
  try {
    scan(sequence.audioTracks);
  } catch (e) {}
  return { first: first, last: last };
};

const getTimeBase = (sequence: Sequence): TimeBase => {
  let zeroPointSec = 0;
  try {
    zeroPointSec = ticksToSeconds(sequence.zeroPoint);
  } catch (e) {}
  let rawEndSec = 0;
  try {
    rawEndSec = ticksToSeconds(sequence.end);
  } catch (e) {}

  if (zeroPointSec <= 1) {
    return { zeroPointSec: zeroPointSec, durationSec: rawEndSec, clipsAbsolute: false };
  }

  const extents = getClipExtents(sequence);
  if (extents.last < 0) {
    return {
      zeroPointSec: zeroPointSec,
      durationSec: rawEndSec > zeroPointSec ? rawEndSec - zeroPointSec : rawEndSec,
      clipsAbsolute: false,
    };
  }

  // sequence.end is where the last clip ends, so the gap between the two says
  // which origin the clips use - whenever end and clips disagree on it:
  //   end - lastClipEnd ~ +zeroPoint -> end absolute, clips 0-based
  //   end - lastClipEnd ~ -zeroPoint -> end 0-based, clips absolute
  // Only when both share an origin (gap ~ 0) does this fall back to the
  // first-clip test, which misreads a 0-based edit whose first clip sits past
  // the zero point (e.g. first clip at 65 min on a 01:00:00:00 sequence).
  const endGap = rawEndSec - extents.last;
  let clipsAbsolute: boolean;
  if (Math.abs(endGap - zeroPointSec) < 0.5) {
    clipsAbsolute = false;
  } else if (Math.abs(endGap + zeroPointSec) < 0.5) {
    clipsAbsolute = true;
  } else {
    clipsAbsolute = extents.first >= zeroPointSec - 0.5;
  }
  const lastClipEndSec = clipsAbsolute ? extents.last - zeroPointSec : extents.last;
  // The sequence ends where its last clip ends; keep the reading that agrees.
  const endIsAbsolute =
    Math.abs(rawEndSec - zeroPointSec - lastClipEndSec) <
    Math.abs(rawEndSec - lastClipEndSec);
  return {
    zeroPointSec: zeroPointSec,
    durationSec: endIsAbsolute ? rawEndSec - zeroPointSec : rawEndSec,
    clipsAbsolute: clipsAbsolute,
  };
};

const clipTimeToRelative = (base: TimeBase, sec: number) =>
  base.clipsAbsolute && !isNaN(sec) ? sec - base.zeroPointSec : sec;

/**
 * DOM clip time -> absolute sequence time, the coordinate system the cut
 * pipeline works in (ranges + zero point, playhead positions). Negative values
 * are the "unreadable" sentinel and pass through untouched.
 */
const clipTimeToAbsolute = (base: TimeBase, sec: number) =>
  base.clipsAbsolute || isNaN(sec) || sec < 0 ? sec : sec + base.zeroPointSec;

/** Absolute sequence time -> the origin DOM clip times are reported in. */
const clipTimeToRelativeOrigin = (base: TimeBase, absSec: number) =>
  base.clipsAbsolute ? absSec : absSec - base.zeroPointSec;

/**
 * Phase 0 bridge probe: proves the CEP panel can reach ExtendScript, that
 * ExtendScript can reach the Premiere DOM, and that a typed object survives the
 * round trip back to React.
 */
export const getHostInfo = (): HostInfo => {
  const project = app.project;
  const sequence = project && project.activeSequence ? project.activeSequence : null;
  return {
    appVersion: app.version,
    projectName: project ? project.name : null,
    activeSequenceName: sequence ? sequence.name : null,
    videoTrackCount: sequence ? sequence.videoTracks.numTracks : 0,
    audioTrackCount: sequence ? sequence.audioTracks.numTracks : 0,
  };
};

const getAudioTracks = (sequence: Sequence): AudioTrackInfo[] => {
  const tracks: AudioTrackInfo[] = [];
  const count = sequence.audioTracks.numTracks;
  for (let i = 0; i < count; i++) {
    const track = sequence.audioTracks[i];
    let label = "";
    let clipCount = 0;
    let muted = false;
    try {
      label = track.name ? String(track.name) : "";
    } catch (e) {}
    try {
      clipCount = track.clips.numItems;
    } catch (e) {}
    try {
      muted = track.isMuted();
    } catch (e) {}
    tracks.push({
      index: i,
      name: "A" + (i + 1),
      label: label,
      clipCount: clipCount,
      muted: muted,
    });
  }
  return tracks;
};

/** Sorts and merges overlapping ranges so multi-track selections collapse. */
const mergeRanges = (ranges: TimeRange[]): TimeRange[] => {
  if (ranges.length === 0) return [];
  ranges.sort(function (a, b) {
    return a.startSec - b.startSec;
  });
  const merged: TimeRange[] = [
    { startSec: ranges[0].startSec, endSec: ranges[0].endSec },
  ];
  for (let i = 1; i < ranges.length; i++) {
    const previous = merged[merged.length - 1];
    if (ranges[i].startSec <= previous.endSec + 0.001) {
      if (ranges[i].endSec > previous.endSec) previous.endSec = ranges[i].endSec;
    } else {
      merged.push({ startSec: ranges[i].startSec, endSec: ranges[i].endSec });
    }
  }
  return merged;
};

const getSelectedRanges = (
  sequence: Sequence,
  toRelativeSec: (sec: number) => number
): TimeRange[] => {
  const ranges: TimeRange[] = [];
  try {
    //@ts-ignore - getSelection() is not in every version of the typings
    const selection = sequence.getSelection() as TrackItem[];
    if (!selection) return [];
    for (let i = 0; i < selection.length; i++) {
      const item = selection[i];
      try {
        const startSec = toRelativeSec(item.start.seconds);
        const endSec = toRelativeSec(item.end.seconds);
        if (endSec > startSec) ranges.push({ startSec: startSec, endSec: endSec });
      } catch (e) {}
    }
  } catch (e) {}
  return mergeRanges(ranges);
};

/**
 * Phase 2 - real sequence introspection. Always returns a wrapper so the panel
 * can show an honest empty state instead of guessing at a failed call.
 */
export const getSequenceInfo = (): SequenceResult => {
  const project = app.project;
  if (!project) {
    return { ok: false, message: "No project is open in Premiere.", sequence: null };
  }
  const sequence = project.activeSequence;
  if (!sequence) {
    return {
      ok: false,
      message: "No active sequence - open one in the Timeline panel.",
      sequence: null,
    };
  }

  const timeBase = getTimeBase(sequence);
  const durationSec = timeBase.durationSec;
  const zeroPointSec = timeBase.zeroPointSec;

  let frameRate = 0;
  try {
    const settings = sequence.getSettings();
    const seconds = settings.videoFrameRate.seconds;
    if (seconds > 0) frameRate = 1 / seconds;
  } catch (e) {}

  /**
   * getInPointAsTime().seconds often includes the zero-point offset, so
   * normalise any in/out value that looks absolute. Clip times go through
   * the per-sequence time base instead.
   */
  const toRelativeSec = (sec: number) => {
    if (isNaN(sec)) return sec;
    if (zeroPointSec > 1 && sec >= zeroPointSec - 0.5) {
      return sec - zeroPointSec;
    }
    return sec;
  };

  /**
   * getInPoint()/getOutPoint() return ticks as a string on many builds; the
   * Time-based API returns seconds. Accept either so a ticks value is never
   * mistaken for a multi-million-second out point.
   */
  const toSeconds = (value: any): number => {
    if (value === null || typeof value === "undefined") return NaN;
    try {
      if (typeof value.seconds === "number") return value.seconds;
    } catch (e) {}
    const parsed = parseFloat(String(value));
    if (isNaN(parsed)) return NaN;
    // ~254e9 ticks/sec — anything this large is ticks, not seconds.
    if (Math.abs(parsed) > 1e7) return parsed / TICKS_PER_SECOND;
    return parsed;
  };

  // In/out points: prefer the Time-based API, fall back to the string/ticks one.
  let inPointSec: number | null = null;
  let outPointSec: number | null = null;
  let outWasSentinel = false;
  try {
    inPointSec = toRelativeSec(toSeconds(sequence.getInPointAsTime()));
    outPointSec = toRelativeSec(toSeconds(sequence.getOutPointAsTime()));
  } catch (e) {
    try {
      inPointSec = toRelativeSec(toSeconds(sequence.getInPoint()));
      outPointSec = toRelativeSec(toSeconds(sequence.getOutPoint()));
    } catch (e2) {}
  }

  // When Out is unset (or marked at "end"), Premiere often returns a sentinel
  // far past sequence.end while still drawing In→end on the ruler. Clamping
  // that to duration keeps a real In mark usable instead of wiping both sides.
  if (
    outPointSec !== null &&
    !isNaN(outPointSec) &&
    outPointSec > durationSec + 1
  ) {
    outWasSentinel = true;
    outPointSec = durationSec;
  }
  if (outPointSec !== null && !isNaN(outPointSec) && outPointSec > durationSec) {
    outPointSec = durationSec;
  }
  if (inPointSec !== null && !isNaN(inPointSec) && inPointSec < 0) {
    inPointSec = 0;
  }

  // Default "nothing marked" looks like In at 0 and Out at/past the end.
  // Reject that so "In/Out points" scope stays empty until the editor sets a
  // real range; an explicit full-span mark is what "Entire timeline" is for.
  const isDefaultUnset =
    inPointSec !== null &&
    outPointSec !== null &&
    !isNaN(inPointSec) &&
    !isNaN(outPointSec) &&
    inPointSec <= 0.001 &&
    (outWasSentinel || outPointSec >= durationSec - 0.001);

  const hasUsableRange =
    inPointSec !== null &&
    outPointSec !== null &&
    !isNaN(inPointSec) &&
    !isNaN(outPointSec) &&
    outPointSec - inPointSec > 0.001 &&
    inPointSec >= -0.001 &&
    outPointSec <= durationSec + 1 &&
    !isDefaultUnset;
  if (!hasUsableRange) {
    inPointSec = null;
    outPointSec = null;
  }

  const info: SequenceInfo = {
    name: sequence.name,
    durationSec: durationSec,
    zeroPointSec: zeroPointSec,
    frameRate: frameRate,
    audioTracks: getAudioTracks(sequence),
    videoTrackCount: sequence.videoTracks.numTracks,
    inPointSec: inPointSec,
    outPointSec: outPointSec,
    selectedRanges: getSelectedRanges(sequence, (sec: number) =>
      clipTimeToRelative(timeBase, sec)
    ),
  };

  if (info.audioTracks.length === 0) {
    return {
      ok: false,
      message: "This sequence has no audio tracks to analyze.",
      sequence: info,
    };
  }

  return { ok: true, message: "", sequence: info };
};

// ---------------------------------------------------------------------------
// Phase 3 - clip metadata for the audio analysis pipeline (section 4.2 step 1)
// ---------------------------------------------------------------------------

const AUDIO_EXTENSIONS =
  ",wav,wave,mp3,aif,aiff,aifc,aac,m4a,flac,ogg,oga,opus,";

const getSourceKind = (mediaPath: string): ClipSourceKind => {
  if (!mediaPath) return "unknown";
  const dot = mediaPath.lastIndexOf(".");
  if (dot < 0) return "unknown";
  const extension = mediaPath.substring(dot + 1).toLowerCase();
  if (AUDIO_EXTENSIONS.indexOf("," + extension + ",") > -1) return "audio";
  return "video";
};

const overlapsAnyRange = (
  startSec: number,
  endSec: number,
  ranges: TimeRange[]
) => {
  if (!ranges || ranges.length === 0) return false;
  for (let i = 0; i < ranges.length; i++) {
    if (endSec > ranges[i].startSec + 0.001 && startSec < ranges[i].endSec - 0.001) {
      return true;
    }
  }
  return false;
};

/**
 * Collects the source media behind every clip on the guidance tracks that
 * overlaps the chosen scope. Scope ranges are computed panel-side and passed in
 * so the scope rules live in exactly one place.
 */
export const getGuidanceClips = (
  trackIndices: number[],
  ranges: TimeRange[]
): ClipScanResult => {
  const project = app.project;
  if (!project || !project.activeSequence) {
    return { ok: false, message: "No active sequence.", clips: [] };
  }
  if (!trackIndices || trackIndices.length === 0) {
    return { ok: false, message: "No guidance tracks selected.", clips: [] };
  }
  if (!ranges || ranges.length === 0) {
    return { ok: false, message: "The chosen scope is empty.", clips: [] };
  }

  const sequence = project.activeSequence;
  const timeBase = getTimeBase(sequence);
  const toRelativeSec = (sec: number) => clipTimeToRelative(timeBase, sec);

  const clips: ClipAudioSource[] = [];

  for (let t = 0; t < trackIndices.length; t++) {
    const trackIndex = trackIndices[t];
    dispatchTS("progress", {
      pct: Math.round((t / trackIndices.length) * 20),
      message: "Scanning A" + (trackIndex + 1) + " for source media",
    });

    let track: Track;
    try {
      track = sequence.audioTracks[trackIndex];
      if (!track) continue;
    } catch (e) {
      continue;
    }

    let clipCount = 0;
    try {
      clipCount = track.clips.numItems;
    } catch (e) {
      continue;
    }

    for (let c = 0; c < clipCount; c++) {
      try {
        const clip = track.clips[c];
        const timelineStartSec = toRelativeSec(clip.start.seconds);
        const timelineEndSec = toRelativeSec(clip.end.seconds);
        if (!overlapsAnyRange(timelineStartSec, timelineEndSec, ranges)) continue;

        let mediaPath = "";
        let unsupportedReason = "";
        try {
          const item = clip.projectItem;
          if (item) {
            mediaPath = String(item.getMediaPath());
            // Nested and multicam sources have no media file of their own, so
            // getMediaPath() comes back empty. Say why instead of "offline".
            if (!mediaPath) {
              try {
                // The docs spell it isMulticamClip, the typings isMultiCamClip;
                // ExtendScript is case-sensitive, so try both.
                const anyItem = item as any;
                const isMulticam =
                  typeof anyItem.isMulticamClip === "function"
                    ? anyItem.isMulticamClip()
                    : typeof anyItem.isMultiCamClip === "function"
                      ? anyItem.isMultiCamClip()
                      : false;
                if (isMulticam) {
                  unsupportedReason =
                    "multicam source sequence - flatten it (right-click > Multi-Camera > Flatten) or use the camera audio tracks directly";
                } else if (item.isSequence()) {
                  unsupportedReason =
                    "nested sequence - UltraCut reads source media only; use Render and Replace, or put the source audio on a guidance track";
                }
              } catch (e) {}
            }
          }
        } catch (e) {}

        // getSpeed() is documented as a positive multiplier with reversal
        // reported separately by isSpeedReversed(); a negative speed is
        // treated as reversed too in case a build folds the two together.
        let speed = 1;
        let reversed = false;
        try {
          speed = clip.getSpeed();
          if (!isNaN(speed) && speed < 0) {
            reversed = true;
            speed = -speed;
          }
          if (!speed || isNaN(speed) || speed <= 0) speed = 1;
        } catch (e) {}
        try {
          //@ts-ignore - returns 0/1 or a boolean depending on the version
          if (clip.isSpeedReversed()) reversed = true;
        } catch (e) {}

        let disabled = false;
        try {
          disabled = clip.disabled === true;
        } catch (e) {}

        clips.push({
          trackIndex: trackIndex,
          name: String(clip.name),
          mediaPath: mediaPath,
          timelineStartSec: timelineStartSec,
          timelineEndSec: timelineEndSec,
          sourceInSec: clip.inPoint.seconds,
          sourceOutSec: clip.outPoint.seconds,
          speed: speed,
          reversed: reversed,
          sourceKind: getSourceKind(mediaPath),
          disabled: disabled,
          unsupportedReason: unsupportedReason,
        });
      } catch (e) {}
    }
  }

  dispatchTS("progress", {
    pct: 20,
    message: "Found " + clips.length + " clip(s) to read",
  });

  if (clips.length === 0) {
    return {
      ok: false,
      message: "No clips found on the guidance tracks inside the chosen scope.",
      clips: [],
    };
  }

  return { ok: true, message: "", clips: clips };
};

// ---------------------------------------------------------------------------
// Phase 5a - "Keep silences": sequence markers only, nothing destructive
// ---------------------------------------------------------------------------

/** Written into each marker's comments so we can find our own markers later. */
const MARKER_TAG = "UltraCut";

const collectMarkers = (sequence: Sequence) => {
  const markers: Marker[] = [];
  try {
    let marker = sequence.markers.getFirstMarker();
    // getNextMarker returns a falsy value once past the last marker.
    while (marker) {
      markers.push(marker);
      marker = sequence.markers.getNextMarker(marker);
    }
  } catch (e) {}
  return markers;
};

const isOurMarker = (marker: Marker) => {
  try {
    return String(marker.comments).indexOf(MARKER_TAG) === 0;
  } catch (e) {
    return false;
  }
};

const removeTaggedMarkers = (sequence: Sequence) => {
  const markers = collectMarkers(sequence);
  let cleared = 0;
  for (let i = 0; i < markers.length; i++) {
    if (!isOurMarker(markers[i])) continue;
    try {
      sequence.markers.deleteMarker(markers[i]);
      cleared++;
    } catch (e) {}
  }
  return cleared;
};

/**
 * Marker.end is a Time, but which assignment form actually sticks varies by
 * version. Try each and verify by reading the value back.
 */
const setMarkerEnd = (marker: Marker, endSec: number) => {
  try {
    //@ts-ignore - some versions accept a plain number here
    marker.end = endSec;
    if (Math.abs(marker.end.seconds - endSec) < 0.01) return "marker.end = number";
  } catch (e) {}
  try {
    marker.end.seconds = endSec;
    if (Math.abs(marker.end.seconds - endSec) < 0.01) return "marker.end.seconds";
  } catch (e) {}
  return "unsupported";
};

/**
 * Duplicates the active sequence so a destructive run can be thrown away by
 * deleting one sequence instead of a long Ctrl+Z chain. The original stays the
 * active sequence; the copy is renamed so it is easy to find in the bin.
 */
export const backupActiveSequence = (): SequenceBackupResult => {
  const project = app.project;
  if (!project || !project.activeSequence) {
    return { ok: false, message: "No active sequence.", name: "" };
  }
  const original = project.activeSequence;
  const originalId = original.sequenceID;
  const sequences = project.sequences as any;

  const before: { [id: string]: boolean } = {};
  for (let i = 0; i < sequences.numSequences; i++) {
    before[sequences[i].sequenceID] = true;
  }

  let returned: any;
  try {
    returned = (original as any).clone();
  } catch (e) {
    return {
      ok: false,
      message: "Premiere refused to duplicate the sequence: " + e,
      name: "",
    };
  }
  if (returned === false) {
    return { ok: false, message: "Premiere refused to duplicate the sequence.", name: "" };
  }

  // Docs say clone() returns a boolean, typings say a Sequence: find the new
  // sequence by ID either way.
  let copy: any = null;
  for (let i = 0; i < sequences.numSequences; i++) {
    if (!before[sequences[i].sequenceID]) {
      copy = sequences[i];
      break;
    }
  }
  if (!copy) {
    return { ok: false, message: "Premiere did not create a copy of the sequence.", name: "" };
  }

  try {
    copy.name = original.name + " (before UltraCut)";
  } catch (e) {}

  if (!project.activeSequence || project.activeSequence.sequenceID !== originalId) {
    try {
      project.openSequence(originalId);
    } catch (e) {}
  }
  const onOriginal =
    project.activeSequence !== null &&
    project.activeSequence.sequenceID === originalId;

  return {
    ok: onOriginal,
    message: onOriginal
      ? "Backup created: " + copy.name
      : "A backup was created, but Premiere switched to it. Open the original sequence and run again.",
    name: String(copy.name),
  };
};

export const clearSilenceMarkers = (): MarkerResult => {
  const project = app.project;
  if (!project || !project.activeSequence) {
    return {
      ok: false,
      message: "No active sequence.",
      created: 0,
      cleared: 0,
      endStrategy: "",
      zeroPointSec: 0,
      samples: [],
    };
  }
  const cleared = removeTaggedMarkers(project.activeSequence);
  return {
    ok: true,
    message: "Removed " + cleared + " UltraCut marker(s).",
    created: 0,
    cleared: cleared,
    endStrategy: "",
    zeroPointSec: 0,
    samples: [],
  };
};

/**
 * Drops one span marker per computed cut range so the editor can eyeball the
 * detection against the real timeline before anything destructive is built.
 * Reads each marker's position back so the panel can prove the times landed
 * where they were asked to.
 */
export const addSilenceMarkers = (
  ranges: TimeRange[],
  colorIndex: number
): MarkerResult => {
  const project = app.project;
  if (!project || !project.activeSequence) {
    return {
      ok: false,
      message: "No active sequence.",
      created: 0,
      cleared: 0,
      endStrategy: "",
      zeroPointSec: 0,
      samples: [],
    };
  }

  const sequence = project.activeSequence;
  let zeroPointSec = 0;
  try {
    zeroPointSec = ticksToSeconds(sequence.zeroPoint);
  } catch (e) {}

  if (!ranges || ranges.length === 0) {
    return {
      ok: false,
      message: "No ranges to mark.",
      created: 0,
      cleared: 0,
      endStrategy: "",
      zeroPointSec: zeroPointSec,
      samples: [],
    };
  }

  const cleared = removeTaggedMarkers(sequence);

  let created = 0;
  let endStrategy = "";
  const samples: MarkerSample[] = [];

  for (let i = 0; i < ranges.length; i++) {
    const range = ranges[i];
    try {
      const markerStartSec = range.startSec + zeroPointSec;
      const markerEndSec = range.endSec + zeroPointSec;
      //@ts-ignore - typings list four arguments; Premiere takes the start time alone
      const marker = sequence.markers.createMarker(markerStartSec);
      if (!marker) continue;

      const lengthSec = range.endSec - range.startSec;
      try {
        marker.name = "Silence";
      } catch (e) {}
      try {
        marker.comments =
          MARKER_TAG +
          " silence #" +
          (i + 1) +
          " (" +
          Math.round(lengthSec * 1000) +
          " ms)";
      } catch (e) {}
      try {
        marker.setColorByIndex(colorIndex);
      } catch (e) {}

      const strategy = setMarkerEnd(marker, markerEndSec);
      if (!endStrategy || endStrategy === "unsupported") endStrategy = strategy;

      created++;

      if (samples.length < 3) {
        let actualStartSec = -1;
        let actualEndSec = -1;
        try {
          actualStartSec = marker.start.seconds;
        } catch (e) {}
        try {
          actualEndSec = marker.end.seconds;
        } catch (e) {}
        samples.push({
          requestedStartSec: markerStartSec,
          actualStartSec: actualStartSec,
          requestedEndSec: markerEndSec,
          actualEndSec: actualEndSec,
        });
      }

      if (i % 10 === 0) {
        dispatchTS("progress", {
          pct: Math.round((i / ranges.length) * 100),
          message: "Adding marker " + (i + 1) + " of " + ranges.length,
        });
      }
    } catch (e) {
      // Keep going - one bad range should not abort the whole pass.
    }
  }

  return {
    ok: created > 0,
    message:
      created > 0
        ? "Added " + created + " marker(s), removed " + cleared + " old one(s)."
        : "No markers could be created.",
    created: created,
    cleared: cleared,
    endStrategy: endStrategy,
    zeroPointSec: zeroPointSec,
    samples: samples,
  };
};

// ---------------------------------------------------------------------------
// Phase 5b / 5c - timeline surgery through the QE DOM (section 4.3)
//
// 5b "mute": razor the audio tracks at every cut boundary, then disable the
//    resulting silence segments. Video untouched, duration untouched.
// 5c "lift": razor every track, then remove the silence segments WITHOUT
//    rippling, leaving an exact-size gap. Duration untouched.
//
// The gap-closing sweep (5d) is deliberately not here yet.
// ---------------------------------------------------------------------------

/** Half a frame at 100fps - small enough to never swallow a real edit. */
const EPSILON_SEC = 0.005;

/**
 * How far a cut may sit from where it was requested and still count as "the
 * same edit". Premiere snaps every razor to a whole frame, so an exact match
 * is the wrong test: at 60fps a request can legitimately land up to half a
 * frame (8ms) away, and more when the sequence will not report its frame rate.
 * 30ms is about two frames at 60fps - loose enough to accept any correct cut,
 * far too tight to accept a misread argument, which lands seconds away.
 */
const MATCH_TOLERANCE_SEC = 0.03;

/**
 * Frame-derived tolerance for "is this the same frame". Used where a whole
 * frame of slop would be a real error, such as verifying a clip landed on its
 * computed position during the gap-closing sweep.
 */
const frameTolerance = (frameSec: number) =>
  frameSec > 0 ? frameSec * 0.5 : EPSILON_SEC;

/**
 * How far inside a clip a boundary must sit before razoring will actually
 * split it. Both the boundary and the clip edges are on the frame grid, so
 * anything more than half a frame from an edge is at least a full frame in.
 */
const interiorMargin = (frameSec: number) =>
  frameSec > 0 ? frameSec * 0.5 : MATCH_TOLERANCE_SEC;

type TrackKind = "audio" | "video";

interface TargetTrack {
  label: string;
  kind: TrackKind;
  index: number;
  clipsBefore: number;
  /** Clip extents captured before any razoring, used to predict the splits. */
  clipRanges: TimeRange[];
}

const pushStep = (steps: QeProbeStep[], label: string, ok: boolean, detail: string) => {
  steps.push({ label: label, ok: ok, detail: detail });
};

const getQe = (): any => {
  app.enableQE();
  //@ts-ignore - the qe global only exists once enableQE has run
  return typeof qe !== "undefined" ? qe : null;
};

const getDomTrack = (sequence: Sequence, kind: TrackKind, index: number) =>
  kind === "audio" ? sequence.audioTracks[index] : sequence.videoTracks[index];

const getQeTrack = (qeSequence: any, kind: TrackKind, index: number) =>
  kind === "audio"
    ? qeSequence.getAudioTrackAt(index)
    : qeSequence.getVideoTrackAt(index);

const countClips = (sequence: Sequence, kind: TrackKind, index: number) => {
  try {
    return getDomTrack(sequence, kind, index).clips.numItems;
  } catch (e) {
    return -1;
  }
};

const isInsideAnyRange = (sec: number, ranges: TimeRange[]) => {
  for (let i = 0; i < ranges.length; i++) {
    if (sec > ranges[i].startSec && sec < ranges[i].endSec) return true;
  }
  return false;
};

/** True when the time falls strictly inside a clip, so razoring will split it. */
const splitsAClip = (sec: number, clipRanges: TimeRange[], marginSec: number) => {
  for (let i = 0; i < clipRanges.length; i++) {
    if (
      sec > clipRanges[i].startSec + marginSec &&
      sec < clipRanges[i].endSec - marginSec
    ) {
      return true;
    }
  }
  return false;
};

/**
 * QE returns its own time objects whose shape varies. Try the known accessors
 * before giving up - guessing wrong here would delete the wrong clip.
 */
const qeTimeToSeconds = (value: any): number => {
  if (value === null || typeof value === "undefined") return -1;
  if (typeof value === "number") return value;
  try {
    if (typeof value.secs === "number") return value.secs;
  } catch (e) {}
  try {
    const parsed = parseFloat(String(value.secs));
    if (!isNaN(parsed)) return parsed;
  } catch (e) {}
  try {
    if (typeof value.seconds === "number") return value.seconds;
  } catch (e) {}
  try {
    const ticks = parseFloat(String(value.ticks));
    if (!isNaN(ticks)) return ticks / TICKS_PER_SECOND;
  } catch (e) {}
  try {
    const direct = parseFloat(String(value));
    if (!isNaN(direct)) return direct;
  } catch (e) {}
  return -1;
};

/**
 * QE item times may not share the DOM's origin. Line the track's first real
 * QE item up with its first DOM clip (the same clip) to learn what to add to a
 * QE time to reach absolute sequence time. offsetSec is -1 when neither
 * reading matches, so the caller can fall back and say so.
 */
const detectQeOffset = (
  qeTrack: any,
  itemCount: number,
  sequence: Sequence,
  target: TargetTrack,
  base: TimeBase
): { offsetSec: number; detail: string } => {
  let domFirst = -1;
  try {
    const clips = getDomTrack(sequence, target.kind, target.index).clips;
    if (clips.numItems > 0) domFirst = clipTimeToAbsolute(base, clips[0].start.seconds);
  } catch (e) {}

  let qeFirst = -1;
  for (let i = 0; i < itemCount && qeFirst < 0; i++) {
    try {
      const item = qeTrack.getItemAt(i);
      if (!item || String(item.type).toLowerCase() === "empty") continue;
      qeFirst = qeTimeToSeconds(item.start);
    } catch (e) {}
  }

  if (domFirst < 0 || qeFirst < 0) {
    return { offsetSec: -1, detail: "unknown (first item unreadable), per-value guess" };
  }
  if (Math.abs(qeFirst - domFirst) < MATCH_TOLERANCE_SEC) {
    return { offsetSec: 0, detail: "absolute" };
  }
  if (Math.abs(qeFirst + base.zeroPointSec - domFirst) < MATCH_TOLERANCE_SEC) {
    return { offsetSec: base.zeroPointSec, detail: "0-based, +" + base.zeroPointSec + "s" };
  }
  return {
    offsetSec: -1,
    detail:
      "unknown (QE " + qeFirst + "s vs DOM " + domFirst + "s), per-value guess",
  };
};

// razor() type-checks its argument and hard-rejects anything that is not a
// string (number / Time / QETime all throw "Illegal Parameter type"). Of the
// string forms, only the CTI's own .timecode - a string QE formats itself -
// is known to cut. Try that first; the rest stay as empirical fallbacks.
const RAZOR_FORMATS = [
  "qeTime",
  "ticks",
  "timecode",
  "seconds",
  "number",
  "timeObject",
];

const secondsToTicks = (sec: number) => String(Math.round(sec * TICKS_PER_SECOND));

const secondsToTime = (sec: number) => {
  const time = new Time();
  time.seconds = sec;
  return time;
};

const razorArgument = (sequence: Sequence, sec: number, format: string): any => {
  if (format === "ticks") return secondsToTicks(sec);
  if (format === "seconds") return String(sec);
  if (format === "number") return sec;
  if (format === "timeObject") return secondsToTime(sec);
  const settings = sequence.getSettings();
  return secondsToTime(sec).getFormatted(
    settings.videoFrameRate,
    settings.videoDisplayFormat
  );
};

/**
 * Builds the value razor() is given for one time. Most formats are a plain
 * conversion. "qeTime" parks the playhead on the target frame and returns the
 * timecode string QE formats itself - razor() type-checks its argument and
 * rejects anything that is not a string, including QE's own CTI object.
 *
 * The result does not depend on the track, so the razor pass prepares it once
 * per boundary and reuses it on every track: one playhead move per boundary
 * instead of one per boundary per track.
 * Throws on failure so callers can record which half went wrong.
 */
const prepareRazorArgument = (
  qeSequence: any,
  sequence: Sequence,
  sec: number,
  format: string
): any => {
  if (format !== "qeTime") return razorArgument(sequence, sec, format);

  try {
    sequence.setPlayerPosition(secondsToTicks(sec));
  } catch (e) {
    throw new Error("setPlayerPosition rejected the time: " + String(e));
  }

  // Verify the move through the standard DOM only - same object family as the
  // write, so there is no cross-DOM staleness question here.
  let landed = -1;
  try {
    landed = sequence.getPlayerPosition().seconds;
  } catch (e) {}

  if (landed < 0 || Math.abs(landed - sec) > MATCH_TOLERANCE_SEC) {
    throw new Error(
      "playhead sits at " + landed + "s, not the requested " + sec + "s"
    );
  }

  // QE's CTI is only needed now to supply the string razor() wants.
  let cti = qeSequence.CTI;

  if (!cti || typeof cti.timecode !== "string") {
    try {
      const root = getQe();
      const fresh = root ? root.project.getActiveSequence() : null;
      if (fresh) cti = fresh.CTI;
    } catch (e) {}
  }

  if (!cti || typeof cti.timecode !== "string") {
    throw new Error("CTI had no timecode after moving the playhead");
  }

  return cti.timecode;
};

/** Cuts one track at one time (used by calibration, which tests one track). */
const razorTrack = (
  qeSequence: any,
  qeTrack: any,
  sequence: Sequence,
  sec: number,
  format: string
) => {
  qeTrack.razor(prepareRazorArgument(qeSequence, sequence, sec, format));
};

/** True when a clip edge sits at this time, i.e. a razor really landed here. */
const hasEditAt = (
  sequence: Sequence,
  kind: TrackKind,
  index: number,
  sec: number,
  base: TimeBase
) => {
  try {
    const track = getDomTrack(sequence, kind, index);
    const count = track.clips.numItems;
    for (let i = 0; i < count; i++) {
      const clip = track.clips[i];
      const start = clipTimeToAbsolute(base, clip.start.seconds);
      const end = clipTimeToAbsolute(base, clip.end.seconds);
      if (Math.abs(start - sec) < MATCH_TOLERANCE_SEC) return true;
      if (Math.abs(end - sec) < MATCH_TOLERANCE_SEC) return true;
    }
  } catch (e) {}
  return false;
};

interface RazorCalibration {
  format: string;
  /** Track that absorbed any cuts a rejected format left behind. */
  strayLabel: string;
  strayCuts: number;
  /** Track label where calibration succeeded. */
  calibratedLabel: string;
  /** Exact time where calibration made a cut. */
  calibratedTime: number;
}

/**
 * Finds the razor argument format this Premiere build accepts by cutting one
 * real boundary and checking that a clip edge appeared within a frame or two
 * of the requested time. The position check matters because a format that is
 * silently reinterpreted (seconds read as ticks, say) still raises the clip
 * count while cutting somewhere completely different.
 *
 * A format that cuts in the wrong place leaves a stray edit point behind.
 * That is harmless - an extra edit deletes nothing - so calibration keeps
 * going through the remaining formats and reports the strays so the clip-count
 * verification can account for them.
 */
const calibrateRazor = (
  qeSequence: any,
  targets: TargetTrack[],
  boundaries: number[],
  marginSec: number,
  steps: QeProbeStep[],
  base: TimeBase
): RazorCalibration => {
  const calibration: RazorCalibration = {
    format: "",
    strayLabel: "",
    strayCuts: 0,
    calibratedLabel: "",
    calibratedTime: -1,
  };

  let target: TargetTrack | null = null;
  let time = -1;
  for (let t = 0; t < targets.length && time < 0; t++) {
    for (let b = 0; b < boundaries.length; b++) {
      if (splitsAClip(boundaries[b], targets[t].clipRanges, marginSec)) {
        target = targets[t];
        time = boundaries[b];
        break;
      }
    }
  }

  if (!target || time < 0) {
    pushStep(
      steps,
      "razor calibration",
      false,
      "No boundary falls inside a clip on any target track - nothing to cut."
    );
    return calibration;
  }

  calibration.strayLabel = target.label;

  for (let f = 0; f < RAZOR_FORMATS.length; f++) {
    const format = RAZOR_FORMATS[f];
    const sequence = app.project.activeSequence;
    const before = countClips(sequence, target.kind, target.index);
    let threw = "";
    try {
      const qeTrack = getQeTrack(qeSequence, target.kind, target.index);
      razorTrack(qeSequence, qeTrack, sequence, time, format);
    } catch (e) {
      threw = String(e);
    }
    const fresh = app.project.activeSequence;
    const after = countClips(fresh, target.kind, target.index);
    const landed = hasEditAt(fresh, target.kind, target.index, time, base);

    if (!threw && after > before && landed) {
      calibration.format = format;
      calibration.calibratedLabel = target.label;
      calibration.calibratedTime = time;
      pushStep(
        steps,
        "razor calibration",
        true,
        "format '" +
          format +
          "' accepted on " +
          target.label +
          " at " +
          time +
          "s (" +
          before +
          " -> " +
          after +
          " clips, edit found within " +
          MATCH_TOLERANCE_SEC +
          "s of the requested time)"
      );
      return calibration;
    }

    if (!threw && after > before) {
      calibration.strayCuts = calibration.strayCuts + (after - before);
      pushStep(
        steps,
        "razor calibration",
        false,
        "format '" +
          format +
          "' cut " +
          target.label +
          " but not near " +
          time +
          "s (" +
          before +
          " -> " +
          after +
          " clips). The stray edit point is harmless; trying the next form."
      );
      continue;
    }

    pushStep(
      steps,
      "razor calibration",
      false,
      "format '" +
        format +
        "' did nothing on " +
        target.label +
        " at " +
        time +
        "s (" +
        before +
        " -> " +
        after +
        " clips" +
        (threw ? ", threw: " + threw : "") +
        ")"
    );
  }

  return calibration;
};

/**
 * Premiere's ExtendScript API has no documented undo grouping, so look for the
 * known candidates and report which one (if any) this build offers.
 */
const beginUndoGroup = (sequence: Sequence, name: string, steps: QeProbeStep[]) => {
  const candidates: { label: string; call: () => void }[] = [
    {
      label: "sequence.extendScriptUndoGroup",
      call: () => (sequence as any).extendScriptUndoGroup(name),
    },
    {
      label: "project.extendScriptUndoGroup",
      call: () => (app.project as any).extendScriptUndoGroup(name),
    },
    {
      label: "app.beginUndoGroup",
      call: () => (app as any).beginUndoGroup(name),
    },
  ];

  for (let i = 0; i < candidates.length; i++) {
    try {
      const owner =
        i === 0 ? (sequence as any) : i === 1 ? (app.project as any) : (app as any);
      const member = candidates[i].label.split(".")[1];
      if (typeof owner[member] !== "function") continue;
      candidates[i].call();
      pushStep(steps, "undo group", true, "opened via " + candidates[i].label);
      return candidates[i].label;
    } catch (e) {
      pushStep(
        steps,
        "undo group",
        false,
        candidates[i].label + " threw: " + String(e)
      );
    }
  }

  pushStep(
    steps,
    "undo group",
    false,
    "No undo-group API on this build - Ctrl+Z may need several presses."
  );
  return "none";
};

const endUndoGroup = (undoMethod: string) => {
  if (undoMethod === "app.beginUndoGroup") {
    try {
      (app as any).endUndoGroup();
    } catch (e) {}
  }
};

const collectTargets = (
  sequence: Sequence,
  qeSequence: any,
  includeVideo: boolean,
  steps: QeProbeStep[],
  base: TimeBase
) => {
  const targets: TargetTrack[] = [];

  const consider = (kind: TrackKind, index: number) => {
    const label = (kind === "audio" ? "A" : "V") + (index + 1);
    let domTrack: Track | null = null;
    try {
      domTrack = getDomTrack(sequence, kind, index);
    } catch (e) {}
    if (!domTrack) return;

    let clipsBefore = 0;
    try {
      clipsBefore = domTrack.clips.numItems;
    } catch (e) {}
    if (clipsBefore === 0) return;

    let locked = false;
    try {
      if (typeof (domTrack as any).isLocked === "function") {
        locked = (domTrack as any).isLocked();
      }
    } catch (e) {}
    if (locked) {
      pushStep(steps, "skip " + label, false, "track is locked - left untouched");
      return;
    }

    let qeTrack: any = null;
    try {
      qeTrack = getQeTrack(qeSequence, kind, index);
    } catch (e) {}
    if (!qeTrack) {
      pushStep(steps, "skip " + label, false, "QE track unavailable");
      return;
    }

    const clipRanges: TimeRange[] = [];
    for (let c = 0; c < clipsBefore; c++) {
      try {
        const clip = domTrack.clips[c];
        clipRanges.push({
          startSec: clipTimeToAbsolute(base, clip.start.seconds),
          endSec: clipTimeToAbsolute(base, clip.end.seconds),
        });
      } catch (e) {}
    }

    targets.push({
      label: label,
      kind: kind,
      index: index,
      clipsBefore: clipsBefore,
      clipRanges: clipRanges,
    });
  };

  for (let a = 0; a < sequence.audioTracks.numTracks; a++) consider("audio", a);
  if (includeVideo) {
    for (let v = 0; v < sequence.videoTracks.numTracks; v++) consider("video", v);
  }

  return targets;
};

/** Frame duration in seconds, or 0 when the sequence will not say. */
const getFrameDurationSec = (sequence: Sequence) => {
  try {
    const seconds = sequence.getSettings().videoFrameRate.seconds;
    if (seconds > 0) return seconds;
  } catch (e) {}
  return 0;
};

/**
 * Premiere can only cut on frame boundaries, so snap each range inward to the
 * frame grid: start later, end earlier. Rounding outward would eat up to half
 * a frame of speech, and a range shorter than a frame cannot be cut at all.
 */
const snapRangesToFrames = (ranges: TimeRange[], frameSec: number) => {
  if (frameSec <= 0) return ranges;
  const snapped: TimeRange[] = [];
  for (let i = 0; i < ranges.length; i++) {
    const start = Math.ceil(ranges[i].startSec / frameSec - 0.001) * frameSec;
    const end = Math.floor(ranges[i].endSec / frameSec + 0.001) * frameSec;
    if (end - start >= frameSec) snapped.push({ startSec: start, endSec: end });
  }
  return snapped;
};

/** Sorted cut boundaries, merged when they land on the same frame. */
const collectBoundaries = (ranges: TimeRange[], frameSec: number) => {
  const gap = frameSec > 0 ? frameSec * 0.5 : EPSILON_SEC;
  const times: number[] = [];
  for (let i = 0; i < ranges.length; i++) {
    times.push(ranges[i].startSec);
    times.push(ranges[i].endSec);
  }
  times.sort(function (a, b) {
    return a - b;
  });
  const unique: number[] = [];
  for (let j = 0; j < times.length; j++) {
    if (j === 0 || times[j] - unique[unique.length - 1] > gap) {
      unique.push(times[j]);
    }
  }
  return unique;
};

// ---- Phase 2 of the ripple delete: the gap-closing sweep -------------------

/**
 * Total removed time lying before this point on the timeline. Every track is
 * swept with this one function, so identical timeline positions always shift
 * by an identical amount - that is what keeps picture and sound locked
 * together (section 4.3, the multi-track desync trap). Note this deliberately
 * closes only the gaps UltraCut created: a plain "close every gap" sweep would
 * also drag pre-existing gaps shut and would shift tracks by different amounts
 * whenever their layouts differ.
 */
const removedBefore = (sec: number, ranges: TimeRange[]) => {
  let total = 0;
  for (let i = 0; i < ranges.length; i++) {
    const range = ranges[i];
    if (range.startSec >= sec) continue;
    const end = range.endSec < sec ? range.endSec : sec;
    total = total + (end - range.startSec);
  }
  return total;
};

// TrackItem.move(seconds) is documented as a bare number with no word on
// whether it is a delta or a destination, so the convention gets calibrated
// against a real clip and verified by reading the position back.
const MOVE_STRATEGIES = [
  "deltaSeconds",
  "absoluteSeconds",
  "deltaTime",
  "absoluteTime",
];

const applyMove = (
  clip: TrackItem,
  strategy: string,
  deltaSec: number,
  targetSec: number
) => {
  if (strategy === "deltaSeconds") return clip.move(deltaSec);
  if (strategy === "absoluteSeconds") return clip.move(targetSec);
  const time = new Time();
  time.seconds = strategy === "deltaTime" ? deltaSec : targetSec;
  //@ts-ignore - some builds take a Time here instead of a number
  return clip.move(time);
};

/** Clip start in absolute sequence time, or -1 when unreadable. */
const clipStart = (clip: TrackItem, base: TimeBase) => {
  try {
    return clipTimeToAbsolute(base, clip.start.seconds);
  } catch (e) {
    return -1;
  }
};

type MoveOutcome = "ok" | "unchanged" | "wrong";

/**
 * fromSec / targetSec are absolute. The "absolute" move strategies hand the
 * destination to Premiere in the clips' own origin, so a 0-based layout gets
 * the zero point taken back off first.
 */
const attemptMove = (
  clip: TrackItem,
  strategy: string,
  fromSec: number,
  targetSec: number,
  toleranceSec: number,
  base: TimeBase
): MoveOutcome => {
  try {
    applyMove(clip, strategy, targetSec - fromSec, clipTimeToRelativeOrigin(base, targetSec));
  } catch (e) {
    return "unchanged";
  }
  const landed = clipStart(clip, base);
  if (Math.abs(landed - targetSec) < toleranceSec) return "ok";
  if (Math.abs(landed - fromSec) < toleranceSec) return "unchanged";
  return "wrong";
};

/** Puts a clip back where it started after a strategy misfired. */
const restoreClip = (
  clip: TrackItem,
  originalSec: number,
  toleranceSec: number,
  base: TimeBase
) => {
  for (let i = 0; i < MOVE_STRATEGIES.length; i++) {
    const current = clipStart(clip, base);
    if (Math.abs(current - originalSec) < toleranceSec) return true;
    try {
      applyMove(
        clip,
        MOVE_STRATEGIES[i],
        originalSec - current,
        clipTimeToRelativeOrigin(base, originalSec)
      );
    } catch (e) {}
  }
  return Math.abs(clipStart(clip, base) - originalSec) < toleranceSec;
};

const failedOp = (mode: string, message: string, steps: QeProbeStep[]) => {
  const result: TimelineOpResult = {
    ok: false,
    message: message,
    mode: mode,
    razorFormat: "",
    undoMethod: "",
    boundaries: 0,
    razorErrors: 0,
    affectedClips: 0,
    durationBeforeSec: 0,
    durationAfterSec: 0,
    moveStrategy: "",
    movedClips: 0,
    maxPositionErrorSec: 0,
    tracks: [],
    steps: steps,
  };
  return result;
};

const runSilenceOperation = (
  mode: "mute" | "lift" | "remove",
  rawRanges: TimeRange[]
): TimelineOpResult => {
  const steps: QeProbeStep[] = [];

  if (!app.project || !app.project.activeSequence) {
    return failedOp(mode, "No active sequence.", steps);
  }
  if (!rawRanges || rawRanges.length === 0) {
    return failedOp(mode, "No ranges to process.", steps);
  }

  let sequence = app.project.activeSequence;

  // One origin decision for the whole run, made before anything is cut.
  // Deciding per value ("is this clip time below the zero point?") breaks on
  // long edits: on a 01:00:00:00 sequence every 0-based clip past the hour
  // mark would be read as absolute, so its silences would go uncut and the
  // gap-closing sweep would move it by the wrong amount.
  const timeBase = getTimeBase(sequence);
  const zeroPointSec = timeBase.zeroPointSec;
  pushStep(
    steps,
    "time base",
    true,
    "zero point " +
      zeroPointSec +
      "s, clip times " +
      (timeBase.clipsAbsolute ? "include" : "exclude") +
      " the zero point"
  );

  const normalizedRawRanges: TimeRange[] = [];
  for (let i = 0; i < rawRanges.length; i++) {
    normalizedRawRanges.push({
      startSec: rawRanges[i].startSec + zeroPointSec,
      endSec: rawRanges[i].endSec + zeroPointSec,
    });
  }

  const frameSec = getFrameDurationSec(sequence);
  const snapped = snapRangesToFrames(normalizedRawRanges, frameSec);
  const ranges = mergeRanges(snapped);
  pushStep(
    steps,
    "frame snapping",
    ranges.length > 0,
    "frame = " +
      (frameSec > 0 ? frameSec + "s" : "unknown, ranges left unsnapped") +
      ", " +
      rawRanges.length +
      " range(s) in, " +
      ranges.length +
      " after snapping inward to whole frames and merging. Tolerances: cut position +/-" +
      MATCH_TOLERANCE_SEC +
      "s, clip interior " +
      interiorMargin(frameSec) +
      "s, clip position " +
      frameTolerance(frameSec) +
      "s"
  );
  if (ranges.length === 0) {
    return failedOp(mode, "Every range is shorter than one frame.", steps);
  }
  const durationBeforeSec = timeBase.durationSec;

  // The "qeTime" razor strategy parks the playhead on every cut, so remember
  // where the editor left it.
  let playheadTicks = "";
  try {
    playheadTicks = String(sequence.getPlayerPosition().ticks);
  } catch (e) {}

  const undoMethod = beginUndoGroup(sequence, "UltraCut Silences", steps);

  let qeSequence: any = null;
  try {
    const qeRoot = getQe();
    qeSequence = qeRoot ? qeRoot.project.getActiveSequence() : null;
  } catch (e) {
    pushStep(steps, "enableQE", false, String(e));
  }
  if (!qeSequence) {
    endUndoGroup(undoMethod);
    return failedOp(mode, "QE DOM unavailable - cannot razor.", steps);
  }
  pushStep(steps, "QE sequence", true, "name: " + String(qeSequence.name));

  const targets = collectTargets(
    sequence,
    qeSequence,
    mode !== "mute",
    steps,
    timeBase
  );
  if (targets.length === 0) {
    endUndoGroup(undoMethod);
    return failedOp(mode, "No eligible tracks with clips.", steps);
  }

  const boundaries = collectBoundaries(ranges, frameSec);
  const marginSec = interiorMargin(frameSec);
  const moveTolerance = frameTolerance(frameSec);
  const calibration = calibrateRazor(
    qeSequence,
    targets,
    boundaries,
    marginSec,
    steps,
    timeBase
  );
  const razorFormat = calibration.format;
  if (!razorFormat) {
    endUndoGroup(undoMethod);
    const result = failedOp(
      mode,
      "QE razor() rejected every argument format - nothing was cut." +
        (calibration.strayCuts
          ? " " +
            calibration.strayCuts +
            " stray edit point(s) were left on " +
            calibration.strayLabel +
            "; press Ctrl+Z to drop them."
          : ""),
      steps
    );
    result.boundaries = boundaries.length;
    result.durationBeforeSec = durationBeforeSec;
    // Nothing was cut in this branch - leave duration unchanged rather than
    // reporting the failedOp() default of 0, which looks like a wipe.
    result.durationAfterSec = durationBeforeSec;
    return result;
  }

  // ---- razor pass -------------------------------------------------------
  // Boundary-major order: the razor argument (for "qeTime", a playhead move
  // plus a CTI read) is prepared once per boundary and then used on every
  // track the boundary splits. Track-major order moved the playhead
  // tracks x boundaries times, each move forcing a Program-monitor refresh.
  const summaries: TrackOpSummary[] = [];
  let razorErrors = 0;
  let preparedCount = 0;
  let razorCalls = 0;
  const expectedByTrack: number[] = [];
  const errorsByTrack: number[] = [];
  const firstErrorByTrack: string[] = [];
  for (let t = 0; t < targets.length; t++) {
    expectedByTrack.push(0);
    errorsByTrack.push(0);
    firstErrorByTrack.push("");
  }
  const progressEvery = Math.max(1, Math.round(boundaries.length / 40));

  for (let b = 0; b < boundaries.length; b++) {
    const time = boundaries[b];

    // Which tracks this boundary splits, decided from the pre-razor layout.
    const due: number[] = [];
    for (let t = 0; t < targets.length; t++) {
      if (!splitsAClip(time, targets[t].clipRanges, marginSec)) continue;
      expectedByTrack[t]++;
      // Calibration already made this exact cut.
      if (
        targets[t].label === calibration.calibratedLabel &&
        Math.abs(time - calibration.calibratedTime) < EPSILON_SEC
      ) {
        continue;
      }
      due.push(t);
    }

    if (due.length > 0) {
      let argument: any = null;
      let prepareError = "";
      try {
        sequence = app.project.activeSequence;
        argument = prepareRazorArgument(qeSequence, sequence, time, razorFormat);
        preparedCount++;
      } catch (e) {
        prepareError = String(e);
      }

      for (let d = 0; d < due.length; d++) {
        const t = due[d];
        const target = targets[t];
        if (prepareError) {
          errorsByTrack[t]++;
          razorErrors++;
          if (!firstErrorByTrack[t]) firstErrorByTrack[t] = prepareError;
          continue;
        }
        try {
          const qeTrack = getQeTrack(qeSequence, target.kind, target.index);
          qeTrack.razor(argument);
          razorCalls++;
        } catch (e) {
          errorsByTrack[t]++;
          razorErrors++;
          if (!firstErrorByTrack[t]) firstErrorByTrack[t] = String(e);
        }
      }
    }

    if (b % progressEvery === 0 || b === boundaries.length - 1) {
      dispatchTS("progress", {
        pct: Math.round(((b + 1) / boundaries.length) * 40),
        message: "Razoring boundary " + (b + 1) + " of " + boundaries.length,
      });
    }
  }

  pushStep(
    steps,
    "razor pass",
    razorErrors === 0,
    boundaries.length +
      " boundaries, argument prepared " +
      preparedCount +
      " time(s)" +
      (razorFormat === "qeTime" ? " (one playhead move each)" : "") +
      ", " +
      razorCalls +
      " razor call(s) across " +
      targets.length +
      " track(s)"
  );

  for (let t = 0; t < targets.length; t++) {
    const target = targets[t];
    const expected = expectedByTrack[t];
    const errors = errorsByTrack[t];
    const firstError = firstErrorByTrack[t];

    const clipsAfter = countClips(app.project.activeSequence, target.kind, target.index);
    summaries.push({
      label: target.label,
      expectedRazors: expected,
      razorErrors: errors,
      clipsBefore: target.clipsBefore,
      clipsAfter: clipsAfter,
      affected: 0,
      moved: 0,
      note: firstError ? "first razor error: " + firstError : "",
    });

    const strays = target.label === calibration.strayLabel ? calibration.strayCuts : 0;
    const added = clipsAfter - target.clipsBefore - strays;
    pushStep(
      steps,
      "razor " + target.label,
      errors === 0 && added >= expected,
      expected +
        " boundaries inside clips, " +
        errors +
        " errors, clips " +
        target.clipsBefore +
        " -> " +
        clipsAfter +
        " (expected +" +
        expected +
        ", got +" +
        added +
        (strays ? " after discounting " + strays + " calibration stray(s)" : "") +
        ")"
    );
  }

  // A track that split fewer times than predicted would leave speech inside a
  // "silence" segment, so nothing gets muted or removed anywhere. Extra splits
  // are fine: a spare edit point deletes nothing. The razor cuts themselves are
  // harmless and undoable.
  let mismatched = "";
  for (let m = 0; m < summaries.length; m++) {
    const summary = summaries[m];
    const strays =
      summary.label === calibration.strayLabel ? calibration.strayCuts : 0;
    const added = summary.clipsAfter - summary.clipsBefore - strays;
    if (added >= summary.expectedRazors) continue;
    mismatched =
      mismatched +
      (mismatched ? ", " : "") +
      summary.label +
      " (+" +
      added +
      " of +" +
      summary.expectedRazors +
      ")";
  }

  if (mismatched) {
    endUndoGroup(undoMethod);
    pushStep(
      steps,
      "safety abort",
      false,
      "Razoring did not match the prediction on " +
        mismatched +
        ". Nothing was muted or removed - press Ctrl+Z to drop the razor cuts."
    );
    const aborted = failedOp(
      mode,
      "Aborted before editing: the razor pass came up short on " +
        mismatched +
        ". No clips were changed; press Ctrl+Z to remove the cuts.",
      steps
    );
    aborted.razorFormat = razorFormat;
    aborted.undoMethod = undoMethod;
    aborted.boundaries = boundaries.length;
    aborted.razorErrors = razorErrors;
    aborted.durationBeforeSec = durationBeforeSec;
    aborted.tracks = summaries;
    try {
      aborted.durationAfterSec = getTimeBase(app.project.activeSequence).durationSec;
    } catch (e) {}
    return aborted;
  }

  // ---- apply the mode ---------------------------------------------------
  let affectedClips = 0;

  for (let s = 0; s < summaries.length; s++) {
    const target = targets[s];
    const summary = summaries[s];

    dispatchTS("progress", {
      pct: 40 + Math.round(((s + 1) / summaries.length) * 30),
      message: (mode === "mute" ? "Muting on " : "Removing on ") + target.label,
    });

    if (mode === "mute") {
      let domTrack: Track | null = null;
      let muted = 0;
      let errors = 0;
      let count = 0;
      try {
        domTrack = getDomTrack(app.project.activeSequence, target.kind, target.index);
        count = domTrack.clips.numItems;
      } catch (e) {
        pushStep(steps, "mute " + target.label, false, "track unreadable: " + String(e));
        continue;
      }
      for (let c = 0; c < count; c++) {
        try {
          const clip = domTrack.clips[c];
          const start = clipTimeToAbsolute(timeBase, clip.start.seconds);
          const end = clipTimeToAbsolute(timeBase, clip.end.seconds);
          const mid = (start + end) / 2;
          if (!isInsideAnyRange(mid, ranges)) continue;
          clip.disabled = true;
          muted++;
        } catch (e) {
          errors++;
        }
      }
      summary.affected = muted;
      affectedClips += muted;
      pushStep(
        steps,
        "mute " + target.label,
        errors === 0,
        muted + " clip(s) disabled" + (errors ? ", " + errors + " error(s)" : "")
      );
      continue;
    }

    // lift: remove without rippling, walking backwards so indices stay valid
    let qeTrack: any = null;
    try {
      qeTrack = getQeTrack(qeSequence, target.kind, target.index);
    } catch (e) {}
    if (!qeTrack) {
      summary.note = "QE track went stale before removal";
      pushStep(steps, "lift " + target.label, false, summary.note);
      continue;
    }

    let itemCount = 0;
    try {
      itemCount = qeTrack.numItems;
    } catch (e) {}

    const qeOffset = detectQeOffset(
      qeTrack,
      itemCount,
      app.project.activeSequence,
      target,
      timeBase
    );

    let removed = 0;
    let errors = 0;
    let unreadable = 0;
    let firstError = "";
    let sampleDetail = "";

    for (let i = itemCount - 1; i >= 0; i--) {
      let item: any = null;
      try {
        item = qeTrack.getItemAt(i);
      } catch (e) {
        errors++;
        continue;
      }
      if (!item) continue;

      let type = "";
      try {
        type = String(item.type);
      } catch (e) {}
      if (type.toLowerCase() === "empty") continue;

      let startSec = -1;
      let endSec = -1;
      try {
        startSec = qeTimeToSeconds(item.start);
        endSec = qeTimeToSeconds(item.end);
      } catch (e) {}

      if (startSec >= 0 && endSec >= 0) {
        if (qeOffset.offsetSec >= 0) {
          startSec += qeOffset.offsetSec;
          endSec += qeOffset.offsetSec;
        } else if (zeroPointSec > 1 && startSec < zeroPointSec - 0.5) {
          // Origin unknown: fall back to the old per-value guess.
          startSec += zeroPointSec;
          endSec += zeroPointSec;
        }
      }

      if (!sampleDetail) {
        sampleDetail =
          "QE origin: " +
          qeOffset.detail +
          ". item " +
          i +
          " type '" +
          type +
          "' -> " +
          startSec +
          "s to " +
          endSec +
          "s";
      }

      // Never guess: an unreadable time could remove the wrong clip.
      if (startSec < 0 || endSec <= startSec) {
        unreadable++;
        continue;
      }

      if (!isInsideAnyRange((startSec + endSec) / 2, ranges)) continue;

      try {
        item.remove(false, false);
        removed++;
      } catch (e) {
        errors++;
        if (!firstError) firstError = String(e);
      }
    }

    summary.affected = removed;
    affectedClips += removed;
    if (firstError) summary.note = "first remove error: " + firstError;
    if (unreadable > 0) {
      summary.note =
        summary.note +
        (summary.note ? " | " : "") +
        unreadable +
        " item(s) had unreadable QE times and were skipped";
    }
    pushStep(
      steps,
      "lift " + target.label,
      errors === 0 && unreadable === 0,
      removed +
        " of " +
        itemCount +
        " QE items removed, " +
        errors +
        " error(s), " +
        unreadable +
        " unreadable. " +
        sampleDetail
    );
  }

  // ---- phase 2: close the gaps (full Remove only) -----------------------
  let moveStrategy = "";
  let movedClips = 0;
  let maxPositionErrorSec = 0;
  let sweepAbort = "";

  if (mode === "remove" && affectedClips > 0) {
    for (let s = 0; s < targets.length && !sweepAbort; s++) {
      const target = targets[s];
      const summary = summaries[s];

      dispatchTS("progress", {
        pct: 70 + Math.round(((s + 1) / targets.length) * 30),
        message: "Closing gaps on " + target.label,
      });

      let domTrack: Track | null = null;
      let count = 0;
      try {
        domTrack = getDomTrack(app.project.activeSequence, target.kind, target.index);
        count = domTrack.clips.numItems;
      } catch (e) {
        pushStep(steps, "sweep " + target.label, false, "track unreadable: " + String(e));
        continue;
      }

      // Snapshot first: positions must not be re-read from a half-swept track.
      const originalStarts: number[] = [];
      const originalEnds: number[] = [];
      for (let c = 0; c < count; c++) {
        const clip = domTrack.clips[c];
        const start = clipStart(clip, timeBase);
        let end = -1;
        try {
          end = clipTimeToAbsolute(timeBase, clip.end.seconds);
        } catch (e) {}
        originalStarts.push(start);
        originalEnds.push(end);
      }

      // A silence segment that survived phase 1 would be overlapped by the
      // clips sliding in behind it, so refuse to sweep a track like that.
      for (let c = 0; c < count; c++) {
        if (originalStarts[c] < 0 || originalEnds[c] < 0) continue;
        const mid = (originalStarts[c] + originalEnds[c]) / 2;
        if (!isInsideAnyRange(mid, ranges)) continue;
        sweepAbort =
          target.label +
          " still has a silence segment at " +
          originalStarts[c] +
          "s that phase 1 could not remove - sweeping would overwrite it";
        break;
      }
      if (sweepAbort) break;

      let moved = 0;
      let skipped = 0;
      let errorNote = "";
      let trackError = 0;

      for (let c = 0; c < count && !sweepAbort; c++) {
        const original = originalStarts[c];
        if (original < 0) {
          skipped++;
          continue;
        }

        const targetSec = original - removedBefore(original, ranges);
        const clip = domTrack.clips[c];
        const current = clipStart(clip, timeBase);
        if (current < 0) {
          skipped++;
          continue;
        }

        const drift = Math.abs(current - targetSec);
        if (drift < moveTolerance) continue; // already where it belongs

        // Anything other than "untouched" or "already swept" means the clip
        // is somewhere unexpected - leave it alone rather than guess.
        if (Math.abs(current - original) > moveTolerance) {
          skipped++;
          if (!errorNote) {
            errorNote =
              "clip " + c + " sat at " + current + "s, expected " + original + "s";
          }
          continue;
        }

        if (!moveStrategy) {
          // Calibrate the move convention once, on the first real move.
          for (let m = 0; m < MOVE_STRATEGIES.length && !moveStrategy; m++) {
            const outcome = attemptMove(
              clip,
              MOVE_STRATEGIES[m],
              current,
              targetSec,
              moveTolerance,
              timeBase
            );
            if (outcome === "ok") {
              moveStrategy = MOVE_STRATEGIES[m];
              pushStep(
                steps,
                "move calibration",
                true,
                "TrackItem.move() behaves as '" +
                  MOVE_STRATEGIES[m] +
                  "' (" +
                  target.label +
                  " clip " +
                  c +
                  ": " +
                  current +
                  "s -> " +
                  targetSec +
                  "s)"
              );
              break;
            }
            if (outcome === "wrong") {
              const landed = clipStart(clip, timeBase);
              if (!restoreClip(clip, current, moveTolerance, timeBase)) {
                sweepAbort =
                  "move strategy '" +
                  MOVE_STRATEGIES[m] +
                  "' sent " +
                  target.label +
                  " clip " +
                  c +
                  " to " +
                  landed +
                  "s and it could not be put back";
                break;
              }
              pushStep(
                steps,
                "move calibration",
                false,
                "'" +
                  MOVE_STRATEGIES[m] +
                  "' landed at " +
                  landed +
                  "s instead of " +
                  targetSec +
                  "s - clip restored, trying the next form"
              );
            }
          }

          if (sweepAbort) break;
          if (!moveStrategy) {
            sweepAbort = "TrackItem.move() did not respond to any known argument form";
            break;
          }
          moved++;
          movedClips++;
          continue;
        }

        const outcome = attemptMove(
          clip,
          moveStrategy,
          current,
          targetSec,
          moveTolerance,
          timeBase
        );
        if (outcome === "ok") {
          moved++;
          movedClips++;
          continue;
        }
        trackError++;
        if (!errorNote) {
          errorNote =
            "clip " + c + " would not move to " + targetSec + "s (" + outcome + ")";
        }
        if (outcome === "wrong") restoreClip(clip, current, moveTolerance, timeBase);
      }

      // Verify: every clip must sit exactly where the shared offset math says.
      let worst = 0;
      for (let c = 0; c < count; c++) {
        const original = originalStarts[c];
        if (original < 0) continue;
        const expected = original - removedBefore(original, ranges);
        const actual = clipStart(domTrack.clips[c], timeBase);
        if (actual < 0) continue;
        const error = Math.abs(actual - expected);
        if (error > worst) worst = error;
      }
      if (worst > maxPositionErrorSec) maxPositionErrorSec = worst;

      summary.moved = moved;
      if (errorNote) {
        summary.note = summary.note + (summary.note ? " | " : "") + errorNote;
      }
      pushStep(
        steps,
        "sweep " + target.label,
        trackError === 0 && worst < moveTolerance,
        moved +
          " clip(s) moved left, " +
          skipped +
          " skipped, " +
          trackError +
          " error(s), worst position error " +
          worst +
          "s"
      );
    }

    if (sweepAbort) {
      pushStep(steps, "sweep abort", false, sweepAbort);
    } else {
      pushStep(
        steps,
        "sync check",
        maxPositionErrorSec < moveTolerance,
        "Worst position error across every track: " +
          maxPositionErrorSec +
          "s (half a frame is " +
          moveTolerance +
          "s). Every track was swept with the same offset function, so this is " +
          "also the worst possible video/audio drift."
      );
    }
  }

  endUndoGroup(undoMethod);

  if (razorFormat === "qeTime" && playheadTicks) {
    try {
      app.project.activeSequence.setPlayerPosition(playheadTicks);
    } catch (e) {}
  }

  let durationAfterSec = 0;
  try {
    durationAfterSec = getTimeBase(app.project.activeSequence).durationSec;
  } catch (e) {}

  const verb = mode === "mute" ? "Disabled " : "Removed ";
  let message = "";
  if (sweepAbort) {
    message =
      "Silences were removed but the gap-closing sweep stopped: " +
      sweepAbort +
      ". Undo this run before trying again.";
  } else if (affectedClips === 0) {
    message =
      "Nothing was " +
      (mode === "mute" ? "muted" : "removed") +
      " - see the diagnostics log.";
  } else {
    message =
      verb +
      affectedClips +
      " clip segment(s) across " +
      targets.length +
      " track(s)." +
      (mode === "remove" ? " Moved " + movedClips + " clip(s) left to close the gaps." : "");
  }

  return {
    ok: affectedClips > 0 && !sweepAbort,
    message: message,
    mode: mode,
    razorFormat: razorFormat,
    undoMethod: undoMethod,
    boundaries: boundaries.length,
    razorErrors: razorErrors,
    affectedClips: affectedClips,
    durationBeforeSec: durationBeforeSec,
    durationAfterSec: durationAfterSec,
    moveStrategy: moveStrategy,
    movedClips: movedClips,
    maxPositionErrorSec: maxPositionErrorSec,
    tracks: summaries,
    steps: steps,
  };
};

/** Phase 5b - audio tracks only, silence segments disabled, duration intact. */
export const muteSilences = (ranges: TimeRange[]): TimelineOpResult =>
  runSilenceOperation("mute", ranges);

/** Phase 5c - all tracks razored, silence segments lifted, gaps left behind. */
export const liftSilences = (ranges: TimeRange[]): TimelineOpResult =>
  runSilenceOperation("lift", ranges);

/** Phase 5d - lift, then close the gaps with one shared offset per position. */
export const removeSilences = (ranges: TimeRange[]): TimelineOpResult =>
  runSilenceOperation("remove", ranges);

// ---------------------------------------------------------------------------
// QE DOM probe (section 4.3)
// ---------------------------------------------------------------------------

/**
 * Lists what an object actually exposes. QE DOM objects sometimes answer to
 * ExtendScript reflection and sometimes only to for-in, so try both.
 */
const describeMembers = (subject: any) => {
  const methods: string[] = [];
  const properties: string[] = [];

  try {
    const reflection = subject.reflect;
    if (reflection) {
      const foundMethods = reflection.methods;
      for (let i = 0; i < foundMethods.length; i++) {
        methods.push(String(foundMethods[i].name));
      }
      const foundProperties = reflection.properties;
      for (let j = 0; j < foundProperties.length; j++) {
        properties.push(String(foundProperties[j].name));
      }
    }
  } catch (e) {}

  if (methods.length === 0 && properties.length === 0) {
    for (const key in subject) {
      try {
        if (typeof subject[key] === "function") {
          methods.push(String(key));
        } else {
          properties.push(String(key));
        }
      } catch (e) {}
    }
  }

  methods.sort();
  properties.sort();
  return (
    "methods (" +
    methods.length +
    "): " +
    (methods.length ? methods.join(", ") : "none") +
    "\nproperties (" +
    properties.length +
    "): " +
    (properties.length ? properties.join(", ") : "none")
  );
};

/** Reports which of the candidate members actually exist, and of what kind. */
const checkCandidates = (subject: any, candidates: string[]) => {
  const lines: string[] = [];
  for (let i = 0; i < candidates.length; i++) {
    const name = candidates[i];
    let kind = "missing";
    try {
      const value = subject[name];
      if (typeof value !== "undefined") kind = typeof value;
    } catch (e) {
      kind = "threw: " + e;
    }
    lines.push("  " + name + " -> " + kind);
  }
  return lines.join("\n");
};

const TRACK_CANDIDATES = [
  "razor",
  "numItems",
  "getItemAt",
  "name",
  "index",
  "id",
  "insert",
  "overwrite",
  "setMute",
  "isMuted",
  "addAudioTrack",
  "addVideoTrack",
];

const CLIP_CANDIDATES = [
  "remove",
  "removeSilence",
  "razor",
  "move",
  "moveToTrack",
  "setStartAndEnd",
  "setInPoint",
  "setOutPoint",
  "roll",
  "slip",
  "slide",
  "start",
  "end",
  "type",
  "name",
  "duration",
  "mediaType",
  "getSelected",
  "setSelected",
];

/**
 * READ-ONLY probe. It inspects what the QE DOM exposes on this Premiere build
 * but never invokes anything destructive - no razor, no remove. Every call is
 * wrapped so a failure is reported rather than silently swallowed (section 4.3).
 */
export const probeQeDom = (): QeProbeReport => {
  const steps: QeProbeStep[] = [];
  const record = (label: string, ok: boolean, detail: string) => {
    steps.push({ label: label, ok: ok, detail: detail });
  };

  const attempt = (label: string, action: () => string) => {
    try {
      record(label, true, action());
      return true;
    } catch (e) {
      record(label, false, "threw: " + e);
      return false;
    }
  };

  let sequenceName: string | null = null;
  try {
    sequenceName =
      app.project && app.project.activeSequence
        ? app.project.activeSequence.name
        : null;
  } catch (e) {}

  attempt("app.enableQE()", () => {
    app.enableQE();
    return "called without error";
  });

  attempt("typeof qe", () => {
    //@ts-ignore - qe only exists once enableQE has run
    return typeof qe;
  });

  //@ts-ignore
  const qeRoot: any = typeof qe !== "undefined" ? qe : null;
  if (!qeRoot) {
    record("qe global", false, "qe is undefined - QE DOM unavailable");
    return { appVersion: app.version, sequenceName: sequenceName, steps: steps };
  }

  attempt("qe.name / qe.version", () => {
    return "name: " + qeRoot.name + ", version: " + qeRoot.version;
  });

  attempt("qe.project members", () => describeMembers(qeRoot.project));

  let qeSequence: any = null;
  attempt("qe.project.getActiveSequence()", () => {
    qeSequence = qeRoot.project.getActiveSequence();
    if (!qeSequence) return "returned null/undefined";
    return "returned object, name: " + qeSequence.name;
  });

  if (!qeSequence) {
    record(
      "qe sequence",
      false,
      "No active QE sequence - open a sequence and run the probe again"
    );
    return { appVersion: app.version, sequenceName: sequenceName, steps: steps };
  }

  attempt("qe sequence members", () => describeMembers(qeSequence));

  attempt("qe sequence track counts", () => {
    return (
      "numVideoTracks: " +
      qeSequence.numVideoTracks +
      ", numAudioTracks: " +
      qeSequence.numAudioTracks
    );
  });

  attempt("qe sequence time info", () => {
    return (
      "CTI: " +
      qeSequence.CTI +
      ", end: " +
      qeSequence.end +
      ", videoDisplayFormat: " +
      qeSequence.videoDisplayFormat
    );
  });

  // CTI is only ever logged via toString() above ("[object QETime]"); dump
  // its actual members so we know what this Premiere build exposes.
  attempt("qe CTI members", () => describeMembers(qeSequence.CTI));
  attempt("qe CTI candidates", () => {
    const cti = qeSequence.CTI;
    return (
      "timecode: " +
      typeof cti.timecode +
      " (" +
      cti.timecode +
      "), ticks: " +
      typeof cti.ticks +
      " (" +
      cti.ticks +
      "), seconds: " +
      typeof cti.seconds +
      ", secs: " +
      typeof cti.secs
    );
  });

  // Video track 0
  let qeVideoTrack: any = null;
  attempt("qeSeq.getVideoTrackAt(0)", () => {
    qeVideoTrack = qeSequence.getVideoTrackAt(0);
    if (!qeVideoTrack) return "returned null/undefined";
    return "returned object, numItems: " + qeVideoTrack.numItems;
  });

  if (qeVideoTrack) {
    attempt("video track members", () => describeMembers(qeVideoTrack));
    attempt("video track candidates", () =>
      checkCandidates(qeVideoTrack, TRACK_CANDIDATES)
    );

    let qeClip: any = null;
    attempt("videoTrack.getItemAt(0)", () => {
      qeClip = qeVideoTrack.getItemAt(0);
      if (!qeClip) return "returned null/undefined";
      return (
        "type: " +
        qeClip.type +
        ", name: " +
        qeClip.name +
        ", start: " +
        qeClip.start +
        ", end: " +
        qeClip.end
      );
    });

    if (qeClip) {
      attempt("video clip members", () => describeMembers(qeClip));
      attempt("video clip candidates", () =>
        checkCandidates(qeClip, CLIP_CANDIDATES)
      );
    }
  }

  // Audio track 0
  let qeAudioTrack: any = null;
  attempt("qeSeq.getAudioTrackAt(0)", () => {
    qeAudioTrack = qeSequence.getAudioTrackAt(0);
    if (!qeAudioTrack) return "returned null/undefined";
    return "returned object, numItems: " + qeAudioTrack.numItems;
  });

  if (qeAudioTrack) {
    attempt("audio track candidates", () =>
      checkCandidates(qeAudioTrack, TRACK_CANDIDATES)
    );

    let qeAudioClip: any = null;
    attempt("audioTrack.getItemAt(0)", () => {
      qeAudioClip = qeAudioTrack.getItemAt(0);
      if (!qeAudioClip) return "returned null/undefined";
      return (
        "type: " +
        qeAudioClip.type +
        ", name: " +
        qeAudioClip.name +
        ", start: " +
        qeAudioClip.start +
        ", end: " +
        qeAudioClip.end
      );
    });

    if (qeAudioClip) {
      attempt("audio clip candidates", () =>
        checkCandidates(qeAudioClip, CLIP_CANDIDATES)
      );
    }
  }

  // The two standard-DOM operations section 4.3 prefers over QE where they apply.
  attempt("standard DOM TrackItem.disabled / .move()", () => {
    const sequence = app.project.activeSequence;
    if (!sequence) return "no active sequence";
    for (let i = 0; i < sequence.videoTracks.numTracks; i++) {
      const track = sequence.videoTracks[i];
      if (track.clips.numItems > 0) {
        const clip = track.clips[0];
        return (
          "V" +
          (i + 1) +
          " clip '" +
          clip.name +
          "' -> disabled: " +
          typeof clip.disabled +
          ", move: " +
          typeof clip.move
        );
      }
    }
    return "no video clips found to inspect";
  });

  // Raw in/out reporting, to learn what this version returns when unset.
  attempt("raw in/out point values", () => {
    const sequence = app.project.activeSequence;
    if (!sequence) return "no active sequence";
    let asTime = "unavailable";
    let asString = "unavailable";
    try {
      asTime =
        sequence.getInPointAsTime().seconds +
        " -> " +
        sequence.getOutPointAsTime().seconds;
    } catch (e) {}
    try {
      asString = sequence.getInPoint() + " -> " + sequence.getOutPoint();
    } catch (e) {}
    return (
      "getIn/OutPointAsTime(): " +
      asTime +
      "\ngetIn/OutPoint(): " +
      asString +
      "\nsequence.end (ticks): " +
      sequence.end +
      " = " +
      ticksToSeconds(sequence.end) +
      "s"
    );
  });

  return { appVersion: app.version, sequenceName: sequenceName, steps: steps };
};
