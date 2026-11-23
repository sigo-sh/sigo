/**
 * Close All 提交 → 交易写回执（ADR-0311，承 ADR-0187 / ADR-0204）：perps 一键平仓的 code 闭合集、
 * 唯一分类器与提交编排，两壳共用。React-free。
 *
 * 多腿聚合优先级（ADR-0311 §3）：任一腿结果不明 ⇒ `unknown`（受理的腿可能已成交，只引导核实）；
 * 否则有腿受理 ⇒ `accepted`（有腿被拒为 `closeAll.partial`）；否则有腿被拒 ⇒ `rejected`；
 * 否则一腿都没发出 ⇒ `notSent`。终局：受理 ⇒ `working`（受理不等于全部成交），其余 ⇒ `failed`。
 *
 * 编排（离线 / 写口未就绪 / 抛错三分 / 签名者）归 account `runTrackedWrite`；本 module 只交提交与分类。
 */
import type {
  AuthorizationRejectCodes,
  TradingWriteReceipt,
  WriteSettlement,
} from "@sigla/account";
import {
  classifyAuthorizationReject,
  notSentTradingWriteReceipt,
  rejectedTradingWriteReceipt,
  runTrackedWrite,
} from "@sigla/account/server";
import { L1ActionError, type Address, type AllMids } from "@sigla/shared-kernel";

import { failureOf } from "../submit/orderReceipt";
import type { AttemptOutcome, OrderBatch, OrderSubmissionOutcome } from "../submit/OrderSubmitter";
import {
  buildBulkCloseOrders,
  resolveCloseAllMids,
  toCloseAllBatch,
  type CloseAllItem,
  type CloseAllMode,
} from "./closeAll";

/** Close All 回执 code 闭合集——壳 `Record<code, 文案>` 穷尽映射，漏一项即编译错误。 */
export type CloseAllFeedbackCode =
  /** 全部发出的腿都已受理。params：`submitted` / `failed` / `unknown` / `mode`。 */
  | "closeAll.placed"
  /** 部分受理、部分被拒。params 同上 + `error`（首条被拒腿原文）。 */
  | "closeAll.partial"
  /** 无一受理、有腿被拒（含整批级拒单）。params：计数（抛错路径无）+ `error`。 */
  | "closeAll.rejected"
  /** 一腿都没发出（持仓 flat / 缺价 / sub-lot 全被守卫跳过）。 */
  | "closeAll.notReady"
  /** 有腿结果不明：可能已成交，只引导核实，永不劝重发。params：计数 + `mode`。 */
  | "closeAll.unconfirmed"
  | "submission.offline"
  /** 写口未就绪 / 签名或本地校验失败：请求未发出；`params.error` 可带原因。 */
  | "submission.notSent"
  /** 提交路径抛错且结果不明（传输层失败 / 超时）。 */
  | "submission.unknown"
  /** 拒单原文是 builder fee 授权被撤销（effect `refreshAuthorization`）。 */
  | "builder.unapproved"
  /** 拒单原文是本次签名的 agent 失效（effect `invalidateAgent`）。 */
  | "agent.invalid";

export type PerpsCloseAllReceipt = TradingWriteReceipt<CloseAllFeedbackCode>;

/** 回执里的定价模式（壳据此选「市价 / 中间价」措辞）。 */
const MODE_PARAM: Readonly<Record<CloseAllMode, string>> = {
  market: "market",
  limitAtMid: "mid",
};

const FAILED = { finality: "failed" } as const;

const REJECT_CODES: AuthorizationRejectCodes<CloseAllFeedbackCode> = {
  rejected: "closeAll.rejected",
  builderUnapproved: "builder.unapproved",
  agentInvalid: "agent.invalid",
};

/** HL 明确拒绝：授权类原文出 effect 与专门 code，其余落 `closeAll.rejected`。 */
function rejectedReceipt(
  reason: string,
  signedBy: Address | null,
  params: Readonly<Record<string, string>>,
): PerpsCloseAllReceipt {
  return rejectedTradingWriteReceipt(reason, signedBy, params, REJECT_CODES);
}

function notSentReceipt(
  code: CloseAllFeedbackCode,
  params: Readonly<Record<string, string>>,
): PerpsCloseAllReceipt {
  return notSentTradingWriteReceipt(code, params);
}

function notReadyReceipt(mode: CloseAllMode): PerpsCloseAllReceipt {
  return notSentReceipt("closeAll.notReady", { mode: MODE_PARAM[mode] });
}

function countOf(attempts: ReadonlyArray<AttemptOutcome>, status: AttemptOutcome["status"]) {
  return attempts.filter((attempt) => attempt.status === status).length;
}

/** `OrderSubmitter.submitBatch` 回包 → 回执（聚合优先级见文件头）。 */
function classifyOutcome(
  outcome: OrderSubmissionOutcome,
  signedBy: Address | null,
  mode: CloseAllMode,
): PerpsCloseAllReceipt {
  const { attempts } = outcome;
  // 空批（全部仓被守卫跳过）：submitBatch 不发请求，回 rejected + 无腿。
  if (outcome.status === "rejected" && attempts.length === 0) return notReadyReceipt(mode);
  // 签名 / 本地校验失败：整批确定没发出，可安全重试（ADR-0187 决策 3）。
  if (outcome.status === "rejected" && outcome.requestSent === false) {
    return notSentReceipt("submission.notSent", { error: outcome.reason ?? "" });
  }
  const submitted = countOf(attempts, "accepted");
  const failed = countOf(attempts, "rejected");
  const unknown = countOf(attempts, "unknown");
  const counts = {
    submitted: String(submitted),
    failed: String(failed),
    unknown: String(unknown),
    mode: MODE_PARAM[mode],
  };
  const firstRejected = attempts.find((attempt) => attempt.status === "rejected");
  // 整批级拒单的逐腿 reason 与整批 reason 同源；逐腿拒单取首条被拒腿原文。
  const rejectReason =
    firstRejected?.reason ?? (outcome.status === "rejected" ? outcome.reason : undefined) ?? "";

  // 回包整体不明（哪怕逐腿没带出 unknown）也按不明处置：宁可让用户核实，也不报「没发出」。
  if (unknown > 0 || outcome.status === "unknown") {
    return {
      ...FAILED,
      status: "unknown",
      tone: "warning",
      code: "closeAll.unconfirmed",
      params: counts,
    };
  }
  if (submitted > 0) {
    if (failed > 0) {
      // 受理照常报 partial；被拒腿若是授权类原文，effect 一并带上让壳自愈（ADR-0311 §3）。
      const effect = classifyAuthorizationReject(rejectReason, signedBy);
      return {
        status: "accepted",
        finality: "working",
        tone: "warning",
        code: "closeAll.partial",
        params: { ...counts, error: rejectReason },
        ...(effect === undefined ? {} : { effect }),
      };
    }
    return {
      status: "accepted",
      finality: "working",
      tone: "success",
      code: "closeAll.placed",
      params: counts,
    };
  }
  if (failed > 0) return rejectedReceipt(rejectReason, signedBy, counts);
  return notReadyReceipt(mode);
}

/**
 * Close All 的唯一分类入口（ADR-0311）：离线 / 写口未就绪 / 抛错三分 / 批量回包 → 回执。
 * 永不抛；壳只做 code → 本地化文案 + 经 account 执行 `effect`。
 */
export function classifyCloseAllReceipt(
  settlement: WriteSettlement<OrderSubmissionOutcome>,
  mode: CloseAllMode,
): PerpsCloseAllReceipt {
  switch (settlement.kind) {
    case "offline":
      return notSentReceipt("submission.offline", {});
    case "unavailable":
      return notSentReceipt("submission.notSent", {});
    case "failed":
      if (settlement.failure === "preDispatch") {
        return notSentReceipt("submission.notSent", { error: settlement.message });
      }
      if (settlement.failure === "rejected") {
        return rejectedReceipt(settlement.message, settlement.signedBy, {});
      }
      return {
        ...FAILED,
        status: "unknown",
        tone: "warning",
        code: "submission.unknown",
        params: {},
      };
    case "outcome":
      return classifyOutcome(settlement.outcome, settlement.signedBy, mode);
  }
}

/** Close All 的写口：`OrderSubmitter` 的批量提交面 + 本次签名者（writer 报出，壳不传）。 */
export interface CloseAllSubmission {
  submitBatch(batch: OrderBatch): Promise<OrderSubmissionOutcome>;
  signerAddress(): Promise<Address>;
}

export interface SubmitCloseAllForReceiptInput {
  readonly items: ReadonlyArray<CloseAllItem>;
  readonly mode: CloseAllMode;
  readonly isOnline: () => boolean;
  /** 写口未就绪（signer 缺席）传 undefined ⇒ `notSent`，不发请求。 */
  readonly submission: CloseAllSubmission | undefined;
  /** 确认时刻的主 DEX allMids 快照。 */
  readonly mids: () => AllMids;
  /** HIP-3 DEX 补取 mid（SIGLA-1076）。 */
  readonly fetchDexMids: (dex: string) => Promise<AllMids>;
}

/**
 * 发单前段：快照 mid（HIP-3 按 DEX 补取）→ 预定价批量单。此时还没签名、没发请求，任何抛错都确定
 * 没发出 ⇒ 包成 preDispatch（`notSent`，可安全重试），不能落进抛错三分的「结果不明」。
 */
async function prepareCloseAllOrders(
  input: SubmitCloseAllForReceiptInput,
): Promise<ReturnType<typeof buildBulkCloseOrders>> {
  try {
    const mids = await resolveCloseAllMids(input.items, input.mids(), input.fetchDexMids);
    return buildBulkCloseOrders(input.items, mids, input.mode);
  } catch (error) {
    throw new L1ActionError(
      "preDispatch",
      error instanceof Error ? error.message : "Close all orders could not be prepared",
      { cause: error },
    );
  }
}

/**
 * 一键平仓：确认时刻快照 mid → 预定价批量单 → 一次签名批量提交 → 回执。全部仓被守卫跳过时
 * 空批不发请求（`closeAll.notReady`）。不登记未决写尝试（ADR-0311 §5）。
 */
export function submitCloseAllForReceipt(
  input: SubmitCloseAllForReceiptInput,
): Promise<PerpsCloseAllReceipt> {
  return runTrackedWrite({
    isOnline: input.isOnline,
    writer: input.submission,
    submit: async (writer): Promise<OrderSubmissionOutcome> => {
      const orders = await prepareCloseAllOrders(input);
      // 全部仓被守卫跳过：不发请求，按空批回包交分类器（⇒ `closeAll.notReady`）。
      if (orders.length === 0) return { status: "rejected", attempts: [], requestSent: false };
      return writer.submitBatch(toCloseAllBatch(orders));
    },
    classify: (settlement) => classifyCloseAllReceipt(settlement, input.mode),
    failureOf,
  });
}
