/**
 * Stablecoin Swap 与 Portfolio Margin 卖币还款提交 → 交易写回执（ADR-0311，承 ADR-0187 / ADR-0204）：
 * 两写共用的 code 闭合集、唯一分类器与提交编排。React-free。
 *
 * 两写都是一笔现货 `FrontendMarket`（IOC）市价单：成交结果的分类沿用 domain 纯函数
 * `classifyStablecoinSwapResult`（全成 / 部分 / 滑点零成交 / 拒 / 不明），本 module 只在其上包信封——
 * 离线 / 写口未就绪归 account `runTrackedWrite`（`notSent`），抛错经 kernel `classifyL1ActionFailure`
 * 三分（preDispatch ⇒ `notSent`、HL 拒 ⇒ 与回包拒单同一分类、结果不明 ⇒ `unknown`），授权类拒单原文过
 * `classifyAuthorizationReject` 出 effect。结算即生效：`accepted ⇒ filled`（ADR-0311 §4）。
 * @see https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#place-an-order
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

import {
  classifyStablecoinSwapResult,
  type StablecoinSwapOrder,
  type StablecoinSwapOrderReceipt,
  type StablecoinSwapOutcome,
} from "../../domain/calculators/stablecoinSwap";
import type { SpotExchangeRepository } from "../../infrastructure/SpotExchangeRepository";

/**
 * 回执 code 闭合集（Swap 与 PM 还款共用）——壳 `Record<code, 文案>` 穷尽映射，漏一项即编译错误。
 * 全部回执的 params 都带冻结的 `sellLabel` / `buyLabel`（PM 还款另带 `debtLabel` / `marketDisplayName`）。
 */
export type StablecoinSwapFeedbackCode =
  /** 全部成交。params 另带 `sold` / `bought` / `avgPx`。 */
  | "swap.filled"
  /** 部分成交（其余因滑点超限被 IOC 撤掉）。params 另带 `sold` / `bought` / `avgPx` / `filledSize` / `requestedSize`。 */
  | "swap.partial"
  /** HL 已答复、零成交：保护限价内无对手盘（滑点超限）。 */
  | "swap.slippage"
  /** HL 明确拒单（含 HTTP 429）。params 另带 `error`（HL 原文，可能为空）。 */
  | "swap.rejected"
  /** 请求已发出但没拿到确定结果（传输不明 / IOC 意外 resting）：可能已成交，只引导核实，永不重发。 */
  | "swap.unconfirmed"
  | "submission.offline"
  /** 写口未就绪 / 签名或本地校验失败：请求未发出；`params.error` 可带原因。 */
  | "submission.notSent"
  /** 拒单原文是 builder fee 授权被撤销（effect `refreshAuthorization`）。 */
  | "spot.builderUnapproved"
  /** 拒单原文是本次签名的 agent 失效（effect `invalidateAgent`）。 */
  | "spot.agentInvalid";

export type SpotStablecoinSwapReceipt = TradingWriteReceipt<StablecoinSwapFeedbackCode>;
export type SpotPortfolioMarginRepayReceipt = TradingWriteReceipt<StablecoinSwapFeedbackCode>;

/** 冻结的展示参数：文案要说「把 X 换成 Y」，提交后用户可能已改选。 */
export interface StablecoinSwapLabels {
  readonly sellLabel: string;
  readonly buyLabel: string;
  readonly [key: string]: string;
}

/** 一次 swap 类提交：可提交的下单参数 + 冻结的展示参数。 */
export interface StablecoinSwapCommand {
  readonly order: StablecoinSwapOrder;
  readonly labels: StablecoinSwapLabels;
}

type Params = Readonly<Record<string, string>>;

const FAILED = { finality: "failed" } as const;

/** 请求未发出（可安全重试）。 */
function notSentReceipt(
  code: StablecoinSwapFeedbackCode,
  params: Readonly<Record<string, string>>,
): SpotStablecoinSwapReceipt {
  return notSentTradingWriteReceipt(code, params);
}

function unconfirmedReceipt(params: Params): SpotStablecoinSwapReceipt {
  return { ...FAILED, status: "unknown", tone: "warning", code: "swap.unconfirmed", params };
}

const REJECT_CODES: AuthorizationRejectCodes<StablecoinSwapFeedbackCode> = {
  rejected: "swap.rejected",
  builderUnapproved: "spot.builderUnapproved",
  agentInvalid: "spot.agentInvalid",
};

/** HL 明确拒单：授权类原文出 effect 与专门 code，其余落 `swap.rejected`。 */
function rejectedReceipt(
  reason: string,
  signedBy: Address | null,
  params: Readonly<Record<string, string>>,
): SpotStablecoinSwapReceipt {
  return rejectedTradingWriteReceipt(reason, signedBy, params, REJECT_CODES);
}

/** domain 成交分类 → 回执（金融值以 BigNumber `toFixed()` 十进制串进 params，壳只格式化）。 */
function receiptOfOutcome(
  outcome: StablecoinSwapOutcome,
  signedBy: Address | null,
  params: Params,
): SpotStablecoinSwapReceipt {
  switch (outcome.status) {
    case "filled":
      return {
        status: "accepted",
        finality: "filled",
        tone: "success",
        code: "swap.filled",
        params: {
          ...params,
          sold: outcome.sold.toFixed(),
          bought: outcome.bought.toFixed(),
          avgPx: outcome.avgPx.toFixed(),
        },
      };
    case "partial":
      return {
        status: "accepted",
        finality: "filled",
        tone: "warning",
        code: "swap.partial",
        params: {
          ...params,
          sold: outcome.sold.toFixed(),
          bought: outcome.bought.toFixed(),
          avgPx: outcome.avgPx.toFixed(),
          filledSize: outcome.filledSize.toFixed(),
          requestedSize: outcome.requestedSize.toFixed(),
        },
      };
    case "slippage":
      return { ...FAILED, status: "rejected", tone: "error", code: "swap.slippage", params };
    case "rejected":
      return rejectedReceipt(outcome.error, signedBy, params);
    case "unknown":
      return unconfirmedReceipt(params);
  }
}

/**
 * Swap / PM 还款的唯一分类入口（ADR-0311）：离线 / 写口未就绪 / 抛错三分 / 回包 → 回执。
 * 永不抛；壳只做 code → 本地化文案 + 经 account 执行 `effect`。
 */
export function classifyStablecoinSwapReceipt(
  settlement: WriteSettlement<StablecoinSwapOrderReceipt>,
  command: StablecoinSwapCommand,
): SpotStablecoinSwapReceipt {
  const params: Params = { ...command.labels };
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
        // 整笔 action 被拒与逐单 status 拒单同一分类（滑点零成交原文也可能从这里来）。
        const outcome = classifyStablecoinSwapResult(command.order, {
          status: "error",
          error: settlement.message,
        });
        return receiptOfOutcome(outcome, settlement.signedBy, params);
      }
      return unconfirmedReceipt(params);
    case "outcome":
      return receiptOfOutcome(
        classifyStablecoinSwapResult(command.order, settlement.outcome),
        settlement.signedBy,
        params,
      );
  }
}

/** swap 类写口：现货下单仓储（`FrontendMarket` IOC + builder）+ 本次签名者（writer 报出，壳不传）。 */
export type StablecoinSwapSubmission = Pick<
  SpotExchangeRepository,
  "submitOrder" | "signerAddress"
>;

export interface SubmitStablecoinSwapForReceiptInput {
  readonly command: StablecoinSwapCommand;
  readonly isOnline: () => boolean;
  /** 写口未就绪（signer 缺席）传 undefined ⇒ `notSent`，不发请求。 */
  readonly submission: StablecoinSwapSubmission | undefined;
}

/** 提交一次 swap 类市价单并分类成回执。不登记未决写尝试（ADR-0311 §5）。 */
export function submitStablecoinSwapForReceipt(
  input: SubmitStablecoinSwapForReceiptInput,
): Promise<SpotStablecoinSwapReceipt> {
  const { command } = input;
  const { order } = command;
  return runTrackedWrite({
    isOnline: input.isOnline,
    writer: input.submission,
    submit: (writer) =>
      writer.submitOrder(order.market, {
        side: order.side,
        size: order.size,
        price: order.price,
        tif: "FrontendMarket",
      }),
    classify: (settlement) => classifyStablecoinSwapReceipt(settlement, command),
  });
}
