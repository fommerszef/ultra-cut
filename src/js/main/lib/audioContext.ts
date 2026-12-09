/**
 * Single shared AudioContext for decode + preview playback.
 * audioAnalysis and timelineAudio each had their own module-level singleton,
 * so a normal session kept TWO contexts (and their resources) alive.
 */

let sharedContext: AudioContext | null = null;

export const getSharedAudioContext = (): AudioContext => {
  if (!sharedContext) {
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext;
    sharedContext = new Ctor();
  }
  return sharedContext;
};

/** Test-only hook so vitest can reset module state between cases. */
export const __resetSharedAudioContextForTests = () => {
  sharedContext = null;
};
