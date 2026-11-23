import BigNumber from "bignumber.js";

import type { DeploymentEvent } from "../entities/deployment";
import { takeProfitMinimumRejected, takeProfitRetryKey, trailingActivationPassed } from "./exits";
import type { LiveLedger, LiveOrder } from "./ledger";
import type { LivePlannedWrite } from "./planner";
import { breakoutOf, type LiveWriteOutcome } from "./write";

/**
 * 只认实际回执，失败不能把计划数量变成仓位。成交回执的事件按 live_write → fill → trade? 的顺序写，同一次落库编号连续：
 * 实盘手续费结算（`liveFeeSettlements`，SIGLA-2054）靠这个顺序把成交对上回执里的 oid，改顺序要一起改那边。
 */
export function applyLiveReceipt(
  ledger: LiveLedger,
  write: LivePlannedWrite,
  outcome: LiveWriteOutcome,
  time: number,
  observedAt = time,
): DeploymentEvent[] {
  const { request, intentId } = write;
  const events: DeploymentEvent[] = [{ kind: "live_write", time, intentId, request, outcome }];
  switch (outcome.status) {
    case "filled":
    case "partially_filled": {
      if (request.action.kind === "order" && request.action.triggerPx !== undefined) {
        const size = new BigNumber(outcome.filledSize);
        if (!size.isFinite() || !size.gt(0) || size.gt(request.action.size))
          throw new Error("invalid live trigger fill receipt");
        const order = { ...liveOrderOf(write, outcome), awaitingFill: size.toFixed() };
        if (outcome.status === "partially_filled" && request.action.type === "gtc")
          ledger.rest(order);
        else ledger.recordFinishedOrder(order);
      } else {
        const settled = ledger.fill(request, intentId, write.reason, outcome, time);
        events.push({ kind: "fill", time, fill: settled.fill });
        if (settled.trade !== null) events.push({ kind: "trade", time, trade: settled.trade });
      }
      if (
        outcome.status === "partially_filled" ||
        (request.action.kind === "order" &&
          new BigNumber(outcome.filledSize).lt(request.action.size))
      ) {
        events.push({
          kind: "partial_fill",
          time,
          intentId,
          requestedSize: request.action.kind === "order" ? request.action.size : "0",
          filledSize: outcome.filledSize,
        });
      }
      break;
    }
    case "resting":
      ledger.rest(liveOrderOf(write, outcome));
      break;
    case "applied":
      if (request.action.kind === "cancel") ledger.cancelOrders(request.action.oids);
      for (const order of outcome.orders ?? [])
        ledger.rest({ ...order, intentId: write.roles?.[order.role] ?? intentId });
      // 仓位级止盈止损的回执不带 oid（HL 回 waitingForTrigger）：等分钟对账认领（SIGLA-2045）
      if (request.action.kind === "position_tpsl" && (outcome.orders ?? []).length === 0)
        ledger.awaitTpslClaim({ tp: write.roles?.tp ?? null, sl: write.roles?.sl ?? null });
      break;
    case "rejected":
    case "denied":
      if (
        write.takeProfitTier !== undefined &&
        request.action.kind === "order" &&
        takeProfitMinimumRejected(write, outcome)
      ) {
        ledger.delayTakeProfit(
          takeProfitRetryKey(intentId, write.takeProfitTier, request.action.size),
          observedAt,
        );
        break;
      }
      // 追踪止损的激活价已越过（SIG-205）：记下来，下一分钟不带激活价重挂，不当成信号被拒推送
      if (trailingActivationPassed(request.action, outcome)) {
        if (request.action.activationPx !== null)
          ledger.markTrailingActivated(request.action.activationPx);
        break;
      }
      events.push({
        kind: "rejected_signal",
        time,
        intentId,
        reasons: outcome.status === "rejected" ? [outcome.reason] : outcome.reasons,
      });
      break;
    case "unknown":
      events.push({ kind: "live_unknown", time, cloid: outcome.cloid });
      break;
  }
  if (
    (outcome.status === "applied" || outcome.status === "resting") &&
    write.protection !== undefined
  )
    ledger.protect(write.protection.kind, write.protection.signature);
  return events;
}

/**
 * 一笔挂到交易所上的写对应的本部署单子：限价单记下原始数量（交易所上部分成交后，对账据此判断还挂着多少，SIGLA-2045）；
 * 追踪止损的角色是 trailing，只减仓的单是 close，其余是开仓。下单回执与结果不明后查清（SIGLA-2049）共用。
 */
export function liveOrderOf(
  write: LivePlannedWrite,
  placed: { readonly oid: number; readonly cloid: string | null },
): LiveOrder {
  const action = write.request.action;
  const breakout = breakoutOf(write.request);
  return {
    oid: placed.oid,
    cloid: placed.cloid,
    intentId: write.intentId,
    ...(action.kind === "order" ? { size: action.size } : {}),
    ...(write.takeProfitTier === undefined ? {} : { takeProfitTier: write.takeProfitTier }),
    ...(breakout === undefined
      ? {}
      : {
          breakout:
            write.breakoutReplacement === undefined
              ? breakout
              : {
                  ...breakout,
                  barOpenTime: write.breakoutReplacement.barOpenTime,
                  replacesOid: write.breakoutReplacement.oid,
                },
        }),
    role:
      action.kind === "trailing_stop"
        ? "trailing"
        : write.takeProfitTier !== undefined
          ? "tp"
          : action.kind === "order" && action.reduceOnly
            ? "close"
            : "entry",
  };
}
