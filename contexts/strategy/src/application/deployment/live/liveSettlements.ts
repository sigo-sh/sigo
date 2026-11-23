import {
  LIVE_SETTLEMENT_EVENT_KINDS,
  liveFeeSettlements,
  type FillSettlement,
  type LiveFeeSettlements,
} from "../../../domain/calculators/liveFeeSettlement";
import type { Deployment, DeploymentEvent } from "../../../domain/entities/deployment";
import type { ClosedTrade } from "../../../domain/ledger/records";
import type { DeploymentRepository } from "../../ports";

// 实盘部署页的逐笔数字按 HL 实收（SIGLA-2054 / 2053，spec §11.5）：回执记下的成交手续费是暂记数，对账补上实收后，成交、平仓
// 交易与运行表现统计都按实收展示。两壳拿到的成交与交易已经换好，只按 `settlement` 标暂记与部分成交。规则在
// `domain/calculators/liveFeeSettlement.ts`，这里只取数和换数。

type FillEvent = Extract<DeploymentEvent, { kind: "fill" }>;

/** 部署页展示的事件：实盘回执成交与平仓交易已换成 HL 实收；回执成交另带结算状态（暂记、部分成交）。 */
export type SettledDeploymentEvent =
  | Exclude<DeploymentEvent, { kind: "fill" }>
  | (FillEvent & { readonly settlement?: FillSettlement });

/** 实盘部署的回执成交按 HL 实收结算；模拟部署没有回执，为 null。 */
export function liveSettlementsOf(
  deployments: DeploymentRepository,
  deployment: Deployment,
): LiveFeeSettlements | null {
  if (deployment.mode !== "live") return null;
  return liveFeeSettlements(
    deployments.storedEventsOfKinds(deployment.id, LIVE_SETTLEMENT_EVENT_KINDS),
  );
}

/** 第 `seq` 条事件换成展示用的数字；没有结算（模拟部署、交易所上触发的成交）原样返回。 */
export function settledEvent(
  event: DeploymentEvent,
  seq: number,
  settlements: LiveFeeSettlements | null,
): SettledDeploymentEvent {
  if (event.kind === "fill") {
    const settled = settlements?.fills.get(seq);
    if (settled === undefined) return event;
    const { hlFee, builderFee, ...settlement } = settled;
    return { ...event, fill: { ...event.fill, hlFee, builderFee }, settlement };
  }
  if (event.kind === "trade") {
    const settled = settlements?.trades.get(seq);
    return settled === undefined ? event : { ...event, trade: { ...event.trade, ...settled } };
  }
  return event;
}

/** 部署的全部平仓交易（按发生先后）；实盘的平仓回执按 HL 实收修正手续费与净盈亏。 */
export function settledTradesOf(
  deployments: DeploymentRepository,
  deployment: Deployment,
): ClosedTrade[] {
  const live = deployment.mode === "live";
  const stored = deployments.storedEventsOfKinds(
    deployment.id,
    live ? LIVE_SETTLEMENT_EVENT_KINDS : ["trade"],
  );
  const settlements = live ? liveFeeSettlements(stored) : null;
  return stored.flatMap(({ seq, event }) => {
    const shown = settledEvent(event, seq, settlements);
    return shown.kind === "trade" ? [shown.trade] : [];
  });
}
