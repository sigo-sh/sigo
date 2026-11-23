/**
 * 下单提交结果 → 交易写回执（ADR-0187）：perps 的 code 闭合集 + 唯一分类器，两壳共用。
 *
 * application 层只持有下单语义，不持有 toast 生命周期或本地化字符串。信封 `TradingWriteReceipt`
 * 归 account（status / tone / effect 是账户语义），code 归本 context；壳按 code 渲染文案、按
 * `effect` 调账户命令（`useTradingWriteEffectRunner`），不再自判状态。
 */
import BigNumber from "bignumber.js";

import type { TradingWriteReceipt, TradingWriteTone } from "@sigla/account";
import { classifyAuthorizationReject } from "@sigla/account/server";
import type { Address, L1ActionFailureKind } from "@sigla/shared-kernel";

import { computeScaleLadder } from "../../../domain/calculators/scaleLadder";
import type { OrderDraftVars, PlaceOrderVars } from "../../../domain/value-objects/orderIntent";
import type { AttemptOutcome, OrderSubmissionOutcome } from "./OrderSubmitter";

/** 下单动作意图——决定成功文案口径（开仓 / 平仓 / 反向）。 */
export type OrderIntent = "open" | "close" | "reverse";

export type FeedbackTone = TradingWriteTone;

/** 反馈 code 闭合集——壳 `Record<code, 文案>` 穷尽映射，漏一项即编译错误（ADR-0187 决策 6）。 */
export type OrderFeedbackCode =
  | "open.filled"
  | "open.partial"
  | "open.resting"
  | "open.accepted"
  | "close.filled"
  | "close.partial"
  | "close.resting"
  | "reverse.filled"
  | "reverse.partial"
  | "twap.started"
  | "scale.placed"
  | "trigger.placed"
  | "trailing.placed"
  | "submission.partial"
  /** 结果不明（传输层失败 / 超时 / 回包形状无法判定）：只引导核实，永不重发。 */
  | "submission.unknown"
  /** 离线：请求未发出，可安全重试。 */
  | "submission.offline"
  /** 写口未就绪 / 签名或本地校验失败（preDispatch）：请求未发出，可安全重试；`params.error` 可带原因。 */
  | "submission.notSent"
  /** 提交瞬间重裁决不通过（行情/表单在点击后变化），未发出请求。 */
  | "ticket.blocked"
  | "chase.placed"
  /** HL 拒单且确认是本次签名的 agent 失效；`params.error` 仍带原文。 */
  | "agent.invalid"
  /** HL 拒单：builder fee 授权已被外部撤销，需重新授权（SIGLA-1395）。 */
  | "builder.unapproved"
  /** HL 明确拒单；`params.error` 带原文。 */
  | "error";

/** perps 的交易写回执。 */
export type PerpsOrderReceipt = TradingWriteReceipt<OrderFeedbackCode>;

/**
 * 提交路径的原始结果（分类器输入）：提交编排（`orderReceipt.ts`）把离线 / 写口未就绪 / 抛错 /
 * 回包 / chase 收成这一个判别联合，分类器据此出回执。
 */
export type PerpsSubmissionResult =
  | { readonly kind: "offline" }
  /** 写口未就绪（signer / runner 缺席）：请求未发出。 */
  | { readonly kind: "unavailable" }
  /** 提交路径抛错，已经 `classifyL1ActionFailure` 归类；`message` 是原文；`signedBy` 拿得到就带（识别本 agent 失效）。 */
  | {
      readonly kind: "failed";
      readonly failure: L1ActionFailureKind;
      readonly message: string;
      readonly signedBy?: Address | null;
    }
  /** `OrderSubmitter` 回包；`signedBy` = 本次签名的 agent 地址（writer 报出，拿不到为 null）。 */
  | {
      readonly kind: "outcome";
      readonly outcome: OrderSubmissionOutcome;
      readonly signedBy: Address | null;
    }
  | { readonly kind: "chaseStarted"; readonly chaseId: string };

export interface OrderSubmissionFeedbackContext {
  /** 缺省按 `vars.reduceOnly` 取 close / open；反手等入口显式传入。 */
  readonly intent?: OrderIntent;
}

/** 按 intent + 是否部成选闭合成交 code（open/close/reverse 三组 filled/partial）。 */
function resolveFilledCode(intent: OrderIntent, partial: boolean): OrderFeedbackCode {
  if (intent === "close") return partial ? "close.partial" : "close.filled";
  if (intent === "reverse") return partial ? "reverse.partial" : "reverse.filled";
  return partial ? "open.partial" : "open.filled";
}

/** HL 明确拒单 → 回执；授权类拒单识别归 account（builder 撤销 / 本次签名 agent 失效）。 */
function rejectedReceipt(reason: string, signedBy: Address | null): PerpsOrderReceipt {
  const base = {
    status: "rejected",
    finality: "failed",
    tone: "error",
    params: { error: reason },
  } as const;
  const effect = classifyAuthorizationReject(reason, signedBy);
  if (effect === undefined) return { ...base, code: "error" };
  return {
    ...base,
    code: effect.kind === "refreshAuthorization" ? "builder.unapproved" : "agent.invalid",
    effect,
  };
}

const UNKNOWN_RECEIPT: PerpsOrderReceipt = {
  status: "unknown",
  finality: "failed",
  tone: "warning",
  code: "submission.unknown",
  params: {},
};

/**
 * 下单提交的唯一分类入口（ADR-0187）：离线 / 写口未就绪 / 抛错归类 → chase → 提交终态分类。
 *
 * 壳只做 code → 本地化文案 + 经 account 执行 `effect`；不得再自行拼这棵树。
 */
export function classifyOrderReceipt(
  vars: OrderDraftVars,
  result: PerpsSubmissionResult,
  context: OrderSubmissionFeedbackContext = {},
): PerpsOrderReceipt {
  switch (result.kind) {
    case "offline":
      return {
        status: "notSent",
        finality: "failed",
        tone: "error",
        code: "submission.offline",
        params: {},
      };
    case "unavailable":
      return {
        status: "notSent",
        finality: "failed",
        tone: "error",
        code: "submission.notSent",
        params: {},
      };
    case "failed":
      if (result.failure === "preDispatch") {
        return {
          status: "notSent",
          finality: "failed",
          tone: "error",
          code: "submission.notSent",
          params: { error: result.message },
        };
      }
      if (result.failure === "rejected") {
        return rejectedReceipt(result.message, result.signedBy ?? null);
      }
      return UNKNOWN_RECEIPT;
    case "chaseStarted":
      return {
        status: "accepted",
        finality: "working",
        tone: "success",
        code: "chase.placed",
        params: {},
      };
    case "outcome":
      if (vars.kind === "chase") {
        // 票据的 chase 变量不经 OrderSubmitter；走到这里只可能是测试摆设，按受理处理。
        return {
          status: "accepted",
          finality: "working",
          tone: "success",
          code: "chase.placed",
          params: {},
        };
      }
      return classifyOrderSubmissionOutcome(
        context.intent ?? (vars.reduceOnly ? "close" : "open"),
        vars,
        result.outcome,
        result.signedBy,
      );
  }
}

/**
 * 显式重查的回执（ADR-0204 修订）：重查只有原 cloid、没有原提交主语（订单类型 / 数量），故受理只报
 * 「已受理」（部分受理同 `submission.partial`），拒绝照常带原文，仍不明即 unknown。
 */
export function classifyRecheckedOrder(
  coin: string,
  outcome: OrderSubmissionOutcome,
  signedBy: Address | null,
): PerpsOrderReceipt {
  if (outcome.status === "rejected") return rejectedReceipt(outcome.reason ?? "", signedBy);
  if (outcome.status === "unknown") return UNKNOWN_RECEIPT;
  const finality = outcome.attempts.some((attempt) => attempt.orderStatus === "filled")
    ? "filled"
    : "working";
  if (outcome.acceptance === "partial") {
    return {
      status: "accepted",
      finality,
      tone: "warning",
      code: "submission.partial",
      params: {},
    };
  }
  return { status: "accepted", finality, tone: "success", code: "open.accepted", params: { coin } };
}

/**
 * 提交终态分类器（`classifyOrderReceipt` 内核；包内导出仅供单测）。
 *
 * direct ack 的成交明细是唯一权威来源；恢复路径缺少成交量或均价时只表达已受理，
 * 不伪造成交事实。函数对 accepted / rejected / unknown 全部返回闭合回执。
 */
export function classifyOrderSubmissionOutcome(
  intent: OrderIntent,
  request: PlaceOrderVars,
  outcome: OrderSubmissionOutcome,
  signedBy: Address | null = null,
): PerpsOrderReceipt {
  if (outcome.status === "rejected") {
    // 签名 / 本地校验失败：请求确定没发出，可安全重试——不是交易所拒了（ADR-0187 决策 3）。
    if (outcome.requestSent === false) {
      return {
        status: "notSent",
        finality: "failed",
        tone: "error",
        code: "submission.notSent",
        params: { error: outcome.reason ?? "" },
      };
    }
    return rejectedReceipt(outcome.reason ?? "", signedBy);
  }
  if (outcome.status === "unknown") return UNKNOWN_RECEIPT;

  const common = {
    coin: request.market.coin,
    side: request.side,
    size: request.size,
  };
  // 终局看事实：任一腿已成交即 filled（部分受理里主单已成交也算），否则 working。
  const accepted = {
    status: "accepted",
    finality: outcome.attempts.some((attempt) => attempt.orderStatus === "filled")
      ? "filled"
      : "working",
  } as const;

  if (request.kind === "twap" && outcome.twapId !== undefined) {
    return {
      ...accepted,
      tone: "success",
      code: "twap.started",
      params: { ...common, twapId: String(outcome.twapId) },
    };
  }

  if (request.kind === "scale") {
    const children = [...outcome.attempts]
      .filter((attempt) => attempt.role === "scaleChild")
      .sort((a, b) => a.index - b.index);
    const placed = children.filter((attempt) => attempt.status === "accepted").length;
    if (placed > 0) {
      // 官方 toast 取 wire 顺序首个非 error 腿的 status（SIGLA-1333）：首腿立即成交要报成交，
      // 不恒报「已挂」——不合并多腿成交量、不算加权均价，只看首个受理腿自己的成交明细。
      const firstAccepted = children.find((attempt) => attempt.status === "accepted");
      const filledFeedback = resolveScaleFirstLegFilled(intent, request, firstAccepted, common);
      if (filledFeedback) return filledFeedback;
      return {
        ...accepted,
        tone: outcome.acceptance === "partial" ? "warning" : "success",
        code: "scale.placed",
        params: { ...common, count: String(placed), total: String(children.length) },
      };
    }
  }

  if (outcome.acceptance === "partial") {
    return { ...accepted, tone: "warning", code: "submission.partial", params: {} };
  }

  if (request.kind === "trailingStop") {
    return { ...accepted, tone: "success", code: "trailing.placed", params: { ...common } };
  }

  if (request.kind === "trigger") {
    return {
      ...accepted,
      tone: "success",
      code: "trigger.placed",
      params: {
        ...common,
        triggerPrice: request.triggerPrice,
        tpsl: request.tpsl,
        execution: request.isMarket ? "market" : "limit",
      },
    };
  }

  // 带 TP/SL 的 normalTpsl 组里主单是 `parent` 腿；终态以它为准（官方 toast 取首个 status）。
  const attempt = outcome.attempts.find((item) => item.role === "single" || item.role === "parent");
  if (attempt?.orderStatus === "open" && attempt.oid !== undefined) {
    return {
      ...accepted,
      tone: "success",
      code: intent === "close" ? "close.resting" : "open.resting",
      params: {
        ...common,
        price: request.kind === "limit" ? request.price : "",
      },
    };
  }

  if (
    attempt?.orderStatus === "filled" &&
    attempt.filledSize !== undefined &&
    attempt.averagePrice !== undefined
  ) {
    const partial = new BigNumber(attempt.filledSize).isLessThan(request.size);
    return {
      ...accepted,
      finality: "filled",
      tone: "success",
      code: resolveFilledCode(intent, partial),
      params: {
        ...common,
        size: attempt.filledSize,
        reqSize: request.size,
        avgPx: attempt.averagePrice,
      },
    };
  }

  return { ...accepted, tone: "success", code: "open.accepted", params: { coin: common.coin } };
}

/**
 * Scale 首个受理腿若已成交，按该腿自身的请求量 / 成交量 / 均价出成交回执；
 * 首腿缺成交明细（恢复路径未对账出）或仍 resting 时返回 undefined，交回调用方走 `scale.placed`。
 */
function resolveScaleFirstLegFilled(
  intent: OrderIntent,
  request: Extract<PlaceOrderVars, { kind: "scale" }>,
  firstAccepted: AttemptOutcome | undefined,
  common: { readonly coin: string; readonly side: string; readonly size: string },
): PerpsOrderReceipt | undefined {
  if (
    firstAccepted?.orderStatus !== "filled" ||
    firstAccepted.filledSize === undefined ||
    firstAccepted.averagePrice === undefined
  ) {
    return undefined;
  }

  const ladder = computeScaleLadder(
    {
      side: request.side,
      startPrice: request.startPrice,
      endPrice: request.endPrice,
      totalOrders: request.totalOrders,
      sizeSkew: request.sizeSkew,
      totalSize: request.size,
    },
    request.market,
  );
  const legSize = ladder.suborders[firstAccepted.index]?.size;
  const reqSize =
    legSize !== undefined ? request.market.formatSize(legSize) : firstAccepted.filledSize;
  const partial =
    legSize !== undefined && new BigNumber(firstAccepted.filledSize).isLessThan(legSize);

  return {
    status: "accepted",
    finality: "filled",
    tone: "success",
    code: resolveFilledCode(intent, partial),
    params: {
      ...common,
      size: firstAccepted.filledSize,
      reqSize,
      avgPx: firstAccepted.averagePrice,
    },
  };
}
