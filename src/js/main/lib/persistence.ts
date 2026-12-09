import { fs, os, path } from "../../lib/cep/node";
import { csi } from "../../lib/utils/bolt";
import type { PacingPreset, Settings } from "../../../shared/types";
import { BUILT_IN_PRESETS, DEFAULT_NOISE_THRESHOLD_DB, DEFAULT_PRESET } from "./presets";

/**
 * Settings live in a JSON file under the extension's own data directory
 * (§4.6). localStorage is deliberately avoided — it is easy to lose across CEP
 * reloads and impossible to inspect when something goes wrong.
 */

const STATE_VERSION = 1;

export interface PersistedState {
  version: number;
  settings: Settings;
  customPresets: PacingPreset[];
}

export const DEFAULT_SETTINGS: Settings = {
  noiseThresholdDb: DEFAULT_NOISE_THRESHOLD_DB,
  activePreset: DEFAULT_PRESET,
  pacing: { ...BUILT_IN_PRESETS[DEFAULT_PRESET] },
  silenceManagement: "remove",
  extractAudioFormat: "wav",
};

export const isNodeAvailable = () =>
  typeof window !== "undefined" &&
  Boolean(window.cep) &&
  typeof fs.writeFileSync === "function";

const getDataDir = () => {
  let base = "";
  try {
    base = csi.getSystemPath("userData");
  } catch {
    base = "";
  }
  if (!base) {
    try {
      base = os.homedir();
    } catch {
      base = "";
    }
  }
  return path.join(base, "UltraCut");
};

export const getSettingsPath = () => {
  // Outside CEP the node shims are empty objects, so path.join does not exist.
  if (!isNodeAvailable()) return "(no settings file outside Premiere)";
  try {
    return path.join(getDataDir(), "settings.json");
  } catch {
    return "(settings path unavailable)";
  }
};

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && isFinite(value);

/** Accepts only values we recognise, so a hand-edited file cannot break the UI. */
const mergePacing = (raw: unknown): PacingPreset => {
  const base = { ...BUILT_IN_PRESETS[DEFAULT_PRESET] };
  if (!raw || typeof raw !== "object") return base;
  const source = raw as Partial<PacingPreset>;
  return {
    name: typeof source.name === "string" ? source.name : base.name,
    removeSilencesLongerThanMs: isFiniteNumber(source.removeSilencesLongerThanMs)
      ? source.removeSilencesLongerThanMs
      : base.removeSilencesLongerThanMs,
    keepTalksLongerThanMs: isFiniteNumber(source.keepTalksLongerThanMs)
      ? source.keepTalksLongerThanMs
      : base.keepTalksLongerThanMs,
    marginBeforeMs: isFiniteNumber(source.marginBeforeMs)
      ? source.marginBeforeMs
      : base.marginBeforeMs,
    marginAfterMs: isFiniteNumber(source.marginAfterMs)
      ? source.marginAfterMs
      : base.marginAfterMs,
    minTimeBetweenCutsEnabled:
      typeof source.minTimeBetweenCutsEnabled === "boolean"
        ? source.minTimeBetweenCutsEnabled
        : base.minTimeBetweenCutsEnabled,
    minTimeBetweenCutsMs: isFiniteNumber(source.minTimeBetweenCutsMs)
      ? source.minTimeBetweenCutsMs
      : base.minTimeBetweenCutsMs,
  };
};

const SILENCE_MODES: Settings["silenceManagement"][] = [
  "remove",
  "keep",
  "mute",
  "remove_keep_spaces",
];

const EXTRACT_FORMATS: Settings["extractAudioFormat"][] = ["wav", "mp3"];

const mergeSettings = (raw: unknown): Settings => {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_SETTINGS };
  const source = raw as Partial<Settings>;
  return {
    noiseThresholdDb: isFiniteNumber(source.noiseThresholdDb)
      ? Math.min(-5, Math.max(-60, source.noiseThresholdDb))
      : DEFAULT_SETTINGS.noiseThresholdDb,
    activePreset:
      source.activePreset && (source.activePreset in BUILT_IN_PRESETS || source.activePreset === "custom")
        ? source.activePreset
        : DEFAULT_SETTINGS.activePreset,
    pacing: mergePacing(source.pacing),
    silenceManagement:
      source.silenceManagement && SILENCE_MODES.indexOf(source.silenceManagement) > -1
        ? source.silenceManagement
        : DEFAULT_SETTINGS.silenceManagement,
    extractAudioFormat:
      source.extractAudioFormat &&
      EXTRACT_FORMATS.indexOf(source.extractAudioFormat) > -1
        ? source.extractAudioFormat
        : DEFAULT_SETTINGS.extractAudioFormat,
  };
};

const mergeCustomPresets = (raw: unknown): PacingPreset[] => {
  if (!Array.isArray(raw)) return [];
  const presets: PacingPreset[] = [];
  raw.forEach((item) => {
    if (item && typeof item === "object" && typeof item.name === "string") {
      presets.push(mergePacing(item));
    }
  });
  return presets;
};

export interface LoadResult {
  state: PersistedState | null;
  filePath: string;
  message: string;
}

export const loadState = (): LoadResult => {
  const filePath = getSettingsPath();
  if (!isNodeAvailable()) {
    return { state: null, filePath, message: "Node unavailable — using defaults." };
  }
  try {
    if (!fs.existsSync(filePath)) {
      return { state: null, filePath, message: "No settings file yet — using defaults." };
    }
    const raw = JSON.parse(fs.readFileSync(filePath, "utf8")) as Partial<PersistedState>;
    return {
      state: {
        version: STATE_VERSION,
        settings: mergeSettings(raw.settings),
        customPresets: mergeCustomPresets(raw.customPresets),
      },
      filePath,
      message: "Loaded",
    };
  } catch (error) {
    return {
      state: null,
      filePath,
      message: `Could not read settings: ${
        error instanceof Error ? error.message : String(error)
      }`,
    };
  }
};

export interface SaveResult {
  ok: boolean;
  filePath: string;
  message: string;
}

export const saveState = (
  settings: Settings,
  customPresets: PacingPreset[]
): SaveResult => {
  const filePath = getSettingsPath();
  if (!isNodeAvailable()) {
    return { ok: false, filePath, message: "Node unavailable — not saved." };
  }
  try {
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const payload: PersistedState = {
      version: STATE_VERSION,
      settings,
      customPresets,
    };
    fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), "utf8");
    return { ok: true, filePath, message: "Saved" };
  } catch (error) {
    return {
      ok: false,
      filePath,
      message: `Could not write settings: ${
        error instanceof Error ? error.message : String(error)
      }`,
    };
  }
};
