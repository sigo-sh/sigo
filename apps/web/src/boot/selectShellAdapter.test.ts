import { afterEach, describe, expect, it, vi } from "vitest";

// 构建期 define 在单测里由 stubEnv 模拟；每例重新求值模块，拿到该构建目标下的选择结果。
async function selectFor(shell: "web" | "desktop") {
  vi.stubEnv("VITE_SIGLA_SHELL", shell);
  vi.resetModules();
  return (await import("./selectShellAdapter")).selectedShellAdapter;
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("selectedShellAdapter", () => {
  it("web 构建目标配对报 client=web", async () => {
    expect((await selectFor("web")).pairingClient).toBe("web");
  });

  it("desktop 构建目标配对报 client=desktop（server 据此记设备名 Sigla Desktop）", async () => {
    expect((await selectFor("desktop")).pairingClient).toBe("desktop");
  });
});

describe("shellTargetMismatch", () => {
  it("Electron 里跑 web 目标 bundle 报错，并给出正确命令", async () => {
    const { shellTargetMismatch } = await import("./selectShellAdapter");
    expect(shellTargetMismatch("web", true)).toContain("pnpm -F desktop dev:hmr");
    expect(shellTargetMismatch(undefined, true)).toContain("VITE_SIGLA_SHELL=web");
  });

  it("目标与宿主一致不报：桌面目标进 Electron、web 目标进浏览器", async () => {
    const { shellTargetMismatch } = await import("./selectShellAdapter");
    expect(shellTargetMismatch("desktop", true)).toBeNull();
    expect(shellTargetMismatch("web", false)).toBeNull();
  });
});
