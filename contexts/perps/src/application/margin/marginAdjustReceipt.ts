/**
 * 逐仓加 / 减保证金提交 → 交易写回执（ADR-0311，承 ADR-0187 / ADR-0204）：code 闭合集、唯一分类器与
 * 提交编排，两壳共用。React-free。
 *
 * HL `updateIsolatedMargin` 回包只有受理（`{"status":"ok"}`）与抛错两路——受理即生效，故
 * `accepted ⇒ filled`（ADR-0311 §4）；抛错按 kernel `classifyL1ActionFailure` 三分：preDispatch ⇒
 * `notSent`、HL 拒 ⇒ `rejected`、结果不明 ⇒ `unknown`（可能已生效，永不劝重发同一 delta）。
 * 离线 / 写口未就绪（signer 缺席）归 account `runTrackedWrite`，均为 `notSent`。
 * @see https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#update-isolated-margin
 */
import BigNumber from "bignumber.js";

import type {
  AuthorizationRejectCodes,
  TradingWriteReceipt,
  WriteSettlement,
} from "@sigla/account";
import {
  notSentTradingWriteReceipt,
  rejectedTradingWriteReceipt,
  runTrackedWrite,
} from "@sigla/account/server";
import type { Address } from "@sigla/shared-kernel";

import type { PerpMarket } from "../../domain/entities/PerpMarket";

/** 逐仓保证金回执 code 闭合集——壳 `Record<code, 文案>` 穷尽映射，漏一项即编译错误。 */
export type MarginAdjustFeedbackCode =
  /** 加保证金已受理。params：`coin` / `deltaUsdc`（绝对值串）。 */
  | "marginAdjust.added"
  /** 减保证金已受理。params 同上。 */
  | "marginAdjust.removed"
  /** HL 明确拒绝（含 HTTP 429）。params：`coin` / `deltaUsdc` / `error`（HL 原文）。 */
  | "marginAdjust.rejected"
  | "submission.offline"
  /** 写口未就绪 / 签名或本地校验失败：请求未发出；`params.error` 可带原因。 */
  | "submission.notSent"
  /** 请求已发出但没拿到确定 ack：可能已生效，只引导核实。 */
  | "submission.unknown"
  /** 拒单原文是 builder fee 授权被撤销（effect `refreshAuthorization`）。 */
  | "builder.unapproved"
  /** 拒单原文是本次签名的 agent 失效（effect `invalidateAgent`）。 */
  | "agent.invalid";

export type PerpsMarginAdjustReceipt = TradingWriteReceipt<MarginAdjustFeedbackCode>;

/** 一次逐仓保证金调整的命令（`deltaUsdc` 有符号：加为正、减为负）。 */
export interface MarginAdjustCommand {
  readonly market: PerpMarket;
  readonly deltaUsdc: string;
  readonly isLong: boolean;
}

const FAILED = { finality: "failed" } as const;

/** 回执的展示参数：coin + 本次调整金额绝对值（BigNumber 十进制串，壳只格式化）。 */
function baseParams(command: MarginAdjustCommand): Readonly<Record<string, string>> {
  return {
    coin: command.market.coin,
    deltaUsdc: new BigNumber(command.deltaUsdc).abs().toFixed(),
  };
}

function isRemoval(command: MarginAdjustCommand): boolean {
  return new BigNumber(command.deltaUsdc).isNegative();
}

const REJECT_CODES: AuthorizationRejectCodes<MarginAdjustFeedbackCode> = {
  rejected: "marginAdjust.rejected",
  builderUnapproved: "builder.unapproved",
  agentInvalid: "agent.invalid",
};

/** HL 明确拒绝：授权类原文出 effect 与专门 code，其余落 `marginAdjust.rejected`。 */
function rejectedReceipt(
  reason: string,
  signedBy: Address | null,
  params: Readonly<Record<string, string>>,
): PerpsMarginAdjustReceipt {
  return rejectedTradingWriteReceipt(reason, signedBy, params, REJECT_CODES);
}

/** 请求未发出（可安全重试）。 */
function notSentReceipt(
  code: MarginAdjustFeedbackCode,
  params: Readonly<Record<string, string>>,
): PerpsMarginAdjustReceipt {
  return notSentTradingWriteReceipt(code, params);
}

/**
 * 逐仓保证金调整的唯一分类入口（ADR-0311）：离线 / 写口未就绪 / 抛错三分 / 受理 → 回执。
 * 永不抛；壳只做 code → 本地化文案 + 经 account 执行 `effect`。
 */
export function classifyMarginAdjustReceipt(
  settlement: WriteSettlement<void>,
  command: MarginAdjustCommand,
): PerpsMarginAdjustReceipt {
  const params = baseParams(command);
  switch (settlement.kind) {
    case "offline":
      return notSentReceipt("submission.offline", params);
    case "unavailable":
      return notSentReceipt("submission.notSent", params);
    case "failed":
      if (settlement.failure === "preDispatch") {
        return notSentReceipt("submission.notSent", { ...params, error: settlement.message });
      }
      if (settlement.failure === "rejected") {
        return rejectedReceipt(settlement.message, settlement.signedBy, params);
      }
      return { ...FAILED, status: "unknown", tone: "warning", code: "submission.unknown", params };
    case "outcome":
      return {
        status: "accepted",
        finality: "filled",
        tone: "success",
        code: isRemoval(command) ? "marginAdjust.removed" : "marginAdjust.added",
        params,
      };
  }
}

/** 逐仓保证金的写口：HL `updateIsolatedMargin` + 本次签名者（writer 报出，壳不传）。 */
export interface MarginAdjustSubmission {
  updateIsolatedMargin(
    market: PerpMarket,
    params: { readonly deltaUsdc: string; readonly isLong: boolean },
  ): Promise<void>;
  signerAddress(): Promise<Address>;
}

export interface SubmitMarginAdjustForReceiptInput {
  readonly command: MarginAdjustCommand;
  readonly isOnline: () => boolean;
  /** 写口未就绪（signer 缺席）传 undefined ⇒ `notSent`，不发请求。 */
  readonly submission: MarginAdjustSubmission | undefined;
}

/** 提交一次逐仓保证金调整并分类成回执。不登记未决写尝试（ADR-0311 §5）。 */
export function submitMarginAdjustForReceipt(
  input: SubmitMarginAdjustForReceiptInput,
): Promise<PerpsMarginAdjustReceipt> {
  const { command } = input;
  return runTrackedWrite({
    isOnline: input.isOnline,
    writer: input.submission,
    submit: (writer) =>
      writer.updateIsolatedMargin(command.market, {
        deltaUsdc: command.deltaUsdc,
        isLong: command.isLong,
      }),
    classify: (settlement) => classifyMarginAdjustReceipt(settlement, command),
  });
}
