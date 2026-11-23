// @vitest-environment jsdom
// web 的「最近看过」本机存储（SIGLA-2111）：localStorage、与 mobile 同一份合并语义。
import { beforeEach, describe, expect, it, vi } from "vitest";

import { parseRecentTraders } from "@sigla/unified-search";

const ADDRESS = "0x5117c0a3b4e9d2f1a7c6b5e4d3c2b1a09f8eec09";
const STORAGE_KEY = "sigla:recent-traders";

beforeEach(() => {
  window.localStorage.clear();
  vi.resetModules();
});

describe("recentTradersStore", () => {
  it("记一条最近看过写进 localStorage，匿名地址规范化为小写", async () => {
    const { recordRecentTrader } = await import("./recentTradersStore");
    await recordRecentTrader({
      userId: null,
      address: ADDRESS.toUpperCase(),
      username: null,
      displayName: null,
      leaderboardName: "Whale Fund",
      avatar: null,
    });
    const stored = parseRecentTraders(window.localStorage.getItem(STORAGE_KEY));
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ address: ADDRESS, leaderboardName: "Whale Fund" });
  });

  it("同地址 / userId 去重后只留一条并升级身份", async () => {
    const { recordRecentTrader } = await import("./recentTradersStore");
    await recordRecentTrader({
      userId: null,
      address: ADDRESS,
      username: null,
      displayName: null,
      leaderboardName: "Whale Fund",
      avatar: null,
    });
    await recordRecentTrader({
      userId: "u1",
      address: ADDRESS,
      username: "leo",
      displayName: "Leo",
      leaderboardName: null,
      avatar: { kind: "preset", id: "default" },
    });
    const stored = parseRecentTraders(window.localStorage.getItem(STORAGE_KEY));
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ userId: "u1", username: "leo" });
  });
});
