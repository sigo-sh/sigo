/**
 * spotOrderFeedback —— 现货下单提交结果 → 交易写回执（ADR-0187）：spot 的 code 闭合集 + 唯一分类器，
 * 两壳共用（application 层，React-free，无字符串）。
 *
 * 信封 `TradingWriteReceipt` 归 account（status / tone / effect 是账户语义），code 归本 context
 * （形状承 ADR-0032）：壳按 code 渲染文案、按 `effect` 调账户命令（`useTradingWriteEffectRunner`），
 * 不再自判状态。现货下单面板只有开仓买/卖，矩阵比 perps 简单（无 close/reverse/partial 口径）。
 *
 * HL 拒单原文以 `errors` 列表逐条交给壳层（不预拼串）：壳层对每条做拒单映射（剥 `asset=<n>`、
 * IOC 未成交等已知类别 → 官方文案）后再去重拼接，否则 Scale 多条拒单只有末条被清洗（SIGLA-1101）。
 */
import type { TradingWriteReceipt } from "@sigla/account";
import { classifyAuthorizationReject } from "@sigla/account/server";
import type { Address, L1ActionFailureKind } from "@sigla/shared-kernel";

import type {
  PlaceSpotOrderResult,
  PlaceSpotScaleResult,
  PlaceSpotTwapResult,
  Side,
} from "../../infrastructure/SpotExchangeRepository";

/** 回执 code 闭合集——壳 `Record<code, 文案>` 穷尽映射，漏一项即编译错误（ADR-0187 决策 6）。 */
export type SpotOrderFeedbackCode =
  | "spot.filled"
  | "spot.resting"
  | "spot.scalePlaced"
  | "spot.scalePartial"
  | "spot.twapStarted"
  | "spot.chasePlaced"
  /** 结果不明（传输层失败 / 超时 / 回包形状无法判定）：只引导核实，永不重发。 */
  | "spot.unknown"
  | "spot.scaleUnknown"
  /** TWAP 无 cloid，重发 = 可能开出第二条 TWAP：只引导去权威 TWAP 状态核实。 */
  | "spot.twapUnknown"
  /** 离线：请求未发出，可安全重试。 */
  | "spot.offline"
  /** 写口未就绪 / 签名或本地校验失败（preDispatch）：请求未发出，可安全重试；`errors` 可带原因。 */
  | "spot.notSent"
  /** 提交瞬间重裁决不通过（行情/表单在点击后变化），未发出请求。 */
  | "spot.blocked"
  /** HL 拒单且确认是本次签名的 agent 失效。 */
  | "spot.agentInvalid"
  /** HL 拒单：builder fee 授权已被外部撤销，需重新授权（SIGLA-1395）。 */
  | "spot.builderUnapproved"
  /** HL 明确拒单；`errors` 带原文。 */
  | "spot.error";

/** spot 的交易写回执：信封 + HL 拒单原文列表（按原文去重，未清洗；无拒单 = 空数组）。 */
export type SpotOrderReceipt = TradingWriteReceipt<SpotOrderFeedbackCode> & {
  readonly errors: readonly string[];
};

export type SpotPlacementResult = PlaceSpotOrderResult | PlaceSpotScaleResult | PlaceSpotTwapResult;

/**
 * 提交路径的原始结果（分类器输入）：提交编排（`submitSpotTicket.ts`）把离线 / 写口未就绪 / 抛错 /
 * 回包 / chase 收成这一个判别联合，分类器据此出回执。
 */
export type SpotSubmissionResult =
  | { readonly kind: "offline" }
  /** 写口未就绪（repo / runner 缺席）：请求未发出。 */
  | { readonly kind: "unavailable" }
  /** 提交路径抛错，已经 `classifyL1ActionFailure` 归类；`message` 是原文；`signedBy` 拿得到就带。 */
  | {
      readonly kind: "failed";
      readonly failure: L1ActionFailureKind;
      readonly message: string;
      readonly signedBy?: Address | null;
    }
  /** 仓储回包；`signedBy` = 本次签名的 agent 地址（repo 报出，拿不到为 null）。 */
  | {
      readonly kind: "outcome";
      readonly outcome: SpotPlacementResult;
      readonly signedBy: Address | null;
    }
  | { readonly kind: "chaseStarted"; readonly chaseId: string };

export interface SpotOrderReceiptContext {
  readonly side: Side;
  /** 展示用币名（壳原样插进文案）。 */
  readonly coin: string;
}

const NO_ERRORS: readonly string[] = [];

/** 提交瞬间重裁决被挡：未发出请求（`submit(side)` 对不可提交草稿的答复）。 */
export const SPOT_BLOCKED_RECEIPT: SpotOrderReceipt = {
  status: "notSent",
  finality: "failed",
  tone: "error",
  code: "spot.blocked",
  params: {},
  errors: NO_ERRORS,
};

/** 显式重查的「无回执可呈现」：无可重查（写口缺席 / 无未决 / 未决但无订单身份）。壳拿到它什么都不做。 */
export interface SpotWithheldRecheck {
  readonly status: "withheld";
}

export const SPOT_WITHHELD_RECHECK: SpotWithheldRecheck = { status: "withheld" };

export type SpotRecheckOutcome = SpotOrderReceipt | SpotWithheldRecheck;

function errorsOf(error: string | undefined): readonly string[] {
  return error ? [error] : NO_ERRORS;
}

function notSent(errors: readonly string[]): SpotOrderReceipt {
  return {
    status: "notSent",
    finality: "failed",
    tone: "error",
    code: "spot.notSent",
    params: {},
    errors,
  };
}

/** HL 明确拒单 → 回执；授权类拒单识别归 account（builder 撤销 / 本次签名 agent 失效）。 */
function rejected(errors: readonly string[], signedBy: Address | null): SpotOrderReceipt {
  const base = {
    status: "rejected",
    finality: "failed",
    tone: "error",
    params: {},
    errors,
  } as const;
  for (const error of errors) {
    const effect = classifyAuthorizationReject(error, signedBy);
    if (effect === undefined) continue;
    return {
      ...base,
      code: effect.kind === "refreshAuthorization" ? "spot.builderUnapproved" : "spot.agentInvalid",
      effect,
    };
  }
  return { ...base, code: "spot.error" };
}

/**
 * 现货下单提交的唯一分类入口（ADR-0187）：离线 / 写口未就绪 / 抛错归类 → chase → 仓储回包分类。
 * 壳只做 code → 本地化文案 + 经 account 执行 `effect`；不得再自行拼这棵树。
 */
export function classifySpotOrderReceipt(
  order: SpotOrderReceiptContext,
  result: SpotSubmissionResult,
): SpotOrderReceipt {
  const { side, coin } = order;
  switch (result.kind) {
    case "offline":
      return {
        status: "notSent",
        finality: "failed",
        tone: "error",
        code: "spot.offline",
        params: {},
        errors: NO_ERRORS,
      };
    case "unavailable":
      return notSent(NO_ERRORS);
    case "failed":
      if (result.failure === "preDispatch") return notSent(errorsOf(result.message));
      if (result.failure === "rejected") {
        return rejected(errorsOf(result.message), result.signedBy ?? null);
      }
      return {
        status: "unknown",
        finality: "failed",
        tone: "warning",
        code: "spot.unknown",
        params: { side, coin },
        errors: NO_ERRORS,
      };
    case "chaseStarted":
      return {
        status: "accepted",
        finality: "working",
        tone: "success",
        code: "spot.chasePlaced",
        params: { side, coin },
        errors: NO_ERRORS,
      };
    case "outcome":
      return classifyPlacement(result.outcome, order, result.signedBy);
  }
}

function classifyPlacement(
  result: SpotPlacementResult,
  { side, coin }: SpotOrderReceiptContext,
  signedBy: Address | null,
): SpotOrderReceipt {
  // TWAP 无 cloid：running 以权威 twapId 表达；unknown 只提示去核实，绝不引导重发。
  if ("kind" in result && result.kind === "twap") {
    if (result.status === "error") {
      return result.requestSent === false
        ? notSent(errorsOf(result.error))
        : rejected(errorsOf(result.error), signedBy);
    }
    if (result.status === "unknown") {
      return {
        status: "unknown",
        finality: "failed",
        tone: "warning",
        code: "spot.twapUnknown",
        params: { side, coin },
        errors: NO_ERRORS,
      };
    }
    return {
      status: "accepted",
      finality: "working",
      tone: "success",
      code: "spot.twapStarted",
      params: { side, coin, twapId: String(result.twapId ?? "") },
      errors: NO_ERRORS,
    };
  }

  if ("results" in result) {
    const accepted = result.results.filter(
      ({ status }) => status === "resting" || status === "filled",
    ).length;
    const total = result.results.length;
    const anyLegFilled = result.results.some(({ status }) => status === "filled");
    const errors = [...new Set(result.results.flatMap(({ error }) => errorsOf(error)))];
    const params = { side, coin, accepted: String(accepted), total: String(total) };
    if (result.outcome === "unknown") {
      return {
        status: "unknown",
        finality: "failed",
        tone: "warning",
        code: "spot.scaleUnknown",
        params,
        errors,
      };
    }
    if (result.outcome === "partial") {
      return {
        status: "accepted",
        finality: anyLegFilled ? "filled" : "working",
        tone: "warning",
        code: "spot.scalePartial",
        params,
        errors,
      };
    }
    if (result.outcome === "rejected") {
      return result.requestSent === false ? notSent(errors) : rejected(errors, signedBy);
    }
    // outcome===accepted：子腿全非 error/unknown；官方 toast 取 wire 顺序首腿的文案（SIGLA-1333），
    // 首腿立即成交要报成交，不恒报「已挂」——不合并多腿成交量、不算加权均价。
    const firstLeg = [...result.results].sort((a, b) => a.index - b.index)[0];
    if (
      firstLeg?.status === "filled" &&
      firstLeg.totalSz !== undefined &&
      firstLeg.avgPx !== undefined
    ) {
      return {
        status: "accepted",
        finality: "filled",
        tone: "success",
        code: "spot.filled",
        params: { side, coin, size: firstLeg.totalSz, avgPx: firstLeg.avgPx },
        errors: NO_ERRORS,
      };
    }
    return {
      status: "accepted",
      finality: anyLegFilled ? "filled" : "working",
      tone: "success",
      code: "spot.scalePlaced",
      params,
      errors: NO_ERRORS,
    };
  }

  if (result.status === "error") return rejected(errorsOf(result.error), signedBy);

  if (result.status === "filled") {
    return {
      status: "accepted",
      finality: "filled",
      tone: "success",
      code: "spot.filled",
      params: { side, coin, size: result.totalSz ?? "", avgPx: result.avgPx ?? "" },
      errors: NO_ERRORS,
    };
  }

  if (result.status === "unknown") {
    return {
      status: "unknown",
      finality: "failed",
      tone: "warning",
      code: "spot.unknown",
      params: { side, coin },
      errors: NO_ERRORS,
    };
  }

  // resting —— 限价单已挂出
  return {
    status: "accepted",
    finality: "working",
    tone: "success",
    code: "spot.resting",
    params: { side, coin },
    errors: NO_ERRORS,
  };
}
