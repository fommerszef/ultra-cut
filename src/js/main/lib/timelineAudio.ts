import { getSharedAudioContext } from "./audioContext";
import {
  int16ToFloat,
  sampleSpanForTimeline,
  type PlaybackClip,
} from "./playbackStore";

/**
 * Lightweight timeline preview player. Plays the compact guidance-track copies
 * against absolute sequence time so the waveform playhead and the sound stay
 * locked. Not a substitute for Premiere's mixer — guidance-track audio only.
 *
 * Audio is turned back into AudioBuffers a few seconds at a time, just ahead of
 * the playhead, so playing a long range never allocates float32 for all of it.
 */

type ActivePlayback = {
  stop: () => void;
};

/** Timeline seconds per scheduled chunk. */
const CHUNK_SEC = 4;
/** Wall-clock seconds of audio kept scheduled ahead of the playhead. */
const LOOKAHEAD_SEC = 1.5;
/** Scheduler period; a timer, so it keeps going when rAF is throttled. */
const SCHEDULER_MS = 100;
/** Lead so the first chunk is never scheduled in the past. */
const START_DELAY_SEC = 0.05;

export const startTimelinePlayback = (
  clips: PlaybackClip[],
  startSec: number,
  endSec: number,
  uiSpeed: number,
  onTime: (sec: number) => void,
  onEnded: () => void
): ActivePlayback | null => {
  if (clips.length === 0) return null;

  const context = getSharedAudioContext();
  const rate = uiSpeed > 0 ? uiSpeed : 1;
  const active = new Set<AudioBufferSourceNode>();
  let raf = 0;
  let timer: ReturnType<typeof setInterval> | null = null;
  let stopped = false;
  /** Context time at which timeline `startSec` is heard. */
  let audioStart = 0;
  let nextChunkSec = startSec;

  const timelineNow = () =>
    startSec + Math.max(0, context.currentTime - audioStart) * rate;

  const release = (source: AudioBufferSourceNode) => {
    active.delete(source);
    try {
      source.disconnect();
    } catch {
      // ignore
    }
  };

  const stop = () => {
    if (stopped) return;
    stopped = true;
    if (raf) cancelAnimationFrame(raf);
    if (timer !== null) clearInterval(timer);
    active.forEach((source) => {
      try {
        source.stop();
      } catch {
        // already stopped
      }
      release(source);
    });
  };

  const scheduleChunk = (fromSec: number, toSec: number) => {
    clips.forEach((clip) => {
      const { first, last } = sampleSpanForTimeline(clip, fromSec, toSec);
      if (last - first < 2) return;

      const perTimelineSec = clip.speed * clip.sampleRate;
      // Start time from the sample index itself so neighbouring chunks of the
      // same clip butt together exactly.
      const timelineAt = clip.timelineStartSec + first / perTimelineSec;
      const when = audioStart + (timelineAt - startSec) / rate;

      const buffer = context.createBuffer(1, last - first, clip.sampleRate);
      int16ToFloat(clip.samples, first, last, buffer.getChannelData(0));

      const source = context.createBufferSource();
      source.buffer = buffer;
      source.playbackRate.value = clip.speed * rate;
      source.connect(context.destination);
      source.onended = () => release(source);

      const now = context.currentTime;
      // Late (e.g. the panel was busy): start now, skipping what was missed.
      const offset = when < now ? (now - when) * clip.speed * rate : 0;
      if (offset >= buffer.duration) {
        release(source);
        return;
      }
      try {
        source.start(Math.max(now, when), offset);
        active.add(source);
      } catch {
        release(source);
      }
    });
  };

  const pump = () => {
    if (stopped) return;
    const horizon = Math.min(endSec, timelineNow() + LOOKAHEAD_SEC * rate);
    while (nextChunkSec < endSec && nextChunkSec <= horizon) {
      const to = Math.min(endSec, nextChunkSec + CHUNK_SEC);
      scheduleChunk(nextChunkSec, to);
      nextChunkSec = to;
    }
  };

  void context.resume().then(() => {
    if (stopped) return;
    // The clock starts with the audio: resume() can take a noticeable moment.
    audioStart = context.currentTime + START_DELAY_SEC;
    pump();
    timer = setInterval(pump, SCHEDULER_MS);

    const tick = () => {
      if (stopped) return;
      const current = timelineNow();
      if (current >= endSec) {
        onTime(endSec);
        stop();
        onEnded();
        return;
      }
      onTime(current);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
  });

  return { stop };
};
