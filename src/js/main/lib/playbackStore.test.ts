import { describe, expect, it } from "vitest";
import {
  buildCompactSamples,
  int16ToFloat,
  sampleSpanForTimeline,
  type PlaybackClip,
} from "./playbackStore";

const ramp = (length: number) => {
  const data = new Float32Array(length);
  for (let i = 0; i < length; i++) data[i] = i / length;
  return data;
};

describe("buildCompactSamples", () => {
  it("keeps only the requested range at the output rate", () => {
    // 4 s at 48 kHz, ask for 1 s..3 s at 24 kHz -> 2 s * 24000.
    const channels = [ramp(4 * 48000)];
    const out = buildCompactSamples(channels, 48000, 1, 3, 24000);
    expect(out.length).toBe(2 * 24000);
    // First output sample averages input 48000..48001 (~0.25).
    expect(out[0] / 32767).toBeCloseTo(0.25, 3);
  });

  it("downmixes channels to their mean", () => {
    const left = new Float32Array(100).fill(0.5);
    const right = new Float32Array(100).fill(-0.5);
    const out = buildCompactSamples([left, right], 100, 0, 1, 50);
    expect(out.length).toBe(50);
    expect(Array.from(out).every((v) => v === 0)).toBe(true);
  });

  it("stores reverse-speed clips back to front", () => {
    const channels = [ramp(1000)];
    const forward = buildCompactSamples(channels, 1000, 0, 1, 1000);
    const reversed = buildCompactSamples(channels, 1000, 0, 1, 1000, true);
    expect(reversed.length).toBe(forward.length);
    expect(reversed[0]).toBe(forward[forward.length - 1]);
    expect(reversed[reversed.length - 1]).toBe(forward[0]);
  });

  it("clamps to the decoded data and rejects empty ranges", () => {
    const channels = [ramp(1000)];
    expect(buildCompactSamples(channels, 1000, 0.5, 5, 1000).length).toBe(500);
    expect(buildCompactSamples(channels, 1000, 2, 3, 1000).length).toBe(0);
    expect(buildCompactSamples([], 1000, 0, 1, 1000).length).toBe(0);
  });

  it("is far smaller than the float32 stereo source", () => {
    const seconds = 10;
    const left = new Float32Array(seconds * 48000);
    const right = new Float32Array(seconds * 48000);
    const out = buildCompactSamples([left, right], 48000, 0, seconds, 22050);
    const sourceBytes = left.byteLength + right.byteLength;
    expect(sourceBytes / out.byteLength).toBeGreaterThan(8);
  });
});

describe("int16ToFloat", () => {
  it("converts a slice into -1..1", () => {
    const samples = Int16Array.from([0, 16384, -32768, 32767]);
    const out = int16ToFloat(samples, 1, 4);
    expect(out.length).toBe(3);
    expect(out[0]).toBeCloseTo(0.5, 5);
    expect(out[1]).toBe(-1);
    expect(out[2]).toBeCloseTo(1, 3);
  });
});

describe("sampleSpanForTimeline", () => {
  const clip: PlaybackClip = {
    timelineStartSec: 10,
    timelineEndSec: 20,
    speed: 1,
    sampleRate: 100,
    samples: new Int16Array(1000),
  };

  it("maps a timeline window to sample indices", () => {
    expect(sampleSpanForTimeline(clip, 12, 14)).toEqual({ first: 200, last: 400 });
  });

  it("clips the window to the clip", () => {
    expect(sampleSpanForTimeline(clip, 0, 11)).toEqual({ first: 0, last: 100 });
    expect(sampleSpanForTimeline(clip, 19, 30)).toEqual({ first: 900, last: 1000 });
    expect(sampleSpanForTimeline(clip, 25, 30)).toEqual({ first: 0, last: 0 });
  });

  it("scales by speed", () => {
    const fast = { ...clip, timelineEndSec: 15, speed: 2 };
    expect(sampleSpanForTimeline(fast, 11, 12)).toEqual({ first: 200, last: 400 });
  });

  it("chunks back to back without gaps or overlap", () => {
    const odd = { ...clip, sampleRate: 22050, samples: new Int16Array(220500) };
    let previousLast = -1;
    for (let t = 10; t < 20; t += 1.3) {
      const span = sampleSpanForTimeline(odd, t, Math.min(20, t + 1.3));
      if (previousLast >= 0) expect(span.first).toBe(previousLast);
      previousLast = span.last;
    }
    expect(previousLast).toBe(220500);
  });
});
