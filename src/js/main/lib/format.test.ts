import { describe, expect, it } from "vitest";
import { clamp, formatDuration, formatTime } from "./format";

describe("formatTime", () => {
  it("formats seconds as M:SS.ss", () => {
    expect(formatTime(0)).toBe("0:00.00");
    expect(formatTime(65.5)).toBe("1:05.50");
    expect(formatTime(125.678)).toBe("2:05.68");
  });

  it("never leaks NaN/Infinity/negatives into the UI", () => {
    expect(formatTime(NaN)).toBe("0:00.00");
    expect(formatTime(Infinity)).toBe("0:00.00");
    expect(formatTime(-5)).toBe("0:00.00");
  });
});

describe("formatDuration", () => {
  it("uses ms below one second", () => {
    expect(formatDuration(0.8)).toBe("800 ms");
    expect(formatDuration(0.05)).toBe("50 ms");
  });

  it("uses seconds at and above one second", () => {
    expect(formatDuration(3.2)).toBe("3.2 s");
  });

  it("never leaks NaN/Infinity/negatives into the UI", () => {
    expect(formatDuration(NaN)).toBe("0 ms");
    expect(formatDuration(Infinity)).toBe("0 ms");
    expect(formatDuration(-1)).toBe("0 ms");
    expect(formatDuration(0)).toBe("0 ms");
  });
});

describe("clamp", () => {
  it("clamps both sides", () => {
    expect(clamp(5, 0, 10)).toBe(5);
    expect(clamp(-1, 0, 10)).toBe(0);
    expect(clamp(99, 0, 10)).toBe(10);
  });
});
