/**
 * 屏级需求 context（ADR-0130 决策 1）——壳里「失焦了该少干点活」的唯一真相源。
 *
 * 语义沿用 ADR-0115：展示需求与数据需求是两根轴，sheet 盖满屏幕只停展示、不改数据需求（「盖满」
 * 按实际覆盖判，半高 sheet 不算，ADR-0148），
 * 真正撤订阅的是失焦与 App 进后台。本 context 由 `ScreenDemandBoundary` 写入，
 * 消费方一律经下面的 `useScreenDemand` 读，再把值**显式传进数据 hook 的签名**——
 * 数据 hook 自己不读这份 context，忘了接闸要在 tsc 当场报错（ADR-0130 决策 2）。
 */
import { createContext, use } from "react";

import { ACTIVE_MARKET_DATA_DEMAND, type MarketDataDemand } from "@sigla/shared-kernel";

/** 默认值 = 两样都要：没被边界包住的子树（根部 Chase）照常拿数据。 */
export const ScreenDemandContext = createContext<MarketDataDemand>(ACTIVE_MARKET_DATA_DEMAND);

/**
 * 展示 + 数据两份需求。行情 / 账户 hook 用它，才能做到「被 sheet 盖满只停渲染，不撤订阅」。
 * 撤订阅会让回来时白等一轮重订阅，还把手上的快照打成 stale。
 */
export function useScreenDemand(): MarketDataDemand {
  return use(ScreenDemandContext);
}
