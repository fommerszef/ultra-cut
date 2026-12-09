/**
 * Optional ffmpeg sidecar for extracting audio from video sources (§4.2 point 2).
 *
 * The binary is bundled under extension/ffmpeg/<platform>/ via copyAssets.
 * When it is missing, callers treat extraction as unavailable and skip the clip —
 * the rest of the pipeline keeps working against audio-only media.
 */

import { child_process, fs, os, path } from "../../lib/cep/node";
import { csi } from "../../lib/utils/bolt";
import type { ExtractAudioFormat } from "../../../shared/types";

const SAMPLE_RATE = 22050;

export interface FfmpegExtractRequest {
  mediaPath: string;
  /** Trim start in SOURCE time (not timeline time). */
  sourceInSec: number;
  /** Trim end in SOURCE time (not timeline time). */
  sourceOutSec: number;
  /** stdout container — wav (default) or mp3. */
  format?: ExtractAudioFormat;
  /** Kill the ffmpeg child when aborted. */
  signal?: AbortSignal;
}

export interface FfmpegStatus {
  available: boolean;
  binaryPath: string | null;
  message: string;
}

export class AnalysisCancelledError extends Error {
  constructor(message = "Analysis cancelled") {
    super(message);
    this.name = "AnalysisCancelledError";
  }
}

let cachedStatus: FfmpegStatus | null = null;

const platformFolder = () => {
  try {
    const platform = os.platform();
    if (platform === "win32") return "win";
    if (platform === "darwin") return "mac";
    return platform;
  } catch {
    return "win";
  }
};

const binaryName = () => (platformFolder() === "win" ? "ffmpeg.exe" : "ffmpeg");

const resolveBinaryPath = (): string | null => {
  if (typeof window === "undefined" || !window.cep) return null;

  let extensionRoot = "";
  try {
    extensionRoot = csi.getSystemPath("extension");
  } catch {
    return null;
  }
  if (!extensionRoot) return null;

  const candidate = path.join(
    extensionRoot,
    "ffmpeg",
    platformFolder(),
    binaryName()
  );
  try {
    if (fs.existsSync(candidate)) return candidate;
  } catch {
    return null;
  }
  return null;
};

/** Cheap, memoized probe — safe to call before every analysis run. */
export const getFfmpegStatus = (): FfmpegStatus => {
  if (cachedStatus) return cachedStatus;

  if (typeof window === "undefined" || !window.cep) {
    cachedStatus = {
      available: false,
      binaryPath: null,
      message: "Node unavailable — ffmpeg extraction disabled.",
    };
    return cachedStatus;
  }

  const binaryPath = resolveBinaryPath();
  if (!binaryPath) {
    cachedStatus = {
      available: false,
      binaryPath: null,
      message: `ffmpeg not bundled at ffmpeg/${platformFolder()}/${binaryName()} — video clips will be skipped.`,
    };
    return cachedStatus;
  }

  cachedStatus = {
    available: true,
    binaryPath,
    message: `ffmpeg ready (${binaryPath})`,
  };
  return cachedStatus;
};

/** Clears the memo so a rebuilt/copied binary is picked up without a panel restart. */
export const resetFfmpegStatus = () => {
  cachedStatus = null;
};

/**
 * Extracts the clip's trimmed SOURCE range as mono audio on stdout and returns
 * the bytes as an ArrayBuffer ready for AudioContext.decodeAudioData().
 */
export const extractClipAudio = (
  request: FfmpegExtractRequest
): Promise<ArrayBuffer> => {
  const status = getFfmpegStatus();
  if (!status.available || !status.binaryPath) {
    return Promise.reject(new Error(status.message));
  }

  if (request.signal?.aborted) {
    return Promise.reject(new AnalysisCancelledError());
  }

  const duration = request.sourceOutSec - request.sourceInSec;
  if (!(duration > 0)) {
    return Promise.reject(
      new Error(
        `invalid source range ${request.sourceInSec}s -> ${request.sourceOutSec}s`
      )
    );
  }

  if (!fs.existsSync(request.mediaPath)) {
    return Promise.reject(new Error(`file not found: ${request.mediaPath}`));
  }

  const format: ExtractAudioFormat = request.format === "mp3" ? "mp3" : "wav";
  const args = [
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    "-ss",
    String(request.sourceInSec),
    // -t (duration) rather than -to: input-side -to is missing from older
    // ffmpeg builds, and after an input seek output -to would act as a duration.
    "-t",
    String(duration),
    "-i",
    request.mediaPath,
    "-vn",
    "-sn",
    "-dn",
    "-ac",
    "1",
    "-ar",
    String(SAMPLE_RATE),
    "-f",
    format,
    "pipe:1",
  ];

  return new Promise((resolve, reject) => {
    let settled = false;
    const chunks: Buffer[] = [];
    const errors: Buffer[] = [];

    let child: ReturnType<typeof child_process.spawn>;
    try {
      if (os.platform() !== "win32") {
        try {
          fs.chmodSync(status.binaryPath as string, 0o755);
        } catch {
          // ignore if chmod fails; spawn will report if permissions are insufficient
        }
      }
      child = child_process.spawn(status.binaryPath as string, args, {
        windowsHide: true,
      });
    } catch (error) {
      reject(
        error instanceof Error
          ? error
          : new Error(`failed to spawn ffmpeg: ${String(error)}`)
      );
      return;
    }

    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      request.signal?.removeEventListener("abort", onAbort);
      if (error) reject(error);
    };

    const onAbort = () => {
      try {
        child.kill();
      } catch {
        // ignore
      }
      finish(new AnalysisCancelledError());
    };

    if (request.signal) {
      request.signal.addEventListener("abort", onAbort);
    }

    if (!child.stdout || !child.stderr) {
      finish(new Error("ffmpeg spawn did not expose stdout/stderr pipes"));
      return;
    }

    child.stdout.on("data", (chunk: Buffer) => {
      chunks.push(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      errors.push(chunk);
    });
    child.on("error", (error: Error) => {
      finish(error);
    });
    child.on("close", (code: number | null) => {
      if (settled) return;

      if (request.signal?.aborted) {
        finish(new AnalysisCancelledError());
        return;
      }

      const stderr = Buffer.concat(errors).toString("utf8").trim();
      if (code !== 0) {
        finish(
          new Error(
            stderr
              ? `ffmpeg exited ${code}: ${stderr}`
              : `ffmpeg exited with code ${code}`
          )
        );
        return;
      }

      const audio = Buffer.concat(chunks);
      const minBytes = format === "wav" ? 44 : 32;
      if (audio.length < minBytes) {
        finish(
          new Error(
            stderr
              ? `ffmpeg produced no audio: ${stderr}`
              : `ffmpeg produced empty ${format}`
          )
        );
        return;
      }

      settled = true;
      request.signal?.removeEventListener("abort", onAbort);
      resolve(
        audio.buffer.slice(audio.byteOffset, audio.byteOffset + audio.byteLength)
      );
    });
  });
};
