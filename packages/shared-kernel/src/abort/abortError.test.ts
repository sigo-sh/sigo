import { describe, expect, it } from "vitest";

import { createAbortError, isAbortError } from "./abortError";

describe("createAbortError", () => {
  it("造出 name=AbortError 的普通 Error（不碰 DOMException）", () => {
    const error = createAbortError();
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("AbortError");
    expect(error.message).toBe("Aborted");
  });
});

describe("isAbortError", () => {
  it("认 createAbortError 与 DOMException 两种来源", () => {
    expect(isAbortError(createAbortError())).toBe(true);
    expect(isAbortError(new DOMException("Aborted", "AbortError"))).toBe(true);
  });

  it("非 abort 错误与非对象一律否", () => {
    expect(isAbortError(new Error("boom"))).toBe(false);
    expect(isAbortError(new DOMException("nope", "NotSupportedError"))).toBe(false);
    expect(isAbortError(null)).toBe(false);
    expect(isAbortError("AbortError")).toBe(false);
  });
});
