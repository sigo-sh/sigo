import { safeBN } from "@sigla/shared-kernel/server";

import type { HlOrderQuote } from "../../../venues/hl/protocol/hlOrderProtocol";
import type { VenueExecution } from "../../entities/venueExecution";
import type { TradingUsageInput } from "./writePolicyGate";

// bot 的交易用量（SIGLA-1833，策略闸的当日累计 notional 与 action 预算）：从执行账本里「已提交」的尝试算，UTC 日为界，
// 每分钟窗口为滚动 60 s。每次提交 = 一个 HL L1 action（扣 master 地址额度，被拒也扣）；notional 只计没被 HL 拒掉的，
// 结果未知（submitted / unresolved）按已成交保守计。

const MINUTE_MS = 60_000;

/**
 * 执行账本 `request` 的形状：`order`（下单 / 平仓）= `{ wire, quote }`；其余写都带 `kind` + `actions`（这次发出的 L1 action 数）：
 * 撤单（SIGLA-1836）`{ kind: "cancel", targets, actions }`（1 个 `cancel` + 每个 TWAP 一个 `twapCancel`）；改单（SIGLA-1837）
 * `{ kind: "modify", actions: 1, notionalUsd, … }`（notional = 相对原单的增量）；仓位止盈止损 `{ kind: "position_tpsl", actions, … }`
 *（reduce-only，不产生 notional）；SIGLA-1838 TWAP `{ kind: "twap", actions: 1, notionalUsd }`（总额按提交时 mark 一次计入）、逐仓保证金
 * `{ kind: "isolated_margin", actions: 1 }` / 杠杆 `{ kind: "leverage", actions: 1 }`（不产生 notional）。
 */
const COUNTED_KINDS = [
  "cancel",
  "modify",
  "position_tpsl",
  "twap",
  "isolated_margin",
  "leverage",
] as const;

/** 带 `kind` 的非 `order` 写请求（撤单 / 改单 / 仓位止盈止损 / TWAP / 逐仓保证金 / 杠杆）的用量口径。 */
export interface HlCountedExecutionRequest {
  readonly kind: (typeof COUNTED_KINDS)[number];
  readonly actions: number;
  /** 计入当日累计 notional 的金额；缺省 = 不产生 notional。 */
  readonly notionalUsd?: string;
}

function isCountedExecutionRequest(request: unknown): request is HlCountedExecutionRequest {
  if (typeof request !== "object" || request === null) return false;
  const { kind, actions } = request as { readonly kind?: unknown; readonly actions?: unknown };
  return (COUNTED_KINDS as readonly unknown[]).includes(kind) && typeof actions === "number";
}

export interface SubmittedExecution {
  /** 置 submitted 的那一刻（ISO）。 */
  readonly submittedAt: string;
  /** 这次提交发出的 L1 action 数（下单 1）。 */
  readonly actions: number;
  /** 提交时的报价 notional（USD）。 */
  readonly notionalUsd: string;
  /** HL 明确拒了 / 确定没发出：不计 notional（action 照扣）。 */
  readonly rejected: boolean;
}

/** 下单的账本行：`{ wire, quote }`（只看首腿是否 reduce-only）。 */
function isOrderExecutionRequest(
  request: unknown,
): request is { readonly wire: { readonly legs: readonly { readonly reduceOnly: boolean }[] } } {
  if (typeof request !== "object" || request === null || !("wire" in request)) return false;
  const { wire } = request as { readonly wire: unknown };
  return (
    typeof wire === "object" && wire !== null && Array.isArray((wire as { legs?: unknown }).legs)
  );
}

/** 这次写只减仓：reduce-only 下单、撤单、仓位止盈止损 / 追踪止损。 */
function isRiskReducingRequest(request: unknown): boolean {
  if (isCountedExecutionRequest(request))
    return request.kind === "cancel" || request.kind === "position_tpsl";
  return isOrderExecutionRequest(request) && request.wire.legs[0]?.reduceOnly === true;
}

/**
 * 账本行 → 用量口径：notional 取提交时的报价；HL 明确拒了 / 确定没发出（settled 且结果不 ok）不计 notional。只收已提交过的行。
 * 策略部署来源的只减仓写不占 action、不计名义（SIGLA-2042，spec §12 第 10 / 11 条，闸也不拿它们比额度）；策略的开仓与 bot 的写
 * 合并成所有者的用量。
 */
export function submittedExecutionOf(execution: VenueExecution): SubmittedExecution | null {
  if (execution.submittedAt === null) return null;
  if (execution.deploymentId !== null && isRiskReducingRequest(execution.request)) return null;
  const rejected =
    execution.status === "settled" && (execution.outcome as { readonly ok: boolean }).ok === false;
  if (isCountedExecutionRequest(execution.request))
    return {
      submittedAt: execution.submittedAt,
      actions: execution.request.actions,
      notionalUsd: execution.request.notionalUsd ?? "0",
      rejected,
    };
  const { quote } = execution.request as { readonly quote: HlOrderQuote };
  return {
    submittedAt: execution.submittedAt,
    actions: 1,
    notionalUsd:
      execution.deploymentId === null
        ? quote.notionalUsd
        : (quote.openingNotionalUsd ?? quote.notionalUsd),
    rejected,
  };
}

function utcDayStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/** 账本查询起点：当日零点与 60 s 前的较早者（跨零点时每分钟窗口要看到昨天最后一分钟）。 */
export function usageWindowStart(now: Date): Date {
  const minuteAgo = now.getTime() - MINUTE_MS;
  return new Date(Math.min(utcDayStart(now).getTime(), minuteAgo));
}

export function tradingUsageOf(
  executions: readonly SubmittedExecution[],
  now: Date,
): TradingUsageInput {
  const dayStart = utcDayStart(now).getTime();
  const minuteStart = now.getTime() - MINUTE_MS;
  let notional = safeBN(0);
  let dailyActions = 0;
  let minuteActions = 0;
  for (const execution of executions) {
    const at = Date.parse(execution.submittedAt);
    if (at > minuteStart) minuteActions += execution.actions;
    if (at < dayStart) continue;
    dailyActions += execution.actions;
    if (!execution.rejected) notional = notional.plus(safeBN(execution.notionalUsd));
  }
  return { dailyNotionalUsd: notional.toFixed(), dailyActions, minuteActions };
}
