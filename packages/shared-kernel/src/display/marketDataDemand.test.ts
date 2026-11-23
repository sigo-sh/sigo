import { describe, expect, it } from "vitest";

import {
  ACTIVE_MARKET_DATA_DEMAND,
  DATA_ONLY_MARKET_DATA_DEMAND,
  dataOnlyDemand,
  demandQueryGates,
  IDLE_MARKET_DATA_DEMAND,
} from "./marketDataDemand";

describe("demandQueryGates", () => {
  it("要数据要渲染：observer 启用，且不限制通知字段", () => {
    expect(demandQueryGates(ACTIVE_MARKET_DATA_DEMAND, true)).toEqual({
      enabled: true,
      notifyOnChangeProps: undefined,
    });
  });

  it("要数据不要渲染（被 sheet 盖住）：取数照旧，通知面收成空集", () => {
    expect(demandQueryGates(DATA_ONLY_MARKET_DATA_DEMAND, true)).toEqual({
      enabled: true,
      notifyOnChangeProps: [],
    });
  });

  it("两样都不要（失焦 / 进后台）：observer 停用 ⇒ 轮询与重取一并停，但仍挂在 cache 上不被 gc", () => {
    expect(demandQueryGates(IDLE_MARKET_DATA_DEMAND, true)).toEqual({
      enabled: false,
      notifyOnChangeProps: [],
    });
  });

  it("调用方自己的启用条件与数据需求取「与」：缺前提时即使在焦点上也不取", () => {
    expect(demandQueryGates(ACTIVE_MARKET_DATA_DEMAND, false).enabled).toBe(false);
    expect(demandQueryGates(IDLE_MARKET_DATA_DEMAND, true).enabled).toBe(false);
    expect(demandQueryGates(DATA_ONLY_MARKET_DATA_DEMAND, true).enabled).toBe(true);
  });
});

describe("三档常量", () => {
  it("身份恒定——`useEffect` 依赖按身份比，每次新建对象会反复接线", () => {
    expect(ACTIVE_MARKET_DATA_DEMAND).toBe(ACTIVE_MARKET_DATA_DEMAND);
    expect(DATA_ONLY_MARKET_DATA_DEMAND).not.toBe(ACTIVE_MARKET_DATA_DEMAND);
    expect(IDLE_MARKET_DATA_DEMAND).not.toBe(DATA_ONLY_MARKET_DATA_DEMAND);
  });

  it("`data` 是订阅轴、`display` 是渲染轴，两轴不得压成一个布尔", () => {
    expect(DATA_ONLY_MARKET_DATA_DEMAND).toEqual({ display: false, data: true });
    expect(IDLE_MARKET_DATA_DEMAND).toEqual({ display: false, data: false });
  });
});

describe("dataOnlyDemand", () => {
  it("去掉展示、保留数据轴，返回的是身份稳定的模块常量", () => {
    expect(dataOnlyDemand(ACTIVE_MARKET_DATA_DEMAND)).toBe(DATA_ONLY_MARKET_DATA_DEMAND);
    expect(dataOnlyDemand(DATA_ONLY_MARKET_DATA_DEMAND)).toBe(DATA_ONLY_MARKET_DATA_DEMAND);
    expect(dataOnlyDemand(IDLE_MARKET_DATA_DEMAND)).toBe(IDLE_MARKET_DATA_DEMAND);
  });
});
