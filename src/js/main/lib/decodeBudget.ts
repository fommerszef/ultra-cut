/**
 * decodeAudioData expands a whole file to float32 at the AudioContext rate and
 * keeps every channel, so an hour-long podcast WAV costs well over a gigabyte
 * before a single peak is read. Past this budget a file is read through the
 * ffmpeg sidecar instead, which hands back only the trimmed range as mono.
 */
export const MAX_DIRECT_DECODE_BYTES = 256 * 1024 * 1024;

const PCM_EXTENSIONS = ",wav,wave,aif,aiff,aifc,caf,";

/** 16-bit PCM roughly doubles as float32; compressed formats grow far more. */
const PCM_EXPANSION = 2;
const COMPRESSED_EXPANSION = 16;

export const estimateDecodedBytes = (mediaPath: string, fileSizeBytes: number) => {
  const dot = mediaPath.lastIndexOf(".");
  const extension = dot < 0 ? "" : mediaPath.substring(dot + 1).toLowerCase();
  const expansion =
    PCM_EXTENSIONS.indexOf(`,${extension},`) > -1 ? PCM_EXPANSION : COMPRESSED_EXPANSION;
  return fileSizeBytes * expansion;
};

export const exceedsDirectDecodeBudget = (mediaPath: string, fileSizeBytes: number) =>
  estimateDecodedBytes(mediaPath, fileSizeBytes) > MAX_DIRECT_DECODE_BYTES;
