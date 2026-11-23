// 交易页 Strategy 面的 Chase 读装配：perps 与 spot 两条 runner 的会话合并、只留运行中的。
// Chase 无服务端列表（ADR-0103），会话只活在根部常驻 runner（MobileChaseRuntime）——与 web
// `ChaseView` 同源；「策略」是账户级，两个面板读同一份，不按市场类型拆（5 单上限本就全局合计）。
import {
  useChaseOrderRows,
  useChaseSessions,
  type ChaseOrder,
  type PerpMarket,
} from "@sigla/perps";
import { useSpotChaseSessions, type SpotMarket } from "@sigla/spot";
import type { ChaseSession } from "@sigla/trading-kernel";

export interface ActiveChase {
  readonly session: ChaseSession<PerpMarket | SpotMarket>;
  readonly order: ChaseOrder;
}

export function useActiveChases(): ReadonlyArray<ActiveChase> {
  const sessions: ReadonlyArray<ChaseSession<PerpMarket | SpotMarket>> = [
    ...useChaseSessions(),
    ...useSpotChaseSessions(),
  ];
  return useChaseOrderRows(sessions).filter(({ order }) => order.isActive);
}
