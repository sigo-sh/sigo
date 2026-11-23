import { afterEach, describe, expect, it, vi } from "vitest";

import { reportBoundaryError } from "./reportBoundaryError";

const mocks = vi.hoisted(() => ({ report: vi.fn() }));
vi.mock("../observability/sentry", () => ({ reportMobileBoundaryError: mocks.report }));

describe("reportBoundaryError", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    mocks.report.mockClear();
  });

  it("__DEV__ 为 true 时打一条带 scope 前缀的 console.error，并照常上报", () => {
    vi.stubGlobal("__DEV__", true);
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const error = new Error("boom");
    reportBoundaryError("test-scope")(error, { componentStack: "at X" });

    expect(consoleError).toHaveBeenCalledWith("[ErrorBoundary:test-scope]", error, "at X");
    expect(mocks.report).toHaveBeenCalledWith(error, "test-scope");
    consoleError.mockRestore();
  });

  it("__DEV__ 为 false 时不打日志，但仍上报（release 包的真上报路径）", () => {
    vi.stubGlobal("__DEV__", false);
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const error = new Error("boom");
    reportBoundaryError("test-scope")(error, { componentStack: null });

    expect(consoleError).not.toHaveBeenCalled();
    expect(mocks.report).toHaveBeenCalledWith(error, "test-scope");
    consoleError.mockRestore();
  });
});
