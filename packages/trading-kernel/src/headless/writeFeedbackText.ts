/**
 * 交易写动作的**共享反馈文案**（ADR-0343：交易集共享内核可设 `headless/`，只放 lingui 纯函数）。
 *
 * perps / spot / outcome 的回执文案各留自己 context 的 `headless/`，这里只放三者逐字相同的公共句：
 * HL 拒单原文 → 文案、「未发出 / 离线 / 授权失效」、成交句式、写路径异常 → toast。
 * 全是 `(…, i18n)` 纯函数：调用点多是非 hook 的 helper，不做 `use*` hook。
 * **刻意用 `msg` + `i18n._` 而非组件内 `t`…${}`**：后者 React Compiler 不支持；本层非组件，无此约束。
 */
import type { I18n, MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { HttpRequestError } from "@nktkas/hyperliquid";

import { classifyL1ActionFailure, L1ActionError, safeBNNullable } from "@sigla/shared-kernel";

import {
  classifyReject,
  normalizeRejectMessage,
  type RejectReason,
} from "../reject/orderRejectMessage";

/** builder fee 授权被页外撤销 / 降额后的拒单文案（不透出 HL 英文；刷新后提交钮变 Enable Trading）。 */
export const builderFeeRevokedMessage = msg`Builder fee authorization is no longer valid. Authorize it again via Enable Trading to keep trading.`;

/** agent 失效拒单文案（与 account 钱包错误表同一句英文）。 */
export const agentInvalidMessage = msg`Your trading agent is no longer valid. Re-authorize to continue.`;

export const SUBMISSION_OFFLINE = msg`No network connection. Your order was not sent.`;
export const SUBMISSION_PARTIAL = msg`Order was partially accepted. Check your open orders.`;
export const SUBMISSION_UNKNOWN = msg`Order result is unknown. Check your open orders and history.`;
export const TICKET_BLOCKED = msg`Order conditions changed. Check the form.`;
export const LIMIT_ORDER_PLACED = msg`Limit order placed.`;
export const TWAP_ORDER_SENT = msg`TWAP order sent`;
export const CHASE_ORDER_PLACED = msg`Chase order placed.`;

/** 撤单反馈（两壳同一句，对齐 HL 官方 toast；SIG-156 订单反馈按 web 合一）。 */
export const CANCELING_ORDER = msg`Canceling`;
export const ORDER_CANCELED = msg`Canceled order`;
export const CANCELING_ALL_ORDERS = msg`Canceling all orders…`;
export const ALL_ORDERS_CANCELED = msg`All orders canceled.`;

/**
 * reject kind → 文案的穷尽映射（ADR-0187 决策 6）：漏一个 kind 即编译错误。
 * 已实证类别本地化；其余（含 `raw`）原样透出 HL 清洗后原文 `message`（绝不吞错）。
 */
type RejectMessages = {
  readonly [K in RejectReason["kind"]]: (input: {
    readonly reason: Extract<RejectReason, { readonly kind: K }>;
    readonly message: string;
    readonly i18n: I18n;
  }) => string;
};

const REJECT_MESSAGES: RejectMessages = {
  rateLimited: ({ i18n }) => i18n._(msg`Rate limited`),
  // 官方 toast 逐字 `Order must have minimum value of $10.`（parity audit 2026-10-07）；阈值取 HL 原文。
  minNotional: ({ reason, i18n }) => {
    const { min } = reason;
    return i18n._(msg`Order must have minimum value of $${min}.`);
  },
  twapMinNotional: ({ i18n }) => i18n._(msg`TWAP order must have minimum value of 100 USDC.`),
  noImmediateMatch: ({ i18n }) =>
    i18n._(
      msg`Order could not match against any resting orders. Consider increasing max slippage.`,
    ),
  insufficientMargin: ({ message }) => message,
  invalidPriceTick: ({ message }) => message,
  reduceOnlyWouldIncrease: ({ message }) => message,
  apiWalletMissing: ({ message }) => message,
  builderFeeNotApproved: ({ i18n }) => i18n._(builderFeeRevokedMessage),
  actionExpired: ({ i18n }) =>
    i18n._(
      msg`The exchange did not accept this action within 15 seconds, so it expired. Check your connection and try again.`,
    ),
  // 官方同一 toast 改写函数对此前缀整句改写为固定英文 + 句点，不随语言 UI 翻译（SIGLA-1266）。
  postOnlyWouldMatch: () => "Post only order would have immediately matched.",
  raw: ({ message }) => message,
};

/** agent 失效的判据，与 account `classifyWalletError` 的 `agentInvalid` 同一条（trading-kernel 不依赖 account）。 */
function isAgentInvalid(message: string): boolean {
  const lower = message.toLowerCase();
  return lower.includes("agent") && lower.includes("invalid");
}

/** 清洗协议元数据后原样透出 HL 拒单；agent 失效 / 限流 / 过期 / IOC 零成交走本地可操作指引。 */
export function formatReject(raw: string, i18n: I18n): string {
  const message = normalizeRejectMessage(raw);
  if (isAgentInvalid(message)) return i18n._(agentInvalidMessage);
  const reason = classifyReject(message);
  // 判别联合按 kind 分发：表项签名已按 kind 收窄，这里的入参只能用宽类型喂进去。
  const render = REJECT_MESSAGES[reason.kind] as (input: {
    readonly reason: RejectReason;
    readonly message: string;
    readonly i18n: I18n;
  }) => string;
  return render({ reason, message, i18n });
}

/** 未发出（notSent）文案：有原因就带上（调用方已经 `formatReject` 清洗），告诉用户可以放心重试。 */
export function notSentMessage(reason: string, i18n: I18n): string {
  return reason === ""
    ? i18n._(msg`Your order was not sent. Please try again.`)
    : i18n._(msg`Your order was not sent: ${reason}`);
}

/** 下单 loading 态，对齐官方 `order.submitted` / `twap.order.submitted` / `trailing.stop.order.submitted`。 */
export function orderSubmittedMessage(kind: string, i18n: I18n): string {
  if (kind === "twap") return i18n._(msg`TWAP order submitted`);
  if (kind === "trailingStop") return i18n._(msg`Trailing stop order submitted`);
  return i18n._(msg`Order submitted`);
}

/**
 * HL 回执的 `totalSz` / `avgPx` 是线上原串，可能带尾零（实测 `59.0`、`3.0`）；官方 toast 按数值
 * 展示（`58 JUP`、`3 PURR`）。BigNumber 规整去尾零，不经 Number 中转；非数值原样透出。
 */
function plainDecimal(value: string): string {
  return safeBNNullable(value)?.toFixed() ?? value;
}

/**
 * 成交终态句式对齐官方 `bought.or.sold.at.average.price`：
 * `{totalSz} {coin} {bought|sold} at average price {avgPxValue}`，perps 价前带 `$`，
 * spot 不带（报价币不一定是 USD）。
 */
export function filledMessage(
  i18n: I18n,
  market: "perp" | "spot",
  params: {
    readonly side: string | undefined;
    readonly size: string;
    readonly coin: string;
    readonly avgPx: string;
  },
): string {
  const size = plainDecimal(params.size);
  const avgPx = plainDecimal(params.avgPx);
  const { coin } = params;
  if (market === "spot") {
    return params.side === "buy"
      ? i18n._(msg`${size} ${coin} bought at average price ${avgPx}`)
      : i18n._(msg`${size} ${coin} sold at average price ${avgPx}`);
  }
  return params.side === "buy"
    ? i18n._(msg`${size} ${coin} bought at average price $${avgPx}`)
    : i18n._(msg`${size} ${coin} sold at average price $${avgPx}`);
}

function isTransportFailure(err: unknown): boolean {
  return (
    (err instanceof HttpRequestError || err instanceof L1ActionError) &&
    classifyL1ActionFailure(err) === "ambiguous"
  );
}

/**
 * 写路径异常 → toast 文案：优先透出 HL 的可操作原文（经 `formatReject` 清洗协议尾巴），
 * 只有 HL 没给可读原因时才用调用方兜底串。
 *
 * 口径对齐 app.hyperliquid.xyz 官方前端（bundle `main.804cf997.js` 实测）：`updateLeverage`
 * 两个入口都是 `status === "err"` → **原样 toast HL 的 `response` 字符串**，通用文案只留给
 * 传输层失败。故这里不加任何「请再试一次」——HL 的可操作原因重试一万次也不会变，那句话是主动误导（SIGLA-100）。
 *
 * 传输层 / 形状不明失败（`classifyL1ActionFailure === "ambiguous"` 的 `HttpRequestError` /
 * `L1ActionError`）的 message 是 SDK 原文，不是 HL 说的话，不进 toast，直接用兜底（SIGLA-1241）。
 * 429 归 `rejected`，仍走 `formatReject` 映射 `Rate limited`。
 */
export function formatWriteError(err: unknown, i18n: I18n, fallback: MessageDescriptor): string {
  if (isTransportFailure(err)) return i18n._(fallback);
  const raw = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  const detail = raw ? formatReject(raw, i18n).trim() : "";
  return detail === "" ? i18n._(fallback) : detail;
}
