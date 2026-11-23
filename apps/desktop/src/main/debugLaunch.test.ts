import { describe, expect, it } from "vitest";

import { findDebugLaunchSwitches } from "./debugLaunch";

const EXE = "/Applications/Sigla Testnet.app/Contents/MacOS/Sigla Testnet";

describe("findDebugLaunchSwitches", () => {
  it("正常启动（含深链与 Chromium 自带参数）不命中", () => {
    expect(
      findDebugLaunchSwitches({
        argv: [
          EXE,
          "sigla-testnet://trade/BTC",
          "--allow-file-access-from-files=false",
          "-psn_0_1",
        ],
        env: { HOME: "/Users/x", PATH: "/usr/bin" },
        platform: "darwin",
      }),
    ).toEqual([]);
  });

  it("命中 --remote-debugging-* 与 --inspect* 各形态", () => {
    for (const arg of [
      "--remote-debugging-port=9222",
      "--remote-debugging-pipe",
      "--remote-debugging-address=0.0.0.0",
      "--inspect",
      "--inspect=9229",
      "--inspect-brk",
      "--inspect-brk=0",
      "--inspect-port=9230",
      "--inspect-brk-node",
      "--inspect-wait",
      "--inspect-publish-uid=http",
    ]) {
      expect(findDebugLaunchSwitches({ argv: [EXE, arg], env: {}, platform: "darwin" })).toEqual([
        arg,
      ]);
    }
  });

  it("Chromium 认单横线与大小写变体：同样命中", () => {
    expect(
      findDebugLaunchSwitches({
        argv: [EXE, "-remote-debugging-port=9222", "--Remote-Debugging-Pipe"],
        env: {},
        platform: "darwin",
      }),
    ).toEqual(["-remote-debugging-port=9222", "--Remote-Debugging-Pipe"]);
  });

  it("Windows 另认 `/` 前缀；macOS 上 `/` 开头是路径，不算", () => {
    const argv = [EXE, "/remote-debugging-port=9222"];
    expect(findDebugLaunchSwitches({ argv, env: {}, platform: "win32" })).toEqual([
      "/remote-debugging-port=9222",
    ]);
    expect(findDebugLaunchSwitches({ argv, env: {}, platform: "darwin" })).toEqual([]);
  });

  it("NODE_OPTIONS / ELECTRON_RUN_AS_NODE 出现即命中（空值也算：fuse 已使其无效，出现本身是攻击迹象）", () => {
    expect(
      findDebugLaunchSwitches({
        argv: [EXE],
        env: { NODE_OPTIONS: "--require /tmp/x.js", ELECTRON_RUN_AS_NODE: "" },
        platform: "darwin",
      }),
    ).toEqual(["env:NODE_OPTIONS", "env:ELECTRON_RUN_AS_NODE"]);
  });

  it("相似但不同的参数不误伤", () => {
    expect(
      findDebugLaunchSwitches({
        argv: [EXE, "--inspector-ui", "--remote-debugging", "--no-inspect"],
        env: { NODE_OPTIONS_BACKUP: "x" },
        platform: "darwin",
      }),
    ).toEqual([]);
  });
});
