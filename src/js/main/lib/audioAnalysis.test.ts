import { describe, expect, it } from "vitest";
import {
  isUnsupportedBrowserAudio,
  sourceBounds,
  sourceSpanForTimeline,
} from "./audioAnalysis";

describe("sourceSpanForTimeline", () => {
  const base = {
    sourceInSec: 100,
    sourceOutSec: 110,
    timelineStartSec: 50,
    speed: 1,
    reversed: false,
  };

  it("maps forward clips from the source in point", () => {
    expect(sourceSpanForTimeline(base, 50, 51)).toEqual({ fromSec: 100, toSec: 101 });
    expect(sourceSpanForTimeline(base, 59, 60)).toEqual({ fromSec: 109, toSec: 110 });
  });

  it("maps reverse-speed clips from the source out point backwards", () => {
    const reversed = { ...base, reversed: true };
    // First timeline second hears the LAST source second.
    expect(sourceSpanForTimeline(reversed, 50, 51)).toEqual({ fromSec: 109, toSec: 110 });
    expect(sourceSpanForTimeline(reversed, 59, 60)).toEqual({ fromSec: 100, toSec: 101 });
  });

  it("applies speed in both directions", () => {
    const fast = { ...base, speed: 2 };
    expect(sourceSpanForTimeline(fast, 51, 52)).toEqual({ fromSec: 102, toSec: 104 });
    const fastReversed = { ...fast, reversed: true };
    expect(sourceSpanForTimeline(fastReversed, 51, 52)).toEqual({ fromSec: 106, toSec: 108 });
  });

  it("accepts in/out reported in either order", () => {
    expect(sourceBounds({ sourceInSec: 110, sourceOutSec: 100 })).toEqual({
      lowSec: 100,
      highSec: 110,
    });
  });
});

describe("isUnsupportedBrowserAudio", () => {
  it("detects wma and caf files", () => {
    expect(isUnsupportedBrowserAudio("audio.wma")).toBe(true);
    expect(isUnsupportedBrowserAudio("track.caf")).toBe(true);
    expect(isUnsupportedBrowserAudio("C:/media/VOICE_01.WMA")).toBe(true);
    expect(isUnsupportedBrowserAudio("/Volumes/Media/sfx.CAF")).toBe(true);
  });

  it("permits formats natively supported by Web Audio API", () => {
    expect(isUnsupportedBrowserAudio("recording.wav")).toBe(false);
    expect(isUnsupportedBrowserAudio("song.mp3")).toBe(false);
    expect(isUnsupportedBrowserAudio("voice.m4a")).toBe(false);
    expect(isUnsupportedBrowserAudio("audio.aac")).toBe(false);
    expect(isUnsupportedBrowserAudio("track.flac")).toBe(false);
    expect(isUnsupportedBrowserAudio("podcast.ogg")).toBe(false);
  });

  it("handles edge cases with no extension or dots in path", () => {
    expect(isUnsupportedBrowserAudio("no_extension")).toBe(false);
    expect(isUnsupportedBrowserAudio("folder.with.dots/audio")).toBe(false);
    expect(isUnsupportedBrowserAudio("")).toBe(false);
  });
});
