/**
 * Earn 四个 borrowLend 写（Supply / Withdraw / Borrow / Repay）→ 交易写回执（ADR-0311，承 ADR-0187 /
 * ADR-0204）：code 闭合集、唯一分类器与提交编排，两壳共用。React-free。
 *
 * HL `borrowLend` 回包只有受理（`{"status":"ok"}`）与抛错两路——结算即生效，故 `accepted ⇒ filled`
 * （ADR-0311 §4）；抛错按 kernel `classifyL1ActionFailure` 三分：preDispatch ⇒ `notSent`、HL 拒 ⇒
 * `rejected`、结果不明 ⇒ `unknown`（可能已生效，永不劝重发）。离线 / 写口未就绪归 account
 * `runTrackedWrite`，均为 `notSent`。受理后的权威回读失败另落 `lending.refreshFailed`（仍是 `accepted`，
 * ADR-0311 §6）。
 * @see https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint
 */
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

import { classifyBorrowLendReject } from "../infrastructure/borrowLendCommandError";
import type { LendingBorrowIntent } from "./borrow/borrowAmount";
import type { LendingRepayIntent } from "./repay/repayAmount";
import type { LendingSupplyIntent } from "./supply/supplyAmount";
import type { LendingWithdrawIntent } from "./withdraw/withdrawAmount";

export type LendingOperation = "supply" | "withdraw" | "borrow" | "repay";

/** Earn 写回执 code 闭合集——壳 `Record<code, 文案>` 穷尽映射，漏一项即编译错误。 */
export type LendingFeedbackCode =
  /** 四动作各自受理。params：`operation` / `token`（显示名）/ `amount`（显式额度才有）。 */
  | "lending.supplied"
  | "lending.withdrawn"
  | "lending.borrowed"
  | "lending.repaid"
  /** 已受理，但写后权威回读失败：余额可能是旧的；`retryRefresh()` 仍在动作工厂上。params 同受理。 */
  | "lending.refreshFailed"
  /**
   * HL 明确拒绝（含 HTTP 429）。params 另带 `error`（HL 原文）与 `rejectReason`（`BorrowLendRejectReason`，
   * 由 `classifyBorrowLendReject` 归类；壳按它出文案，`other` 透出原文）。
   */
  | "lending.rejected"
  /** 请求已发出但没拿到确定 ack：可能已生效，只引导核实。 */
  | "lending.unconfirmed"
  | "submission.offline"
  /** 写口未就绪 / 签名或本地校验失败：请求未发出；`params.error` 可带原因。 */
  | "submission.notSent"
  /** 拒单原文是 builder fee 授权被撤销（effect `refreshAuthorization`）。 */
  | "builder.unapproved"
  /** 拒单原文是本次签名的 agent 失效（effect `invalidateAgent`）。 */
  | "agent.invalid";

export type LendingWriteReceipt = TradingWriteReceipt<LendingFeedbackCode>;

/** 一次 borrowLend 写的命令：协议入参（`token` index + intent）+ 回执展示用的显示名。 */
export type LendingWriteCommand =
  | {
      readonly operation: "supply";
      readonly token: number;
      readonly asset: string;
      readonly intent: LendingSupplyIntent;
    }
  | {
      readonly operation: "withdraw";
      readonly token: number;
      readonly asset: string;
      readonly intent: LendingWithdrawIntent;
    }
  | {
      readonly operation: "borrow";
      readonly token: number;
      readonly asset: string;
      readonly intent: LendingBorrowIntent;
    }
  | {
      readonly operation: "repay";
      readonly token: number;
      readonly asset: string;
      readonly intent: LendingRepayIntent;
    };

/** 某一动作的命令（去掉 `operation`，由动作本身给）。 */
export type LendingOperationCommand<TOperation extends LendingOperation> = Omit<
  Extract<LendingWriteCommand, { readonly operation: TOperation }>,
  "operation"
>;

const ACCEPTED_CODE: Readonly<Record<LendingOperation, LendingFeedbackCode>> = {
  supply: "lending.supplied",
  withdraw: "lending.withdrawn",
  borrow: "lending.borrowed",
  repay: "lending.repaid",
};

const FAILED = { finality: "failed" } as const;

/** 显式额度（exact / partial）才有 `amount`；full / max 交协议取尽，不带。 */
export function lendingCommandAmount(command: LendingWriteCommand): string | null {
  return command.intent.kind === "full" || command.intent.kind === "max"
    ? null
    : command.intent.amount;
}

function baseParams(command: LendingWriteCommand): Readonly<Record<string, string>> {
  const amount = lendingCommandAmount(command);
  return {
    operation: command.operation,
    token: command.asset,
    ...(amount === null ? {} : { amount }),
  };
}

const REJECT_CODES: AuthorizationRejectCodes<LendingFeedbackCode> = {
  rejected: "lending.rejected",
  builderUnapproved: "builder.unapproved",
  agentInvalid: "agent.invalid",
};

/** HL 明确拒绝：授权类原文出 effect 与专门 code，其余落 `lending.rejected`。 */
function rejectedReceipt(
  reason: string,
  signedBy: Address | null,
  params: Readonly<Record<string, string>>,
): LendingWriteReceipt {
  return rejectedTradingWriteReceipt(
    reason,
    signedBy,
    { ...params, rejectReason: classifyBorrowLendReject(reason) },
    REJECT_CODES,
  );
}

/** 请求未发出（可安全重试）。 */
function notSentReceipt(
  code: LendingFeedbackCode,
  params: Readonly<Record<string, string>>,
): LendingWriteReceipt {
  return notSentTradingWriteReceipt(code, params);
}

/**
 * borrowLend 写的唯一分类入口（ADR-0311）：离线 / 写口未就绪 / 抛错三分 / 受理 → 回执。
 * 永不抛；壳只做 code → 本地化文案 + 经 account 执行 `effect`。
 */
export function classifyLendingWriteReceipt(
  settlement: WriteSettlement<void>,
  command: LendingWriteCommand,
): LendingWriteReceipt {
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
      return { ...FAILED, status: "unknown", tone: "warning", code: "lending.unconfirmed", params };
    case "outcome":
      return {
        status: "accepted",
        finality: "filled",
        tone: "success",
        code: ACCEPTED_CODE[command.operation],
        params,
      };
  }
}

/**
 * 受理后权威回读的结论并进回执：只有 `accepted` 且回读失败才改成 `lending.refreshFailed`（tone
 * warning，status / finality 不变——写已生效，读侧问题不改写结论）。其余原样返回。
 */
export function withAuthoritativeRefresh(
  receipt: LendingWriteReceipt,
  refresh: "refreshed" | "failed",
): LendingWriteReceipt {
  if (receipt.status !== "accepted" || refresh === "refreshed") return receipt;
  return { ...receipt, tone: "warning", code: "lending.refreshFailed" };
}

/** borrowLend 写口：提交本命令 + 本次签名者（writer 报出，壳不传）。 */
export interface LendingWriteSubmission {
  borrowLend(command: LendingWriteCommand): Promise<void>;
  signerAddress(): Promise<Address>;
}

export interface SubmitLendingWriteForReceiptInput {
  readonly command: LendingWriteCommand;
  readonly isOnline: () => boolean;
  /** 写口未就绪（signer 缺席）传 undefined ⇒ `notSent`，不发请求。 */
  readonly submission: LendingWriteSubmission | undefined;
  /** 写后权威回读（lending 账户 / reserves / Spot 余额）；resolve true = 回读成功。 */
  readonly refreshAuthoritativeState: () => Promise<boolean>;
}

/**
 * 提交一次 borrowLend 写并分类成回执。请求发出过（`accepted` / `unknown`）就在提交路径里 await
 * 权威回读（`lending.refreshFailed` 要靠它得出）；`notSent` / `rejected` 不回读。不登记未决写尝试
 * （ADR-0311 §5）。
 *
 * 为什么 await 而不像逐仓保证金 / Stablecoin Swap 放后台（ADR-0311 §6 修订）：Earn 四动作的 max / 额度
 * 只来自这次 info 回读，没有 WS 推送收敛；先出回执关窗，下一张票就会在旧 max 上提交。回读失败的挡板
 * 由 headless 按账户存进 context 级 store（跨弹窗会话与四动作）。
 */
export async function submitLendingWriteForReceipt(
  input: SubmitLendingWriteForReceiptInput,
): Promise<LendingWriteReceipt> {
  const { command } = input;
  const receipt = await runTrackedWrite({
    isOnline: input.isOnline,
    writer: input.submission,
    submit: (writer) => writer.borrowLend(command),
    classify: (settlement) => classifyLendingWriteReceipt(settlement, command),
  });
  if (receipt.status !== "accepted" && receipt.status !== "unknown") return receipt;
  const refreshed = await input.refreshAuthoritativeState();
  return withAuthoritativeRefresh(receipt, refreshed ? "refreshed" : "failed");
}
