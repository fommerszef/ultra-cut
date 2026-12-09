import { describe, expect, it } from "vitest";
import { fs, path, os, child_process } from "./node";

describe("node shim safety", () => {
  it("does not throw ReferenceError when window is undefined", () => {
    expect(typeof window).toBe("undefined");
    expect(path).toBeDefined();
    expect(typeof path.join).toBe("function");
    expect(fs).toBeDefined();
    expect(os).toBeDefined();
    expect(typeof os.platform).toBe("function");
    expect(child_process).toBeDefined();
  });
});
