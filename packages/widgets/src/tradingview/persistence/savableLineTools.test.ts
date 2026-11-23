import { describe, expect, it, vi } from "vitest";

import type {
  EntityId,
  IChartWidgetApi,
  LineToolsAndGroupsState,
  LineToolState,
} from "@sigla/charting-library";

import { filterSavableLineTools } from "./savableLineTools";

function entityId(value: string): EntityId {
  return value as EntityId;
}

function lineTool(id: string): LineToolState {
  return { id, ownerSource: "mainSeries", state: {} } as unknown as LineToolState;
}

describe("filterSavableLineTools", () => {
  it("剔除我方注入的不可保存 drawing（快捷下单辅助线），保留用户画线", () => {
    const chart = {
      getShapeById: vi.fn((id: string) => ({
        isSavingEnabled: () => id === "user-trend-line",
      })),
    };
    const state: LineToolsAndGroupsState = {
      sources: new Map([
        [entityId("user-trend-line"), lineTool("user-trend-line")],
        [entityId("quick-order-line"), lineTool("quick-order-line")],
      ]),
      groups: new Map(),
    };

    const filtered = filterSavableLineTools(chart as unknown as IChartWidgetApi, state);

    expect([...(filtered.sources?.keys() ?? [])]).toEqual(["user-trend-line"]);
    expect(filtered.groups).toBe(state.groups);
    // 原状态不被就地改写（vendor 仍持有它）。
    expect(state.sources?.size).toBe(2);
  });

  it("原生交易投影 state=null 不落盘，合法删除条目与用户 drawing 保留", () => {
    const chart = {
      getShapeById: vi.fn((id: string) => ({ isSavingEnabled: () => id !== "deleted-user-line" })),
    };
    const state: LineToolsAndGroupsState = {
      sources: new Map([
        [entityId("liq-native"), { ...lineTool("liq-native"), state: null }],
        [entityId("deleted-user-line"), null],
        [entityId("user-trend-line"), lineTool("user-trend-line")],
      ]),
      groups: new Map(),
    };

    const filtered = filterSavableLineTools(chart as unknown as IChartWidgetApi, state);

    expect([...(filtered.sources?.entries() ?? [])]).toEqual([
      ["deleted-user-line", null],
      ["user-trend-line", lineTool("user-trend-line")],
    ]);
    expect(chart.getShapeById).not.toHaveBeenCalledWith("deleted-user-line");
    expect(state.sources?.size).toBe(3);
  });

  it("vendor 读不到该 drawing 时保守保留（宁可多存也不丢用户画线）", () => {
    const chart = {
      getShapeById: vi.fn(() => {
        throw new Error("no such entity");
      }),
    };
    const state: LineToolsAndGroupsState = {
      sources: new Map([[entityId("user-trend-line"), lineTool("user-trend-line")]]),
      groups: new Map(),
    };

    const filtered = filterSavableLineTools(chart as unknown as IChartWidgetApi, state);

    expect([...(filtered.sources?.keys() ?? [])]).toEqual(["user-trend-line"]);
  });

  it("sources 为 null 时原样返回", () => {
    const chart = { getShapeById: vi.fn() };
    const state: LineToolsAndGroupsState = { sources: null, groups: new Map() };

    expect(filterSavableLineTools(chart as unknown as IChartWidgetApi, state)).toBe(state);
  });
});
