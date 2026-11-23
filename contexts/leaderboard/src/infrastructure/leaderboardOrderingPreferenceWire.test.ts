import { describe, expect, it } from "vitest";

import {
  parseLeaderboardOrderingPreference,
  serializeLeaderboardOrderingPreference,
} from "./leaderboardOrderingPreferenceWire";

describe("leaderboard ordering preference wire", () => {
  it("用 Sigla version 序列化并可原样解析回 ordering", () => {
    const serialized = serializeLeaderboardOrderingPreference({ key: "volume", direction: "asc" });

    expect(serialized).toBe('{"version":1,"key":"volume","direction":"asc"}');
    expect(parseLeaderboardOrderingPreference(serialized)).toEqual({
      key: "volume",
      direction: "asc",
    });
  });

  it.each([
    ["缺失", null],
    ["损坏 JSON", "{"],
    ["非对象", "1"],
    ["旧版本", '{"version":0,"key":"pnl","direction":"asc"}'],
    ["未知 key", '{"version":1,"key":"vlm","direction":"asc"}'],
    ["未知 direction", '{"version":1,"key":"pnl","direction":"sideways"}'],
  ])("%s preference 回退 PNL 降序", (_name, stored) => {
    expect(parseLeaderboardOrderingPreference(stored)).toEqual({
      key: "pnl",
      direction: "desc",
    });
  });
});
