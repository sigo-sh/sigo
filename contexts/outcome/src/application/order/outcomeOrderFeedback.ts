/**
 * outcomeOrderFeedback —— outcome 下单 / 平仓提交结果 → 交易写回执（ADR-0187）：outcome 的 code 闭合集 +
 * 唯一分类器，两壳共用（application 层，React-free，无本地化字符串）。
 *
 * 信封 `TradingWriteReceipt` 归 account（status / tone / effect 是账户语义），code 归本 context
 * （形状承 ADR-0032）：壳按 code 渲染文案、按 `effect` 调账户命令（`useTradingWriteEffectRunner`），
 * 不再自判状态，也不再为识别 builder 拒单反向依赖 perps。
 */
import type { TradingWriteReceipt, WriteSettlement } from "@sigla/account";
import { classifyAuthorizationReject } from "@sigla/account/server";
import type { Address } from "@sigla/shared-kernel";

import type { OutcomeSide } from "../../domain/value-objects/OutcomeSide";
import type { PlaceOutcomeOrderResult } from "../../infrastructure/OutcomeExchangeRepository";

/** 下单回执 code 闭合集——壳 `Record<code, 文案>` 穷尽映射，漏一项即编译错误（ADR-0187 决策 6）。 */
export type OutcomeOrderFeedbackCode =
  | "filled"
  | "resting"
  /** 已受理但缺下单主语（字符串受理态 / 无侧信息的收敛）：只报受理，引导核实。 */
  | "accepted"
  /** 结果不明（传输层失败 / 超时 / 回包形状无法判定）：只引导核实，永不重发。 */
  | "unknown"
  /** 离线：请求未发出，可安全重试。 */
  | "offline"
  /** 写口未就绪 / 签名或本地校验失败（preDispatch）：请求未发出；`params.error` 可带原因。 */
  | "notSent"
  /** 提交瞬间重裁决不通过（行情 / 表单在点击后变化），未发出请求。 */
  | "blocked"
  /** HL 拒单且确认是本次签名的 agent 失效。 */
  | "agentInvalid"
  /** HL 拒单：builder fee 授权已被外部撤销，需重新授权（SIGLA-1395）。 */
  | "builderUnapproved"
  /** HL 明确拒单；`params.error` 带原文。 */
  | "error";

/** 下单回执的展示参数（全为字符串，壳只插值）：`side` / `outcomeSide` / `totalSz` / `avgPx` / `error`。 */
export type OutcomeOrderReceipt = TradingWriteReceipt<OutcomeOrderFeedbackCode>;

/**
 * 不对外呈现的提交结果：回执不属于当前编辑会话（原 runtime 已离场 / 身份已换，迟到结果不向新身份
 * 发布），或显式重查无可重查。壳拿到它什么都不做。
 */
export interface OutcomeWithheldSubmission {
  readonly status: "withheld";
}

export const OUTCOME_WITHHELD_SUBMISSION: OutcomeWithheldSubmission = { status: "withheld" };

/** 下单票提交 / 重查的结果：回执，或不对外呈现。 */
export type OutcomeOrderTicketSubmitOutcome = OutcomeOrderReceipt | OutcomeWithheldSubmission;

/**
 * 一次写提交的原始结果（分类器输入）：提交编排把离线 / 写口未就绪 / 抛错 / 回包收成这一个判别联合。
 */
/**
 * 分类器输入 = account 共享的写落定（ADR-0215）：离线 / 写口未就绪 / 抛错（已三分）/ 仓储回包
 * （`signedBy` = 本次签名的 agent 地址，拿不到为 null）。
 */
export type OutcomeSubmissionResult = WriteSettlement<PlaceOutcomeOrderResult>;

/** 下单主语；缺省 ⇒ 受理只报 `accepted`（平仓腿汇总等无侧信息的路径）。 */
export interface OutcomeOrderReceiptContext {
  readonly side?: "buy" | "sell";
  readonly outcomeSide?: OutcomeSide;
}

/** 提交瞬间重裁决被挡：未发出请求（`submit(side)` 对不可提交草稿的答复）。 */
export const OUTCOME_BLOCKED_RECEIPT: OutcomeOrderReceipt = {
  status: "notSent",
  finality: "failed",
  tone: "error",
  code: "blocked",
  params: {},
};

function errorParams(error: string | undefined): Readonly<Record<string, string>> {
  return error ? { error } : {};
}

/** 授权类拒单识别归 account：builder 撤销 / 本次签名 agent 失效；其余按 code 透传原文。 */
function rejected(error: string | undefined, signedBy: Address | null): OutcomeOrderReceipt {
  const base = {
    status: "rejected",
    finality: "failed",
    tone: "error",
    params: errorParams(error),
  } as const;
  const effect = error ? classifyAuthorizationReject(error, signedBy) : undefined;
  if (effect === undefined) return { ...base, code: "error" };
  return {
    ...base,
    code: effect.kind === "refreshAuthorization" ? "builderUnapproved" : "agentInvalid",
    effect,
  };
}

/**
 * outcome 下单提交的唯一分类入口（ADR-0187）：离线 / 写口未就绪 / 抛错归类 → 仓储回包分类。
 */
export function classifyOutcomeOrderReceipt(
  order: OutcomeOrderReceiptContext,
  submission: OutcomeSubmissionResult,
): OutcomeOrderReceipt {
  switch (submission.kind) {
    case "offline":
      return { status: "notSent", finality: "failed", tone: "error", code: "offline", params: {} };
    case "unavailable":
      return { status: "notSent", finality: "failed", tone: "error", code: "notSent", params: {} };
    case "failed":
      if (submission.failure === "preDispatch") {
        return {
          status: "notSent",
          finality: "failed",
          tone: "error",
          code: "notSent",
          params: errorParams(submission.message),
        };
      }
      if (submission.failure === "rejected") {
        return rejected(submission.message, submission.signedBy);
      }
      return {
        status: "unknown",
        finality: "failed",
        tone: "warning",
        code: "unknown",
        params: {},
      };
    case "outcome":
      return classifyPlacement(order, submission.outcome, submission.signedBy);
  }
}

function classifyPlacement(
  { side, outcomeSide }: OutcomeOrderReceiptContext,
  result: PlaceOutcomeOrderResult,
  signedBy: Address | null,
): OutcomeOrderReceipt {
  if (result.status === "error") return rejected(result.error, signedBy);
  // 传输态不明且权威查询未收敛：可能已上链，只引导核实，不得提示重试。
  if (result.status === "unknown") {
    return { status: "unknown", finality: "failed", tone: "warning", code: "unknown", params: {} };
  }
  if (result.status === "accepted" || side === undefined || outcomeSide === undefined) {
    return {
      status: "accepted",
      // 缺主语只影响文案；成交与否仍以回包为准（平仓汇总靠它判「任一腿已成交」）。
      finality: result.status === "filled" ? "filled" : "working",
      tone: "success",
      code: "accepted",
      params: {},
    };
  }
  if (result.status === "filled") {
    return {
      status: "accepted",
      finality: "filled",
      tone: "success",
      code: "filled",
      params: {
        side,
        outcomeSide,
        ...(result.totalSz !== undefined ? { totalSz: result.totalSz } : {}),
        ...(result.avgPx !== undefined ? { avgPx: result.avgPx } : {}),
      },
    };
  }
  return {
    status: "accepted",
    finality: "working",
    tone: "success",
    code: "resting",
    params: { side, outcomeSide },
  };
}

// ---------------------------------------------------------------------------
// 平仓（行内 Market / 行内 Limit / 全部平仓）：同一信封，code 按入口分开报受理，失败口径共用。
// ---------------------------------------------------------------------------

/** 平仓入口：全部平仓（多计划）/ 行内 Market（单计划）/ 行内 Limit（单订单）。 */
export type OutcomeCloseEntry = "all" | "row" | "limit";

/** 平仓回执 code 闭合集；`params.entry` 恒带入口，失败文案可按入口分。 */
export type OutcomeCloseFeedbackCode =
  /** 全部平仓至少一笔受理；`params.submitted` / `params.failed` 为笔数。 */
  | "closeAll.submitted"
  | "closeRow.closed"
  | "closeLimit.placed"
  /** 任一笔结果不明：可能已上链，引导核实而非重试（SIGLA-1517）。 */
  | "close.unknown"
  | "close.offline"
  /** 全部未发出（写口未就绪 / preDispatch）；`params.error` 可带首条原因。 */
  | "close.notSent"
  | "close.agentInvalid"
  | "close.builderUnapproved"
  /** 无一受理且有 HL 拒单；`params.failed` 为笔数，`params.error` 为首条原文。 */
  | "close.rejected";

export type OutcomeCloseReceipt = TradingWriteReceipt<OutcomeCloseFeedbackCode>;

/** 平仓的原始结果：整体离线 / 写口未就绪，或逐笔提交结果。 */
export type OutcomeCloseSubmission =
  | { readonly kind: "offline" }
  | { readonly kind: "unavailable" }
  | {
      readonly kind: "legs";
      readonly legs: ReadonlyArray<Exclude<OutcomeSubmissionResult, { readonly kind: "offline" }>>;
    };

const CLOSE_ACCEPTED_CODE = {
  all: "closeAll.submitted",
  row: "closeRow.closed",
  limit: "closeLimit.placed",
} as const satisfies Record<OutcomeCloseEntry, OutcomeCloseFeedbackCode>;

/**
 * outcome 平仓的唯一分类入口（ADR-0187）：逐笔先按下单口径分类，再汇总——任一笔不明 ⇒ unknown；
 * 有受理 ⇒ accepted（失败笔数随参数）；全部未发出 ⇒ notSent；否则 rejected（授权类 effect 取首条）。
 */
export function classifyOutcomeCloseReceipt(
  entry: OutcomeCloseEntry,
  submission: OutcomeCloseSubmission,
): OutcomeCloseReceipt {
  if (submission.kind === "offline") {
    return {
      status: "notSent",
      finality: "failed",
      tone: "error",
      code: "close.offline",
      params: { entry },
    };
  }
  if (submission.kind === "unavailable") {
    return {
      status: "notSent",
      finality: "failed",
      tone: "error",
      code: "close.notSent",
      params: { entry },
    };
  }
  const legs = submission.legs.map((leg) => classifyOutcomeOrderReceipt({}, leg));
  const count = (status: OutcomeOrderReceipt["status"]) =>
    legs.filter((leg) => leg.status === status).length;
  const submitted = count("accepted");
  const unknown = count("unknown");
  const failed = legs.length - submitted - unknown;
  if (unknown > 0) {
    return {
      status: "unknown",
      finality: "failed",
      tone: "warning",
      code: "close.unknown",
      params: { entry },
    };
  }
  if (submitted > 0) {
    return {
      status: "accepted",
      // 任一腿已成交即报成交；全部受理未成交（限价挂出）报 working。
      finality: legs.some((leg) => leg.finality === "filled") ? "filled" : "working",
      tone: "success",
      code: CLOSE_ACCEPTED_CODE[entry],
      params: { entry, submitted: String(submitted), failed: String(failed) },
    };
  }
  const firstError = legs.find((leg) => leg.params["error"] !== undefined)?.params["error"];
  const error: Readonly<Record<string, string>> =
    firstError === undefined ? {} : { error: firstError };
  if (count("rejected") === 0) {
    return {
      status: "notSent",
      finality: "failed",
      tone: "error",
      code: "close.notSent",
      params: { entry, ...error },
    };
  }
  const params = { entry, failed: String(failed), ...error };
  const authorization = legs.find((leg) => leg.effect !== undefined);
  if (authorization?.effect !== undefined) {
    return {
      status: "rejected",
      finality: "failed",
      tone: "error",
      code:
        authorization.effect.kind === "refreshAuthorization"
          ? "close.builderUnapproved"
          : "close.agentInvalid",
      params,
      effect: authorization.effect,
    };
  }
  return { status: "rejected", finality: "failed", tone: "error", code: "close.rejected", params };
}
