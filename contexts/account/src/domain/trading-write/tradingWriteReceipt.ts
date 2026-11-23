/**
 * 交易写回执（Trading Write Receipt，ADR-0187）——一次下单类写提交的分类结果信封。
 *
 * 信封由 account 发布、三个交易 context 各自填 code：`status` 与 `effect` 是三家共有的账户语义
 * （权威状态、授权类副作用），`code` 闭合集与分类器归各交易 context（形状承 ADR-0032）。
 * 壳只 `present(receipt)`：按 code 翻文案、按 effect 调账户命令，不再自判状态。
 */
import { asAddress, normalizeAddress, type Address } from "@sigla/shared-kernel/server";

import { classifyWalletError } from "../walletError";

/**
 * 四态：
 * - `notSent`：请求未发出，可安全重试（重裁决被挡 / 写口未就绪 / preDispatch / 离线）
 * - `rejected`：HL 明确答复拒绝
 * - `accepted`：已受理（含部分受理、挂单、成交、chase 已启动、TWAP running）
 * - `unknown`：结果不明，只引导核实，永不重发
 */
export type TradingWriteReceiptStatus = "notSent" | "rejected" | "accepted" | "unknown";

export type TradingWriteTone = "success" | "warning" | "error";

/**
 * 授权类 effect（账户语义）：
 * - `refreshAuthorization`：builder fee 授权被页外撤销，壳调 `refresh()` 重读链上，闸翻成 NeedsApproval；
 * - `invalidateAgent`：本次签名的 agent 已被 HL 判失效，壳调 `invalidateAgent(address)` 丢弃后重新授权。
 */
export type TradingWriteEffect =
  | { readonly kind: "refreshAuthorization" }
  | { readonly kind: "invalidateAgent"; readonly agentAddress: Address };

/**
 * 终局（ADR-0204 决策 2）——这次提交在用户眼里落到哪一步，由各交易 context 的分类器填：
 * - `filled`：完全 / 部分成交
 * - `working`：已受理但未成交（挂单、chase 已启动、TWAP running）
 * - `failed`：`notSent` / `rejected` / `unknown`
 * 壳据此定触觉档，不从 code 反推是否成交。
 */
export type TradingWriteFinality = "filled" | "working" | "failed";

/**
 * 写回执处置（ADR-0204 决策 1）——拿到回执后写确认面怎么办：
 * - `close`：已受理，关闭
 * - `retry`：未发出或被拒，留面可改可重提
 * - `verify`：结果不明，留面且禁止提交，只给「核实」与「关闭」
 */
export type WriteReceiptDisposition = "close" | "retry" | "verify";

const DISPOSITION_OF_STATUS: Readonly<Record<TradingWriteReceiptStatus, WriteReceiptDisposition>> =
  {
    accepted: "close",
    notSent: "retry",
    rejected: "retry",
    unknown: "verify",
  };

/** 处置由 status 唯一决定；壳只执行，不再自写 `status === "accepted"`。 */
export function writeReceiptDisposition(
  status: TradingWriteReceiptStatus,
): WriteReceiptDisposition {
  return DISPOSITION_OF_STATUS[status];
}

export interface TradingWriteReceipt<TCode extends string> {
  readonly status: TradingWriteReceiptStatus;
  readonly finality: TradingWriteFinality;
  readonly tone: TradingWriteTone;
  readonly code: TCode;
  /** 结构化展示参数；壳只做本地化，不再推导订单终态。 */
  readonly params: Readonly<Record<string, string>>;
  readonly effect?: TradingWriteEffect;
}

// 只识别已实证的原文（凭印象编 HL 文案 = 违规，见 CLAUDE.md「HL 业务硬规则」）：
// - `Builder fee has not been approved.`：SIGLA-1395 2026-10-10 testnet 审计回包；
// - `User or API Wallet 0x… does not exist.`：失效 / 被裁剪的签名钱包 testnet 实测。
// 宽松匹配（不锚首尾）：SDK bulk 响应会拼 `order 0: ` 前缀、HL 会缀 `asset=<n>` 尾巴。
const BUILDER_FEE_NOT_APPROVED = "builder fee has not been approved";
const API_WALLET_MISSING = /User or API Wallet (0x[0-9a-fA-F]{40}) does not exist/;

/**
 * 拒单原文 → 授权类 effect（无则 undefined）。`signedBy` 是本次签名的 agent 地址，由 writer 随
 * 提交结果报出（壳不传）；为 null 时不产出 agent 失效判定——宁可不自愈，也不误删别人的 key。
 */
export function classifyAuthorizationReject(
  rawReason: string,
  signedBy: Address | null,
): TradingWriteEffect | undefined {
  if (rawReason.toLowerCase().includes(BUILDER_FEE_NOT_APPROVED)) {
    return { kind: "refreshAuthorization" };
  }
  if (signedBy === null) return undefined;
  const missing = API_WALLET_MISSING.exec(rawReason)?.[1];
  if (missing !== undefined) {
    return normalizeAddress(asAddress(missing)) === normalizeAddress(signedBy)
      ? { kind: "invalidateAgent", agentAddress: signedBy }
      : undefined;
  }
  if (classifyWalletError(rawReason) === "agentInvalid") {
    return { kind: "invalidateAgent", agentAddress: signedBy };
  }
  return undefined;
}

/** 拒单回执的三个 code：普通拒单 + 两类授权拒单（各 context 闭合集里的名字不同，如 spot 带前缀）。 */
export interface AuthorizationRejectCodes<TCode extends string> {
  readonly rejected: TCode;
  readonly builderUnapproved: TCode;
  readonly agentInvalid: TCode;
}

/**
 * HL 明确拒绝 ⇒ `rejected` 回执：拒单原文进 `params.error`；授权类原文（{@link classifyAuthorizationReject}）
 * 出 effect 与对应 code，其余落 `codes.rejected`。各交易 context 的分类器共用这一份，不各写一遍。
 */
export function rejectedTradingWriteReceipt<TCode extends string>(
  reason: string,
  signedBy: Address | null,
  params: Readonly<Record<string, string>>,
  codes: AuthorizationRejectCodes<TCode>,
): TradingWriteReceipt<TCode> {
  const base = {
    status: "rejected",
    finality: "failed",
    tone: "error",
    params: { ...params, error: reason },
  } as const;
  const effect = classifyAuthorizationReject(reason, signedBy);
  if (effect === undefined) return { ...base, code: codes.rejected };
  return {
    ...base,
    code: effect.kind === "refreshAuthorization" ? codes.builderUnapproved : codes.agentInvalid,
    effect,
  };
}

/** 请求未发出（可安全重试）⇒ `notSent` 回执。 */
export function notSentTradingWriteReceipt<TCode extends string>(
  code: TCode,
  params: Readonly<Record<string, string>>,
): TradingWriteReceipt<TCode> {
  return { status: "notSent", finality: "failed", tone: "error", code, params };
}
