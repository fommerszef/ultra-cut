import { afterEach, describe, expect, it, vi } from "vitest";
import {
  csi,
  evalTSWithTimeout,
  ExtendScriptTimeoutError,
  isExtendScriptError,
} from "./bolt";

describe("evalTSWithTimeout", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("rejects with ExtendScriptTimeoutError when Premiere never answers", async () => {
    vi.useFakeTimers();
    vi.spyOn(csi, "evalScript").mockImplementation(() => {});
    const call = evalTSWithTimeout(15000, "getSequenceInfo");
    const assertion = expect(call).rejects.toBeInstanceOf(ExtendScriptTimeoutError);
    vi.advanceTimersByTime(15000);
    await assertion;
  });

  it("resolves with the result when Premiere answers in time", async () => {
    vi.spyOn(csi, "evalScript").mockImplementation((_script, callback) => {
      callback?.(JSON.stringify({ ok: true, message: "", sequence: null }));
    });
    await expect(evalTSWithTimeout(15000, "getSequenceInfo")).resolves.toEqual({
      ok: true,
      message: "",
      sequence: null,
    });
  });

  it("drops a late answer that arrives after the timeout", async () => {
    vi.useFakeTimers();
    let answer: ((res: string) => void) | undefined;
    vi.spyOn(csi, "evalScript").mockImplementation((_script, callback) => {
      answer = callback;
    });
    const call = evalTSWithTimeout(1000, "getSequenceInfo");
    const assertion = expect(call).rejects.toBeInstanceOf(ExtendScriptTimeoutError);
    vi.advanceTimersByTime(1000);
    await assertion;
    expect(() => answer?.(JSON.stringify({ ok: true }))).not.toThrow();
  });
});

describe("isExtendScriptError", () => {
  it("does not reject domain objects whose names contain 'error'", () => {
    expect(
      isExtendScriptError({
        name: "Terror_Scene.wav",
        durationSec: 12.5,
        trackIndex: 0,
      })
    ).toBe(false);

    expect(
      isExtendScriptError({
        name: "Error_Buzzer.mp3",
        ok: true,
      })
    ).toBe(false);

    expect(
      isExtendScriptError({
        name: "no_errors",
        audioTracks: [],
      })
    ).toBe(false);

    expect(
      isExtendScriptError({
        name: "clip_with_error_in_name",
        clips: [],
      })
    ).toBe(false);

    expect(
      isExtendScriptError({
        name: "error_sequence",
        timeRange: { startSec: 0, endSec: 10 },
      })
    ).toBe(false);
  });

  it("detects real ExtendScript error objects", () => {
    expect(
      isExtendScriptError({
        name: "Error",
        message: "Active sequence cannot be found",
        fileName: "c:/dev/ppro.ts",
        line: 42,
      })
    ).toBe(true);

    expect(
      isExtendScriptError({
        name: "EvalError",
        message: "Invalid syntax",
      })
    ).toBe(true);

    expect(
      isExtendScriptError({
        name: "TypeError",
        message: "Cannot read property 'clips' of undefined",
      })
    ).toBe(true);

    expect(
      isExtendScriptError({
        message: "ExtendScript runtime failure",
        line: 123,
      })
    ).toBe(true);

    expect(
      isExtendScriptError({
        message: "Script aborted",
        fileName: "ppro.jsx",
      })
    ).toBe(true);

    expect(
      isExtendScriptError({
        name: "Error",
        description: "General ExtendScript failure",
        line: 10,
      })
    ).toBe(true);

    expect(
      isExtendScriptError({
        name: "Error",
        fileName: "c:/test.jsx",
        line: 99,
      })
    ).toBe(true);
  });

  it("returns false for primitives, null, undefined, and arrays", () => {
    expect(isExtendScriptError(null)).toBe(false);
    expect(isExtendScriptError(undefined)).toBe(false);
    expect(isExtendScriptError("Error")).toBe(false);
    expect(isExtendScriptError(42)).toBe(false);
    expect(isExtendScriptError([1, 2, 3])).toBe(false);
    expect(isExtendScriptError([])).toBe(false);
  });
});
