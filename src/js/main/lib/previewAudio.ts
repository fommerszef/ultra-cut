import { amplitudeToDb, WINDOW_MS, type AudioProfile } from "./audioProfile";

/**
 * Synthetic interview-like signal, used only when the panel runs outside
 * Premiere (`npm run dev` / `serve`). Inside Premiere the profile always comes
 * from real decoded audio.
 */
const mulberry32 = (seed: number) => {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

export const createPreviewAudioProfile = (
  durationSec: number,
  seed = 20260801
): AudioProfile => {
  const random = mulberry32(seed);
  const windowCount = Math.max(1, Math.floor((durationSec * 1000) / WINDOW_MS));
  const peaks = new Array<number>(windowCount).fill(0);

  let cursor = 0;
  let speaking = false;
  while (cursor < windowCount) {
    const lengthSec = speaking ? 0.9 + random() * 3.6 : 0.12 + random() * 1.5;
    const windows = Math.max(1, Math.round((lengthSec * 1000) / WINDOW_MS));
    const phraseLevel = 0.42 + random() * 0.4;

    for (let i = 0; i < windows && cursor < windowCount; i++, cursor++) {
      const roomTone = 0.004 + random() * 0.012;
      if (!speaking) {
        peaks[cursor] = roomTone;
        continue;
      }
      const progress = i / windows;
      const envelope = Math.sin(Math.PI * Math.min(1, Math.max(0, progress)));
      const syllable = 0.55 + 0.45 * Math.abs(Math.sin(progress * 34));
      peaks[cursor] = Math.min(
        1,
        roomTone + phraseLevel * envelope * syllable * (0.75 + random() * 0.35)
      );
    }
    speaking = !speaking;
  }

  return {
    durationSec,
    windowMs: WINDOW_MS,
    peaks,
    db: peaks.map(amplitudeToDb),
  };
};
