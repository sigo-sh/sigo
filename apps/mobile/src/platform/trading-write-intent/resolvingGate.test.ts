import { describe, expect, it } from "vitest";

import { shouldSurfaceResolvingError } from "./resolvingGate";

describe("shouldSurfaceResolvingError", () => {
  it("只有 Resolving 且带错误才出提示 + 重试", () => {
    const error = new Error("keychain locked");
    expect(shouldSurfaceResolvingError("Resolving", error)).toBe(true);
    expect(shouldSurfaceResolvingError("Resolving", null)).toBe(false);
    expect(shouldSurfaceResolvingError("NeedsEnableTrading", error)).toBe(false);
    expect(shouldSurfaceResolvingError("Ready", error)).toBe(false);
  });

  it("缺 agent（NeedsEnableTrading）即使链上复核报错也不走密钥 toast", () => {
    const infoError = new Error("info down");
    expect(shouldSurfaceResolvingError("NeedsEnableTrading", infoError)).toBe(false);
    expect(shouldSurfaceResolvingError("NotReady", infoError)).toBe(false);
  });
});
