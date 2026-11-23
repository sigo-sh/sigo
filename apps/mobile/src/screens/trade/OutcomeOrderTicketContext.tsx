// Outcome order ticket 的挂载点 + context（盘口回填、结果 / 侧选择、下单表单共用 ⇒ 住区块根）。
//
// 草稿是进程内唯一一份（内核 `outcomeOrderTicketState`），市场 / 账户 / 网络的身份接管归
// `useOutcomeOrderTicket` 的 runtime 身份；本 Provider 只补一件事：路由身份（结果 + 侧）变了，
// 清空价量并把草稿的 Yes/No 侧对齐到路由侧（同 web `OutcomeOrderTicketProvider`）；
// 详情页「买入」投递的方向意图（`outcomeTradeEntry`）在本 Provider 认领，草稿方向对齐 buy。
import { createContext, useContext, useEffect, useRef, type ReactNode } from "react";

import {
  useOutcomeOrderTicket,
  type ActiveOutcomeMarket,
  type OutcomeOrderTicketController,
} from "@sigla/outcome";
import { useUserFees } from "@sigla/perps";
import type { Address } from "@sigla/shared-kernel";

import {
  claimPendingOutcomeDirection,
  usePendingOutcomeDirection,
} from "../../platform/market-picker/outcomeTradeIntent";
import { useScreenDemand } from "../../platform/navigation/screenDemandContext";

const OutcomeOrderTicketContext = createContext<OutcomeOrderTicketController | null>(null);

export function OutcomeOrderTicketProvider({
  market,
  address,
  children,
}: {
  readonly market: ActiveOutcomeMarket;
  readonly address: Address | undefined;
  readonly children: ReactNode;
}) {
  const demand = useScreenDemand();
  // HL `userFees` 的现货两档喂给票据；票据按方向折算出 outcome 本单适用费率（SIGLA-1383）。
  const fees = useUserFees(address, demand).data;
  const ticket = useOutcomeOrderTicket({
    market: market.outcomeMarket,
    address,
    demand,
    ...(fees?.spotTakerRate === undefined && fees?.spotMakerRate === undefined
      ? {}
      : {
          feeRates: {
            ...(fees.spotTakerRate === undefined ? {} : { takerRate: fees.spotTakerRate }),
            ...(fees.spotMakerRate === undefined ? {} : { makerRate: fees.spotMakerRate }),
          },
        }),
  });
  const routeKey = `${market.outcomeMarket.outcomeId}:${market.side}`;
  const lastRouteKey = useRef<string | null>(null);
  const routeSide = market.side;
  const pendingDirection = usePendingOutcomeDirection();

  // 同样只在显示时落：市场选择 sheet 盖住交易屏时换市场，此刻 runtime 非 live，dispatch 被固定答复吞掉；
  // 若先记下 routeKey，恢复显示后不再重放，票据侧停在旧市场的侧而屏上高亮的是新路由侧。
  useEffect(() => {
    if (!demand.display || lastRouteKey.current === routeKey) return;
    lastRouteKey.current = routeKey;
    ticket.dispatch({ type: "clearAfterSubmit" });
    ticket.dispatch({ type: "chooseOutcomeSide", outcomeSide: routeSide });
  }, [routeKey, routeSide, ticket, demand.display]);

  // 排在路由身份接管之后：同一提交里「换市场 + 带方向」时先清草稿、再落方向。
  // 只有在显示的交易屏才认领：被遮挡 / 后台挂载的实例（display=false）其 runtime 不是编辑器持有者，
  // dispatch 会被固定答复吞掉，先认领了意图就让真正在显示的表单落空。
  useEffect(() => {
    if (pendingDirection === null || !demand.display) return;
    const direction = claimPendingOutcomeDirection(market.slug);
    if (direction !== null) ticket.dispatch({ type: "chooseSide", side: direction });
  }, [pendingDirection, market.slug, ticket, demand.display]);

  return <OutcomeOrderTicketContext value={ticket}>{children}</OutcomeOrderTicketContext>;
}

export function useOutcomeOrderTicketContext(): OutcomeOrderTicketController {
  const ticket = useContext(OutcomeOrderTicketContext);
  if (ticket === null) throw new Error("Outcome order ticket provider is missing");
  return ticket;
}
