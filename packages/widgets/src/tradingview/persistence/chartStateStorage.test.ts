// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import type { EntityId, LineToolsAndGroupsState } from "@sigla/charting-library";

import {
  loadChartDrawings,
  loadChartLayout,
  saveChartDrawings,
  saveChartLayout,
} from "./chartStateStorage";

const BTC_DRAWINGS: LineToolsAndGroupsState = {
  symbol: "perp:BTC",
  sources: new Map([
    [
      "trend-line-1" as EntityId,
      {
        id: "trend-line-1" as EntityId,
        ownerSource: "main-series",
        symbol: "perp:BTC",
        state: { points: [{ price: 64_000 }] },
      },
    ],
  ]),
  groups: new Map(),
};

describe("chartStateStorage", () => {
  afterEach(() => {
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  it("reload 后恢复全局 layout", () => {
    const layout = { charts: [{ interval: "15", studies: ["Volume", "RSI"] }] };

    saveChartLayout(layout);

    expect(loadChartLayout()).toEqual(layout);
  });

  it("按完整 ticker 隔离并恢复用户画线", () => {
    saveChartDrawings("perp:BTC", BTC_DRAWINGS);

    expect(loadChartDrawings("perp:BTC")).toEqual(BTC_DRAWINGS);
    expect(loadChartDrawings("perp:ETH")).toBeUndefined();
  });

  it("旧存档中的 native null-state 不阻断用户画线恢复，删除条目保留", () => {
    const sources = new Map(BTC_DRAWINGS.sources);
    sources.set("liq-native" as EntityId, {
      id: "liq-native" as EntityId,
      ownerSource: "main-series",
      state: null,
    });
    sources.set("deleted-user-line" as EntityId, null);
    saveChartDrawings("perp:BTC", { ...BTC_DRAWINGS, sources });

    const restored = loadChartDrawings("perp:BTC");

    expect([...(restored?.sources?.keys() ?? [])]).toEqual(["trend-line-1", "deleted-user-line"]);
    expect(restored?.sources?.get("deleted-user-line" as EntityId)).toBeNull();
    expect(restored?.sources?.get("trend-line-1" as EntityId)).toEqual(
      BTC_DRAWINGS.sources?.get("trend-line-1" as EntityId),
    );
  });

  it("损坏的持久化数据不阻断图表启动", () => {
    window.localStorage.setItem("sigla.chart.layout.v1", "not-json");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    expect(loadChartLayout()).toBeUndefined();
    expect(warn).toHaveBeenCalledOnce();
  });

  it("拒绝 tuple 外形正确但 drawing 或 group 内容损坏的存档", () => {
    window.localStorage.setItem(
      "sigla.chart.drawings.v1.perp%3ABTC",
      JSON.stringify({
        version: 1,
        sources: [["trend-line-1", 1]],
        groups: [["group-1", { id: "group-1" }]],
      }),
    );

    expect(loadChartDrawings("perp:BTC")).toBeUndefined();
  });
});
