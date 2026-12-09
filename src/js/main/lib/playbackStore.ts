/**
 * Compact audio kept for in-panel preview playback.
 *
 * decodeAudioData hands back float32 at the AudioContext rate with every
 * channel, for the WHOLE file - an hour of 48 kHz stereo is ~1.4 GB. Preview
 * only needs to be intelligible, so each clip keeps just the source range it
 * actually uses, downmixed to mono int16 at a low rate: about 44 KB per
 * second, ~12x smaller than 48 kHz stereo float32. The player turns a few
 * seconds at a time back into AudioBuffers while it plays.
 */

/**
 * 22050 Hz is the lowest rate every CEP Chromium accepts in createBuffer
 * (older builds reject anything below it). Plenty for speech preview.
 */
export const PLAYBACK_SAMPLE_RATE = 22050;

/** Session cap for preview audio: 384 MB of int16 mono is ~2.4 h at 22050 Hz. */
export const MAX_PLAYBACK_BYTES = 384 * 1024 * 1024;

export interface PlaybackClip {
  timelineStartSec: number;
  timelineEndSec: number;
  /** Source seconds per timeline second. */
  speed: number;
  sampleRate: number;
  /**
   * Mono int16 in PLAYBACK order: sample 0 is the clip's first timeline frame.
   * Reverse-speed clips are stored already reversed.
   */
  samples: Int16Array;
}

/**
 * Downmixes and resamples [fromSec, toSec) of decoded channels into mono
 * int16 at outRate. Each output sample is the mean of the input samples it
 * covers (a box filter), which doubles as a crude anti-alias low-pass when
 * downsampling; when upsampling it degrades to nearest-sample.
 */
export const buildCompactSamples = (
  channels: Float32Array[],
  inRate: number,
  fromSec: number,
  toSec: number,
  outRate: number,
  reversed = false
): Int16Array => {
  if (channels.length === 0 || !(inRate > 0) || !(outRate > 0)) {
    return new Int16Array(0);
  }
  const inLength = channels[0].length;
  const startIn = Math.max(0, fromSec * inRate);
  const endIn = Math.min(inLength, toSec * inRate);
  if (!(endIn > startIn)) return new Int16Array(0);

  const outLength = Math.floor(((endIn - startIn) / inRate) * outRate);
  const out = new Int16Array(outLength);
  const step = inRate / outRate;
  const channelCount = channels.length;

  for (let j = 0; j < outLength; j++) {
    const s0 = Math.floor(startIn + j * step);
    let s1 = Math.floor(startIn + (j + 1) * step);
    if (s1 <= s0) s1 = s0 + 1;
    if (s1 > inLength) s1 = inLength;

    let sum = 0;
    let count = 0;
    for (let s = s0; s < s1; s++) {
      for (let ch = 0; ch < channelCount; ch++) sum += channels[ch][s];
      count += channelCount;
    }
    let value = count > 0 ? sum / count : 0;
    if (value > 1) value = 1;
    else if (value < -1) value = -1;
    out[reversed ? outLength - 1 - j : j] = Math.round(value * 32767);
  }
  return out;
};

/** int16 [from, to) -> float32 in -1..1, written into `target` when given. */
export const int16ToFloat = (
  samples: Int16Array,
  from: number,
  to: number,
  target?: Float32Array
): Float32Array => {
  const start = Math.max(0, from);
  const end = Math.min(samples.length, to);
  const length = Math.max(0, end - start);
  const out = target ?? new Float32Array(length);
  for (let i = 0; i < length; i++) out[i] = samples[start + i] / 32768;
  return out;
};

/**
 * The sample span of `clip` that plays during timeline [fromSec, toSec).
 * Indices are rounded, not floored/ceiled, so back-to-back spans share their
 * edge sample index and chunks line up without gaps or overlap.
 */
export const sampleSpanForTimeline = (
  clip: PlaybackClip,
  fromSec: number,
  toSec: number
) => {
  const from = Math.max(fromSec, clip.timelineStartSec);
  const to = Math.min(toSec, clip.timelineEndSec);
  const perTimelineSec = clip.speed * clip.sampleRate;
  if (!(to > from) || !(perTimelineSec > 0)) return { first: 0, last: 0 };
  const first = Math.max(
    0,
    Math.round((from - clip.timelineStartSec) * perTimelineSec)
  );
  const last = Math.min(
    clip.samples.length,
    Math.round((to - clip.timelineStartSec) * perTimelineSec)
  );
  return last > first ? { first, last } : { first: 0, last: 0 };
};
