import { MAX_CONSECUTIVE_ERRORS } from "../deployment/lifecycle";
import type { DeploymentEvent, PauseReason } from "../entities/deployment";
import { isLiveOrderActive, type LiveAccountFill, type LiveOrderStatus } from "./account";
import type { DelegationHealth } from "./delegation";
import type { LiveLedger } from "./ledger";
import type { LivePlannedWrite } from "./planner";
import { liveOrderOf } from "./receipts";
import { settleKnownFills } from "./reconcile";
import type { LiveState, LiveUnknownWrite } from "./state";
import { BREAKOUT_UNAVAILABLE, type LiveWriteOutcome } from "./write";

/** 收盘下单连续被拒几次就暂停（spec §11.6）。 */
export const MAX_CONSECUTIVE_REJECTIONS = 3;

// 实盘出状况（SIGLA-2049，spec §11.6）：收盘下单连续被拒、下单结果不明。连续出错同模拟（`MAX_CONSECUTIVE_ERRORS`）。

/**
 * HL 不认识这个 cloid 时，发出去多久之后才算没到 HL。Bot 回「结果不明」时那笔请求可能还在路上（Bot 那边超时不等于 HL 没收到）；
 * `orderStatus` 多久能看到刚下的单，文档没写，这里按保守口径等一分钟，staging testnet 链路验收（SIGLA-2046）时实测。
 */
const MISSING_AFTER_MS = 60_000;

/**
 * Bot 报「委托正在轮换」时的拒因（SIGLA-2041）：续签已交 HL、链上还没确认，旧 key 签不了单。是短暂窗口，不算被拒。
 */
export const DELEGATION_ROTATING_DENIAL = "delegation_rotating";

/** 被拒但不算连拒的原因：委托轮换中（短暂窗口），所有者刚拉下 kill switch（接着就会按它暂停，SIGLA-2051）。 */
const UNCOUNTED_DENIALS: ReadonlySet<string> = new Set([DELEGATION_ROTATING_DENIAL, "kill_switch"]);

export function isBreakoutUnavailable(outcome: LiveWriteOutcome): boolean {
  return outcome.status === "rejected"
    ? outcome.reason === BREAKOUT_UNAVAILABLE
    : outcome.status === "denied" &&
        outcome.reasons.length === 1 &&
        outcome.reasons[0] === BREAKOUT_UNAVAILABLE;
}

/**
 * 收盘发出的一笔写之后的连续被拒次数：风控闸拒或 HL 拒 +1，被接受（成交、挂上、撤单 / 挂离场单成功）清零；结果不明另行
 * 暂停，不改计数；委托轮换中、kill switch 刚拉下时被拒不计（`UNCOUNTED_DENIALS`）。分钟对账补挂离场单、暂停 / 停止发的撤单与平仓不经过这里。
 */
export function nextRejectionCount(count: number, outcome: LiveWriteOutcome): number {
  if (isBreakoutUnavailable(outcome)) return count;
  switch (outcome.status) {
    case "denied":
      return outcome.reasons.some((reason) => UNCOUNTED_DENIALS.has(reason)) ? count : count + 1;
    case "rejected":
      return count + 1;
    case "unknown":
      return count;
    case "applied":
    case "filled":
    case "partially_filled":
    case "resting":
      return 0;
  }
}

/** 这笔写的结果不明就记下它（Bot 给的 cloid 与发出的时刻），否则为 null。 */
export function unknownWriteOf(
  write: LivePlannedWrite,
  outcome: LiveWriteOutcome,
  time: number,
): LiveUnknownWrite | null {
  return outcome.status === "unknown" ? { write, cloid: outcome.cloid, time } : null;
}

/**
 * 运行中的部署该不该因为出状况暂停，按先后：委托已失效（SIGLA-2050，写不了单）、下单结果不明、委托离到期不到 24 小时、报过的
 * 仓位偏差（SIGLA-2048）、所有者拉下 kill switch（SIGLA-2051）、收盘下单连续被拒、脚本连续出错（同模拟，3 根）。收盘推进、分钟对账与
 * Bot 拉闸时的通知共用。
 */
export function faultPauseReason(
  consecutiveErrors: number,
  state: LiveState,
  observed: {
    /** 问 Bot 得到的委托状态；没问（或问不到）按能用算。 */
    readonly delegation?: DelegationHealth;
    /** 这一轮查清之前就有结果不明的写（查清了也要暂停，让所有者看过再恢复）。 */
    readonly unknownSeen?: boolean;
    /** 所有者在 Bot 里拉下了 kill switch（问 Bot 得到的；没问按没拉算，SIGLA-2051）。 */
    readonly killSwitch?: boolean;
  } = {},
): Exclude<PauseReason, "user" | "dormant"> | null {
  const { delegation = "valid", unknownSeen = false, killSwitch = false } = observed;
  if (delegation === "revoked") return "delegation_revoked";
  if (unknownSeen || (state.unknownWrites ?? []).length > 0) return "unknown";
  if (delegation === "expiring") return "delegation_expiring";
  if (state.drift?.reported === true) return "drift";
  // kill switch 排在结果不明与仓位偏差之后：那两种恢复前还要先查清 / 二选一（SIGLA-2051）
  if (killSwitch) return "kill_switch";
  if ((state.rejections ?? 0) >= MAX_CONSECUTIVE_REJECTIONS) return "rejections";
  return consecutiveErrors >= MAX_CONSECUTIVE_ERRORS ? "errors" : null;
}

/**
 * 能按 cloid 向 HL 查的只有下单。追踪止损协议不带 cloid（`trailingStop` 没有这个字段，SIGLA-2041 核对：
 * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#place-a-trailing-stop-order），撤单、改杠杆不是
 * 订单，仓位级止盈止损一次挂两张，都不按 cloid 查。
 */
export function lookupCloid(unknown: LiveUnknownWrite): string | null {
  return unknown.write.request.action.kind === "order" ? unknown.cloid : null;
}

/**
 * 结果不明的那笔，按 HL `orderStatus` 查到的结果记账（SIGLA-2049）。查到了：还挂着的记成本部署的挂单，已经结束的（成交、撤掉、
 * 被拒）只记归属，之后对账按 oid 把成交记进来；之前当成手动成交攒下的、属于它的成交改按它记账。HL 不认识这个 cloid：发出去
 * 不到一分钟先等，过了一分钟算没到 HL，什么都不记。按 cloid 查不了的写（`lookupCloid` 为 null）不查，交给分钟对账的仓位核对
 * 与离场单补挂。
 */
export function resolveUnknownWrite(
  ledger: LiveLedger,
  input: {
    readonly unknown: LiveUnknownWrite;
    /** `orderStatus` 的结果；没查（查不了）或 HL 不认识为 null。 */
    readonly status: LiveOrderStatus | null;
    readonly manualFills: readonly LiveAccountFill[];
    readonly now: number;
  },
):
  | { readonly resolved: false }
  | {
      readonly resolved: true;
      readonly events: DeploymentEvent[];
      readonly manualFills: readonly LiveAccountFill[];
    } {
  const { unknown, status, manualFills, now } = input;
  const cloid = lookupCloid(unknown);
  const settledAs = (outcome: string, events: DeploymentEvent[] = [], left = manualFills) => ({
    resolved: true as const,
    events: [
      { kind: "unknown_resolved" as const, time: now, cloid: unknown.cloid, status: outcome },
      ...events,
    ],
    manualFills: left,
  });
  if (cloid === null) return settledAs("unconfirmed");
  if (status === null)
    return now - unknown.time < MISSING_AFTER_MS ? { resolved: false } : settledAs("missing");
  const { breakoutReplacement: _replacement, ...withoutReplacement } = unknown.write;
  const active = isLiveOrderActive(status);
  const order = liveOrderOf(
    active || status.status === "filled" ? unknown.write : withoutReplacement,
    {
      oid: status.oid,
      cloid,
    },
  );
  if (active) ledger.rest(order);
  else if (
    order.takeProfitTier !== undefined &&
    status.status === "filled" &&
    order.size !== undefined
  )
    ledger.recordFinishedOrder({ ...order, awaitingFill: order.size });
  else ledger.recordFinishedOrder(order);
  const settled = settleKnownFills(ledger, manualFills);
  return settledAs(status.status, settled.events, settled.manualFills);
}
