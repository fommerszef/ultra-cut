import { describe, expect, it } from "vitest";
import {
  MAX_DIRECT_DECODE_BYTES,
  estimateDecodedBytes,
  exceedsDirectDecodeBudget,
} from "./decodeBudget";

const MB = 1024 * 1024;

describe("estimateDecodedBytes", () => {
  it("doubles PCM sources", () => {
    expect(estimateDecodedBytes("C:/audio/take.wav", 10 * MB)).toBe(20 * MB);
    expect(estimateDecodedBytes("/Volumes/a/take.AIFF", 10 * MB)).toBe(20 * MB);
  });

  it("assumes compressed sources expand much further", () => {
    expect(estimateDecodedBytes("C:/audio/episode.mp3", 10 * MB)).toBe(160 * MB);
    expect(estimateDecodedBytes("C:/audio/episode.m4a", 10 * MB)).toBe(160 * MB);
  });

  it("treats an extensionless path as compressed", () => {
    expect(estimateDecodedBytes("C:/audio/episode", 1 * MB)).toBe(16 * MB);
  });

  it("only reads the last extension", () => {
    expect(estimateDecodedBytes("C:/v1.wav/episode.mp3", 1 * MB)).toBe(16 * MB);
  });
});

describe("exceedsDirectDecodeBudget", () => {
  it("keeps short files on the direct read path", () => {
    expect(exceedsDirectDecodeBudget("C:/audio/sting.wav", 40 * MB)).toBe(false);
    expect(exceedsDirectDecodeBudget("C:/audio/sting.mp3", 5 * MB)).toBe(false);
  });

  it("sends an hour-long podcast WAV through ffmpeg", () => {
    // 60 min, 48 kHz, 16-bit stereo is about 660 MB on disk.
    expect(exceedsDirectDecodeBudget("C:/audio/episode.wav", 660 * MB)).toBe(true);
  });

  it("sends a long MP3 through ffmpeg", () => {
    // 60 min at 128 kbps is about 58 MB on disk.
    expect(exceedsDirectDecodeBudget("C:/audio/episode.mp3", 58 * MB)).toBe(true);
  });

  it("does not trip at exactly the budget", () => {
    expect(
      exceedsDirectDecodeBudget("C:/audio/edge.wav", MAX_DIRECT_DECODE_BYTES / 2)
    ).toBe(false);
  });
});
