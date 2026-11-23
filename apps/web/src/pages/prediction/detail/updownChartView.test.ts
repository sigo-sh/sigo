import { describe, expect, it } from "vitest";

import {
  resolveUpDownChartView,
  resolveUpDownSide,
  upDownMarketSearch,
  withUpDownChartView,
  withUpDownSide,
} from "./updownChartView";

/**
 * 这一层要钉死的**不是**「两个 enum 会不会拼错」，而是那几条只在 URL 边界上成立、坏了没有红灯的规则：
 * ① 非默认值才落 URL；② 每个键恒出现（否则父路由的生参会盖过校验结果，票 07 实测过）；
 * ③ 两个写路径互不擦除对方的键。
 */
describe("upDownMarketSearch", () => {
  it("非法 / 缺失值一律回落默认，且**每个键都仍在返回值里**", () => {
    // 🔴 `toEqual` 不够：它对「键不存在」与「键为 undefined」不作区分，而这两者在 TanStack 里
    // 行为完全不同（省掉键 ⇒ 父路由 `/$locale` 那一层的生参活着穿到组件）。故逐键断言存在性。
    for (const input of [{}, { view: "bogus", side: "sideways" }, undefined, "not-an-object"]) {
      const search = upDownMarketSearch(input);
      expect(Object.keys(search).sort()).toEqual(["side", "view"]);
      expect(search.view).toBeUndefined();
      expect(search.side).toBeUndefined();
    }
  });

  it("只有非默认值落 URL", () => {
    expect(upDownMarketSearch({ view: "prob", side: "down" })).toEqual({
      view: "prob",
      side: "down",
    });
    // 默认值即便被显式写进 URL 也归一成「没这个参」——可分享链接里不留 `?view=price&side=up` 噪音。
    expect(upDownMarketSearch({ view: "price", side: "up" })).toEqual({
      view: undefined,
      side: undefined,
    });
  });

  it("读默认档 = price / up", () => {
    const empty = upDownMarketSearch({});
    expect(resolveUpDownChartView(empty)).toBe("price");
    expect(resolveUpDownSide(empty)).toBe("up");
  });
});

describe("写路径互不擦除", () => {
  it("换视图档保留选侧，换选侧保留视图档", () => {
    const probDown = upDownMarketSearch({ view: "prob", side: "down" });
    // 用户在 Down 侧看 Prob 图 → 切回 Price：选侧不能被顺手抹掉（Addendum 12 的整个动机）。
    expect(withUpDownChartView(probDown, "price")).toEqual({ view: undefined, side: "down" });
    expect(withUpDownSide(probDown, "up")).toEqual({ view: "prob", side: undefined });
  });
});
