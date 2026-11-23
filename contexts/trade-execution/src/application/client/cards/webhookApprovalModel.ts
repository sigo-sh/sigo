// webhook 审批卡头（ADR-0305 §6，SIGLA-2445）：venue 写的即时输出带 `webhook`（来件上下文）时，卡头写「由外部来件触发 · Routine 名 ·
// 来件于 <时间>（早于本卡 N 秒）」，列信号快照与没过的那几条。逐字段校验，坏形状不出卡头（卡片照常出）。
import { isOneOf, isRecord } from "@sigla/shared-kernel/server";

import { VENUE_WRITE_APPROVAL_TTL_MS } from "../../../domain/value-objects/write/venueWriteApprovalTtl";
import {
  WEBHOOK_SIGNAL_REASONS,
  type WebhookSignalReason,
} from "../../../domain/value-objects/write/webhookSignalReasons";

export interface WebhookApprovalHeader {
  /** 建卡那一刻的 Routine 名；Routine 已删为 null。 */
  readonly routineName: string | null;
  /** 收到来件的时刻（ISO）。 */
  readonly receivedAt: string;
  /** 来件比这张卡早几秒（建卡时刻 = 期限 − 5 min）；自动执行的卡 / 时刻读不出为 null。 */
  readonly secondsBeforeCard: number | null;
  readonly ticker: string | null;
  readonly action: "buy" | "sell" | "close" | null;
  readonly price: string | null;
  /** 信号价相对 mark 的偏离（百分数，2 位）；来件没给 price 为 null。 */
  readonly deviationPct: string | null;
  /** 三条校验里没过的（按闸给的顺序）。 */
  readonly failedChecks: readonly WebhookSignalReason[];
}

const ACTIONS = ["buy", "sell", "close"] as const;

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

/** 写 tool 的即时输出 → webhook 卡头；不是 webhook 来件唤起的写为 null。 */
export function webhookApprovalHeaderOf(
  output: Readonly<Record<string, unknown>>,
): WebhookApprovalHeader | null {
  const webhook = output["webhook"];
  if (!isRecord(webhook) || !isRecord(webhook["signal"])) return null;
  const receivedAt = stringOrNull(webhook["receivedAt"]);
  const receivedMs = receivedAt === null ? Number.NaN : Date.parse(receivedAt);
  if (receivedAt === null || Number.isNaN(receivedMs)) return null;
  const signal = webhook["signal"];
  const deadlineMs =
    typeof output["deadline"] === "string" ? Date.parse(output["deadline"]) : Number.NaN;
  const createdMs = deadlineMs - VENUE_WRITE_APPROVAL_TTL_MS.webhook;
  const reasons = Array.isArray(output["reasonCodes"]) ? output["reasonCodes"] : [];
  return {
    routineName: stringOrNull(webhook["routineName"]),
    receivedAt,
    // 时间差按整秒截断（非金融量，整数除法）
    secondsBeforeCard: Number.isNaN(createdMs)
      ? null
      : Math.max(0, Math.trunc((createdMs - receivedMs) / 1000)),
    ticker: stringOrNull(signal["ticker"]),
    action: isOneOf(ACTIONS, signal["action"]) ? signal["action"] : null,
    price: stringOrNull(signal["price"]),
    deviationPct: stringOrNull(webhook["deviationPct"]),
    failedChecks: WEBHOOK_SIGNAL_REASONS.filter((code) => reasons.includes(code)),
  };
}
