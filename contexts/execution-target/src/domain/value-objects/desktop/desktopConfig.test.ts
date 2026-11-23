import { describe, expect, it } from "vitest";

import {
  appVersionAllowed,
  DEFAULT_DESKTOP_CONFIG,
  DESKTOP_CAPABILITIES,
  desktopConfigOf,
} from "./desktopConfig";

describe("desktopConfigOf（KV BOT_CONFIG.desktop，规格 §11）", () => {
  it("缺键放行：KV 里没有 desktop → 全部缺省（开、10 台、不停用、不限版本）", () => {
    expect(desktopConfigOf(null)).toEqual(DEFAULT_DESKTOP_CONFIG);
    expect(DEFAULT_DESKTOP_CONFIG).toMatchObject({
      enabled: true,
      maxNodesPerOwner: 10,
      disabledCapabilities: [],
      minAppVersion: { kind: "none" },
      nodeConcurrency: 2,
      nodeRoutineConcurrency: 1,
      financeSites: [],
    });
  });

  it("读失败 / 形状不对 fail-closed：急停、四类全停、拒绝一切版本", () => {
    for (const raw of [undefined, "on", 1, [], { v: 2, enabled: true }, { enabled: true }]) {
      const config = desktopConfigOf(raw);
      expect(config.enabled).toBe(false);
      expect(config.disabledCapabilities).toEqual(DESKTOP_CAPABILITIES);
      expect(appVersionAllowed(config.minAppVersion, "99.0.0")).toBe(false);
    }
  });

  it("外壳对、各键缺省：放行", () => {
    expect(desktopConfigOf({ v: 1 })).toEqual(DEFAULT_DESKTOP_CONFIG);
  });

  it("各键取值生效", () => {
    expect(
      desktopConfigOf({
        v: 1,
        enabled: false,
        maxNodesPerOwner: 3,
        disabledCapabilities: ["shell"],
        minAppVersion: "1.4.0",
        nodeConcurrency: 4,
        nodeRoutineConcurrency: 0,
        financeSites: [" HTTPS://WWW.Extra-Bank.test/x ", 7, ""],
      }),
    ).toEqual({
      enabled: false,
      maxNodesPerOwner: 3,
      disabledCapabilities: ["shell"],
      minAppVersion: { kind: "min", version: "1.4.0" },
      nodeConcurrency: 4,
      nodeRoutineConcurrency: 0,
      financeSites: ["extra-bank.test"],
    });
  });

  it("单键坏只按该键的「失败时」取值，不连坐别的键", () => {
    expect(desktopConfigOf({ v: 1, enabled: "yes", maxNodesPerOwner: 3 })).toMatchObject({
      enabled: false,
      maxNodesPerOwner: 3,
    });
    expect(desktopConfigOf({ v: 1, maxNodesPerOwner: 0 }).maxNodesPerOwner).toBe(10);
    expect(
      desktopConfigOf({ v: 1, disabledCapabilities: ["printer"] }).disabledCapabilities,
    ).toEqual(DESKTOP_CAPABILITIES);
    expect(desktopConfigOf({ v: 1, minAppVersion: "latest" }).minAppVersion).toEqual({
      kind: "reject_all",
    });
    expect(desktopConfigOf({ v: 1, nodeConcurrency: 99 }).nodeConcurrency).toBe(2);
    // 名单坏值不连坐：不追加（底线照旧由执行器 / 扩展判）
    expect(desktopConfigOf({ v: 1, financeSites: "binance.com" }).financeSites).toEqual([]);
    expect(desktopConfigOf({ v: 1, disabledCapabilities: ["shell"] })).toMatchObject({
      financeSites: [],
      disabledCapabilities: ["shell"],
    });
  });
});

describe("appVersionAllowed", () => {
  const min = { kind: "min", version: "1.4.2" } as const;
  it("按 major.minor.patch 数值比较，预发布后缀不参与", () => {
    expect(appVersionAllowed(min, "1.4.2")).toBe(true);
    expect(appVersionAllowed(min, "1.10.0")).toBe(true);
    expect(appVersionAllowed(min, "2.0.0-beta.1")).toBe(true);
    expect(appVersionAllowed(min, "1.4.1")).toBe(false);
    expect(appVersionAllowed(min, "0.9.9")).toBe(false);
  });
  it("没设下限放行一切；设了下限时认不出的版本串拒", () => {
    expect(appVersionAllowed({ kind: "none" }, "garbage")).toBe(true);
    expect(appVersionAllowed(min, "garbage")).toBe(false);
    expect(appVersionAllowed({ kind: "reject_all" }, "9.9.9")).toBe(false);
  });
});
