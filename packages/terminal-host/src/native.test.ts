import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { readPin } from "../scripts/toolchain.ts";
import { loadTerminalHost } from "./native.ts";

// 期望的 Ghostty 提交与版本取自 ghostty.json 与锁定提交的 build.zig.zon（字面量，不由被测代码推导）。
const PINNED_COMMIT = "1e5cdb865807abc990181efb8ebfa9122955cce2";
const info = {
  version: "0.1.0",
  searchExtensionSha256: readPin().searchExtensionSha256,
  ghostty: {
    version: "1.3.2-dev",
    commit: PINNED_COMMIT,
    libVersion: "0.1.0-dev",
    optimize: "ReleaseFast",
  },
};

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** 一个包根目录：按需放本地构建（dist/native）与预编译包（prebuilds）。 */
function packageRoot(files: { build?: boolean; prebuilt?: boolean }) {
  const root = mkdtempSync(join(tmpdir(), "terminal-host-"));
  roots.push(root);
  const place = (dir: string) => {
    mkdirSync(join(root, dir, "darwin-arm64"), { recursive: true });
    writeFileSync(join(root, dir, "darwin-arm64", "terminal-host.node"), "");
  };
  if (files.build) place("dist/native");
  if (files.prebuilt) place("prebuilds");
  return root;
}

/** 替身差分器类：带 SIGO-186 的键鼠编码方法（缺了按旧模块处理）。 */
function currentDiffer() {
  function ScreenDiffer() {}
  ScreenDiffer.prototype.encodeKey = () => new Uint8Array();
  ScreenDiffer.prototype.encodeMouse = () => new Uint8Array();
  ScreenDiffer.prototype.enableExtras = () => undefined;
  return ScreenDiffer;
}

/** 替身 require：记下加载了哪个文件，返回给定的原生导出。 */
function fakeRequire(
  exports: unknown = {
    hostInfo: () => ({ ...info, protocol: 2 }),
    observeTerminal: () => ({ close() {} }),
    ScreenDiffer: currentDiffer(),
  },
) {
  const loaded: string[] = [];
  return {
    loaded,
    require: (path: string) => {
      loaded.push(path);
      return exports;
    },
  };
}

describe("加载终端 Host 原生模块", () => {
  it("v1 原生模块即使有旧键鼠能力也不能作为 v2 Host 打开", () => {
    const root = packageRoot({ prebuilt: true });
    const old = fakeRequire({
      hostInfo: () => info,
      observeTerminal: () => ({ close() {} }),
      ScreenDiffer: currentDiffer(),
    });
    for (const env of [{}, { SIGO_TERMINAL_HOST_NATIVE: "/opt/v1-host.node" }]) {
      const host = loadTerminalHost({ root, target: "darwin-arm64", env, ...old });
      expect(host.kind).toBe("unavailable");
      expect(host.kind === "unavailable" && host.reason).toContain("原生模块协议版本不匹配");
    }
  });

  it("没有本地构建时用本平台的预编译包", () => {
    const root = packageRoot({ prebuilt: true });
    const native = fakeRequire();
    const host = loadTerminalHost({ root, target: "darwin-arm64", env: {}, ...native });
    expect(host).toMatchObject({ kind: "loaded", source: "prebuilt", info });
    expect(native.loaded).toEqual([join(root, "prebuilds/darwin-arm64/terminal-host.node")]);
  });

  it("本地构建和指定 addon 也核对扩展身份，缺少扩展的旧 v2 保留", () => {
    const root = packageRoot({ build: true });
    for (const env of [{}, { SIGO_TERMINAL_HOST_NATIVE: "/opt/v2-host.node" }]) {
      const wrong = fakeRequire({
        hostInfo: () => ({ ...info, searchExtensionSha256: "0".repeat(64), protocol: 2 }),
        observeTerminal: () => ({ close() {} }),
        ScreenDiffer: currentDiffer(),
      });
      const legacy = fakeRequire({
        hostInfo: () => ({ version: info.version, ghostty: info.ghostty, protocol: 2 }),
        observeTerminal: () => ({ close() {} }),
        ScreenDiffer: currentDiffer(),
      });
      expect(loadTerminalHost({ root, target: "darwin-arm64", env, ...wrong })).toMatchObject({
        kind: "unavailable",
        reason: expect.stringContaining("搜索扩展身份与锁定值不符"),
      });
      const loaded = loadTerminalHost({ root, target: "darwin-arm64", env, ...legacy });
      expect(loaded.kind).toBe("loaded");
      expect(loaded.kind === "loaded" && loaded.info.searchExtensionSha256).toBeUndefined();
    }
  });

  it("同 Ghostty 提交的旧预编译 addon 缺少搜索扩展身份时拒绝复用", () => {
    const root = packageRoot({ prebuilt: true });
    const native = fakeRequire({
      hostInfo: () => ({ version: info.version, ghostty: info.ghostty, protocol: 2 }),
      observeTerminal: () => ({ close() {} }),
      ScreenDiffer: currentDiffer(),
    });
    const host = loadTerminalHost({ root, target: "darwin-arm64", env: {}, ...native });
    expect(host.kind).toBe("unavailable");
    expect(host.kind === "unavailable" && host.reason).toContain("搜索扩展身份");
  });

  it("本地构建（装了 Zig）优先于预编译包", () => {
    const root = packageRoot({ build: true, prebuilt: true });
    const native = fakeRequire();
    const host = loadTerminalHost({ root, target: "darwin-arm64", env: {}, ...native });
    expect(host).toMatchObject({ kind: "loaded", source: "build" });
    expect(native.loaded).toEqual([join(root, "dist/native/darwin-arm64/terminal-host.node")]);
  });

  it("SIGO_TERMINAL_HOST_NATIVE 指定的文件优先", () => {
    const root = packageRoot({ build: true, prebuilt: true });
    const native = fakeRequire();
    const host = loadTerminalHost({
      root,
      target: "darwin-arm64",
      env: { SIGO_TERMINAL_HOST_NATIVE: "/opt/host.node" },
      ...native,
    });
    expect(host).toMatchObject({ kind: "loaded", source: "env" });
    expect(native.loaded).toEqual(["/opt/host.node"]);
  });

  it("本平台既没有预编译包也没有本地构建时不可用，原因写明平台", () => {
    const root = packageRoot({ prebuilt: true });
    const native = fakeRequire();
    const host = loadTerminalHost({ root, target: "linux-x64", env: {}, ...native });
    expect(host.kind).toBe("unavailable");
    expect(host.kind === "unavailable" && host.reason).toContain("linux-x64");
    expect(native.loaded).toEqual([]);
  });

  it("原生模块加载失败或报出的版本不合规时不可用", () => {
    const root = packageRoot({ prebuilt: true });
    const broken = loadTerminalHost({
      root,
      target: "darwin-arm64",
      env: {},
      require: () => {
        throw new Error("dlopen failed");
      },
    });
    expect(broken).toMatchObject({ kind: "unavailable" });
    expect(broken.kind === "unavailable" && broken.reason).toContain("dlopen failed");

    const malformed = loadTerminalHost({
      root,
      target: "darwin-arm64",
      env: {},
      ...fakeRequire({ hostInfo: () => ({ version: "0.1.0" }) }),
    });
    expect(malformed).toMatchObject({ kind: "unavailable" });

    // SIGO-178 的旧模块只有 hostInfo：缺订阅能力也算不可用。
    const outdated = loadTerminalHost({
      root,
      target: "darwin-arm64",
      env: {},
      ...fakeRequire({ hostInfo: () => info }),
    });
    expect(outdated).toMatchObject({ kind: "unavailable" });
    expect(outdated.kind === "unavailable" && outdated.reason).toContain("observeTerminal");

    // SIGO-186 之前的模块不会编码按键：同样不可用（渲染端已不再自己编码）。
    const noEncoder = loadTerminalHost({
      root,
      target: "darwin-arm64",
      env: {},
      ...fakeRequire({
        hostInfo: () => info,
        observeTerminal: () => ({ close() {} }),
        ScreenDiffer: function ScreenDiffer() {},
      }),
    });
    expect(noEncoder.kind === "unavailable" && noEncoder.reason).toContain("键鼠编码");
  });
});

describe("本平台真实的原生模块", () => {
  const host = loadTerminalHost();
  // 本地构建或预编译包至少有一个时必须加载成功；CI 一律要求（CI 装了 Zig，构建产出本地模块）。
  const required = host.kind === "loaded" || process.env.CI !== undefined;

  it.runIf(required)("报出锁定的 Ghostty 提交，libghostty-vt 按 ReleaseFast 编译", () => {
    expect(host).toMatchObject({
      kind: "loaded",
      info: {
        searchExtensionSha256: readPin().searchExtensionSha256,
        ghostty: { commit: PINNED_COMMIT, version: "1.3.2-dev", optimize: "ReleaseFast" },
      },
    });
  });
});
