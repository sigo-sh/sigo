/**
 * 改杠杆 / 切保证金模式提交 → 交易写回执（ADR-0311，承 ADR-0187 / ADR-0204 / SIGLA-498）：code 闭合集、
 * 唯一分类器与提交编排，两壳共用。React-free。
 *
 * HL `updateLeverage` 一个 action 同写 `isCross` + `leverage`，回包只有受理（`{"status":"ok"}`）与抛错两路——
 * 受理即生效，故 `accepted ⇒ filled`（ADR-0311 §4）；受理后先同步乐观回写、账户回读放后台（与逐仓保证金 /
 * Stablecoin Swap 同口径，SIGLA-1231）：回执不等回读，回读失败只记日志——per-coin 权威值随 `activeAssetData`
 * 推送自行收敛，账户回读只是加速，不产出读侧 code。抛错按 kernel `classifyL1ActionFailure`
 * 三分：preDispatch ⇒ `notSent`、HL 拒 ⇒ `rejected`、结果不明 ⇒ `unknown`（`tradingMode.unconfirmed`：可能
 * 已生效，按 `(user, coin)` 权威投影 reconcile，期间不再发同一 action——机制归 headless `useUpdateLeverage`）。
 * 离线 / 写口未就绪（signer 缺席）归 account `runTrackedWrite`，均为 `notSent`。
 * @see https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#update-leverage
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

import type { TradingModeSelection } from "../../domain/value-objects/tradingMode";
import type {
  TradingModeUpdateCommand,
  TradingModeUpdatePlan,
  TradingModeUpdateRequest,
} from "./tradingModeUpdate";

/** Trading Mode 回执 code 闭合集——壳 `Record<code, 文案>` 穷尽映射，漏一项即编译错误。 */
export type TradingModeFeedbackCode =
  /** 改杠杆已受理。 */
  | "tradingMode.leverageUpdated"
  /** 切保证金模式已受理；`params.marginMode` 是切到的模式。 */
  | "tradingMode.marginModeUpdated"
  /** HL 明确拒绝（含 HTTP 429）。`params.error` 是 HL 原文。 */
  | "tradingMode.rejected"
  /** 请求已发出但没拿到确定 ack：可能已生效，按权威投影核对，不劝重发。 */
  | "tradingMode.unconfirmed"
  | "submission.offline"
  /** 写口 / 权威态未就绪、签名或本地校验失败：请求未发出；`params.error` 可带原因。 */
  | "submission.notSent"
  /** 拒单原文是 builder fee 授权被撤销（effect `refreshAuthorization`）。 */
  | "builder.unapproved"
  /** 拒单原文是本次签名的 agent 失效（effect `invalidateAgent`）。 */
  | "agent.invalid";

export type PerpsTradingModeReceipt = TradingWriteReceipt<TradingModeFeedbackCode>;

/**
 * 一次 Trading Mode 写的回执上下文：coin + 本次命令 + 补齐后的完整 selection（权威态未就绪、补不齐时缺省）。
 * `params.setting` = 被编辑的维度（`leverage` / `marginMode`），壳据此挑两套兜底文案（非受理 code 不分维度）。
 */
export interface TradingModeReceiptContext {
  readonly coin: string;
  readonly command: TradingModeUpdateCommand;
  readonly selection?: TradingModeSelection;
}

const FAILED = { finality: "failed" } as const;

/**
 * 回执展示参数：coin / setting / 目标 leverage（整数倍数，非金融金额）/ 目标 marginMode。
 * selection 缺省时只带被编辑维度（未编辑维度补不齐，不猜）。
 */
function baseParams(context: TradingModeReceiptContext): Readonly<Record<string, string>> {
  const { command, selection } = context;
  const leverage = selection?.leverage ?? (command.kind === "leverage" ? command.leverage : null);
  const marginMode =
    selection?.marginMode ?? (command.kind === "marginMode" ? command.marginMode : null);
  return {
    coin: context.coin,
    setting: command.kind,
    ...(leverage === null ? {} : { leverage: String(leverage) }),
    ...(marginMode === null ? {} : { marginMode }),
  };
}

const REJECT_CODES: AuthorizationRejectCodes<TradingModeFeedbackCode> = {
  rejected: "tradingMode.rejected",
  builderUnapproved: "builder.unapproved",
  agentInvalid: "agent.invalid",
};

/** HL 明确拒绝：授权类原文出 effect 与专门 code，其余落 `tradingMode.rejected`。 */
function rejectedReceipt(
  reason: string,
  signedBy: Address | null,
  params: Readonly<Record<string, string>>,
): PerpsTradingModeReceipt {
  return rejectedTradingWriteReceipt(reason, signedBy, params, REJECT_CODES);
}

/** 请求未发出（可安全重试）。 */
export function tradingModeNotSentReceipt(
  code: Extract<TradingModeFeedbackCode, "submission.offline" | "submission.notSent">,
  context: TradingModeReceiptContext,
  error?: string,
): PerpsTradingModeReceipt {
  const params = baseParams(context);
  return notSentTradingWriteReceipt<TradingModeFeedbackCode>(
    code,
    error === undefined ? params : { ...params, error },
  );
}

/** 结果不明：可能已生效，只引导核实（ADR-0204 verify）。 */
export function tradingModeUnconfirmedReceipt(
  context: TradingModeReceiptContext,
): PerpsTradingModeReceipt {
  return {
    ...FAILED,
    status: "unknown",
    tone: "warning",
    code: "tradingMode.unconfirmed",
    params: baseParams(context),
  };
}

function acceptedCode(context: TradingModeReceiptContext): TradingModeFeedbackCode {
  return context.command.kind === "leverage"
    ? "tradingMode.leverageUpdated"
    : "tradingMode.marginModeUpdated";
}

/**
 * Trading Mode 写的唯一分类入口（ADR-0311）：离线 / 写口未就绪 / 抛错三分 / 受理 → 回执。
 * 永不抛；壳只做 code → 本地化文案 + 经 account 执行 `effect`。
 */
export function classifyTradingModeReceipt(
  settlement: WriteSettlement<void>,
  context: TradingModeReceiptContext,
): PerpsTradingModeReceipt {
  switch (settlement.kind) {
    case "offline":
      return tradingModeNotSentReceipt("submission.offline", context);
    case "unavailable":
      return tradingModeNotSentReceipt("submission.notSent", context);
    case "failed":
      if (settlement.failure === "preDispatch") {
        return tradingModeNotSentReceipt("submission.notSent", context, settlement.message);
      }
      if (settlement.failure === "rejected") {
        return rejectedReceipt(settlement.message, settlement.signedBy, baseParams(context));
      }
      return tradingModeUnconfirmedReceipt(context);
    case "outcome":
      return {
        status: "accepted",
        finality: "filled",
        tone: "success",
        code: acceptedCode(context),
        params: baseParams(context),
      };
  }
}

/** Trading Mode 的写口：HL `updateLeverage` + 受理后的读侧收尾 + 本次签名者（writer 报出，壳不传）。 */
export interface TradingModeSubmission {
  updateLeverage(request: TradingModeUpdateRequest): Promise<void>;
  /**
   * 受理后的读侧收尾：同步段做乐观回写（回执出来前就落定），返回的 promise 是后台账户回读——不 await，
   * reject 只记日志，不改写受理事实。
   */
  afterAccepted(selection: TradingModeSelection): Promise<void>;
  signerAddress(): Promise<Address>;
}

export interface SubmitTradingModeForReceiptInput {
  readonly coin: string;
  readonly command: TradingModeUpdateCommand;
  /** 已用权威态补齐的写计划（`planTradingModeUpdate`）。 */
  readonly plan: TradingModeUpdatePlan;
  readonly isOnline: () => boolean;
  /** 写口未就绪（signer 缺席）传 undefined ⇒ `notSent`，不发请求。 */
  readonly submission: TradingModeSubmission | undefined;
}

/** 提交一次 Trading Mode 写并分类成回执。不登记未决写尝试（ADR-0311 §5，防重归 `awaitingConfirmation`）。 */
export function submitTradingModeForReceipt(
  input: SubmitTradingModeForReceiptInput,
): Promise<PerpsTradingModeReceipt> {
  const { plan } = input;
  const context: TradingModeReceiptContext = {
    coin: input.coin,
    command: input.command,
    selection: plan.selection,
  };
  return runTrackedWrite({
    isOnline: input.isOnline,
    writer: input.submission,
    submit: async (writer): Promise<void> => {
      await writer.updateLeverage(plan.request);
      // 受理即出回执：乐观回写在 afterAccepted 的同步段里先落定，回读放后台（不 await）；
      // 同步抛错与异步 reject 都只记日志，不改写受理事实。
      const logRefreshFailure = (error: unknown): void => {
        console.error("[tradingModeReceipt] refresh after trading mode update failed", error);
      };
      try {
        writer.afterAccepted(plan.selection).catch(logRefreshFailure);
      } catch (error) {
        logRefreshFailure(error);
      }
    },
    classify: (settlement) => classifyTradingModeReceipt(settlement, context),
  });
}
