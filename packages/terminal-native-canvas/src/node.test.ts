import { describe, expect, it } from "vitest";

import { loadNativeCanvas } from "./node.ts";

const ROOT = "/pkg";
const BUILT = "/pkg/dist/native/darwin-arm64/native-canvas.node";

function fakeNative(supported: boolean) {
  return {
    nativeCanvasSupported: () => supported,
    nativeCanvasUptime: () => 1,
    NativeCanvas: function NativeCanvas() {},
  };
}

describe("loadNativeCanvas", () => {
  it("非 macOS 直接不可用，不碰文件", () => {
    const result = loadNativeCanvas({
      root: ROOT,
      platform: "linux",
      arch: "x64",
      exists: () => {
        throw new Error("不该查文件");
      },
    });
    expect(result).toEqual({ kind: "unavailable", reason: "原生画布只支持 macOS（当前 linux）" });
  });

  it("没有本地构建时不可用并提示怎么编", () => {
    const result = loadNativeCanvas({
      root: ROOT,
      platform: "darwin",
      arch: "arm64",
      exists: () => false,
    });
    expect(result.kind).toBe("unavailable");
    expect(result.kind === "unavailable" && result.reason).toContain("pnpm build");
  });

  it("导出缺了 NativeCanvas 时不可用", () => {
    const result = loadNativeCanvas({
      root: ROOT,
      platform: "darwin",
      arch: "arm64",
      exists: (path) => path === BUILT,
      require: () => ({ nativeCanvasSupported: () => true, nativeCanvasUptime: () => 1 }),
    });
    expect(result.kind).toBe("unavailable");
  });

  it("系统太旧（没有 NSView.displayLink）时不可用", () => {
    const result = loadNativeCanvas({
      root: ROOT,
      platform: "darwin",
      arch: "arm64",
      exists: (path) => path === BUILT,
      require: () => fakeNative(false),
    });
    expect(result).toEqual({ kind: "unavailable", reason: "需要 macOS 14 或更新" });
  });

  it("本地构建可用时加载", () => {
    const result = loadNativeCanvas({
      root: ROOT,
      platform: "darwin",
      arch: "arm64",
      exists: (path) => path === BUILT,
      require: () => fakeNative(true),
    });
    expect(result.kind === "loaded" && result.path).toBe(BUILT);
  });
});
