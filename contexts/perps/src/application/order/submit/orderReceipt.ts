/**
 * 下单提交编排（ADR-0187 决策 1 / 5，ADR-0215）：仪式（预检 / 失败三分 / 签名者 / 未决登记与
 * 后台回读）归 account `runTrackedWrite`；本 module 只交 perps 的提交、分类器与回读。React-free，
 * 票据 `execute`、固定命令（平仓 / 反手 / 快捷单）与单仓平仓票共用这一份。
 */
import BigNumber from "bignumber.js";

import type { UnresolvedAttemptTracking } from "@sigla/account";
import { runTrackedWrite, settleTradingWrite } from "@sigla/account/server";
import { classifyL1ActionFailure, type Address } from "@sigla/shared-kernel";
import { chaseOrphanCloidOf, type ChaseRunner } from "@sigla/trading-kernel";

import type { PerpMarket } from "../../../domain/entities/PerpMarket";
import type { ChaseOrderVars, PlaceOrderVars } from "../../../domain/value-objects/orderIntent";
import {
  classifyOrderReceipt,
  classifyRecheckedOrder,
  type OrderIntent,
  type PerpsOrderReceipt,
} from "./orderFeedback";
import {
  OrderWriteError,
  type OrderSubmissionOutcome,
  type OrderSubmissionPhase,
} from "./OrderSubmitter";
import { isTicketWriteTarget } from "./unresolvedAttempt";

/** `OrderSubmitter` 的提交面 + 本次签名者（writer 报出，壳不传）。 */
export interface OrderReceiptSubmission {
  submit(
    vars: PlaceOrderVars,
    onPhase?: (phase: OrderSubmissionPhase) => void,
  ): Promise<OrderSubmissionOutcome>;
  signerAddress(): Promise<Address>;
  /** 结果不明后的补查（`OrderSubmitter.reconcile`）；不提供则 unknown 只能等用户确认「我已核实」。 */
  reconcile?(
    outcome: Extract<OrderSubmissionOutcome, { readonly status: "unknown" }>,
  ): Promise<OrderSubmissionOutcome>;
}

export interface SubmitOrderForReceiptInput {
  readonly vars: PlaceOrderVars;
  readonly intent?: OrderIntent;
  readonly isOnline: () => boolean;
  /** 写口未就绪（signer 缺席）传 undefined ⇒ `notSent`，不发请求。 */
  readonly submission: OrderReceiptSubmission | undefined;
  readonly onPhase?: (phase: OrderSubmissionPhase) => void;
  /**
   * 回执 `unknown` 时登记到的写目标（ADR-0204 决策 3，带原 cloid）。持仓写目标后台补查得出结论即
   * 解除；票据写目标不后台解锁，只经显式重查（`recheckOrderForReceipt`）或「我已核实」（ADR-0204 修订）。
   */
  readonly unresolved?: UnresolvedAttemptTracking;
}

/** writer 自带写失败三分（`OrderWriteError`）；其余异常走 kernel 归类。 */
export function failureOf(error: unknown) {
  return error instanceof OrderWriteError ? error.kind : classifyL1ActionFailure(error);
}

export function submitOrderForReceipt(
  input: SubmitOrderForReceiptInput,
): Promise<PerpsOrderReceipt> {
  const context = input.intent === undefined ? {} : { intent: input.intent };
  const { submission } = input;
  return runTrackedWrite({
    isOnline: input.isOnline,
    writer: submission,
    submit: (writer) => writer.submit(input.vars, input.onPhase),
    classify: (settlement) => classifyOrderReceipt(input.vars, settlement, context),
    failureOf,
    ...(input.unresolved ? { unresolved: input.unresolved } : {}),
    cloidsOf: (outcome) => outcome.attempts.map((attempt) => attempt.cloid),
    // 票据写目标不传回读：表单还留着同一笔，后台静默解锁再点一次就是重复下单（ADR-0204 修订）。
    ...(input.unresolved && isTicketWriteTarget(input.unresolved.target)
      ? {}
      : {
          readBack: (outcome: OrderSubmissionOutcome) =>
            outcome.status === "unknown"
              ? submission
                  ?.reconcile?.(outcome)
                  .then((reconciled) => reconciled.status !== "unknown")
              : undefined,
        }),
  });
}

/** 显式重查的「无回执可呈现」：无可重查（写口缺席 / 无未决 / 未决但无 cloid）。壳拿到它什么都不做。 */
export interface PerpsWithheldRecheck {
  readonly status: "withheld";
}

export const PERPS_WITHHELD_RECHECK: PerpsWithheldRecheck = { status: "withheld" };

export type PerpsRecheckOutcome = PerpsOrderReceipt | PerpsWithheldRecheck;

export interface RecheckOrderForReceiptInput {
  /** 写口未就绪传 undefined ⇒ `withheld`。 */
  readonly submission: OrderReceiptSubmission | undefined;
  readonly coin: string;
  /** 要重查的票据写目标。 */
  readonly unresolved: UnresolvedAttemptTracking;
}

/**
 * 显式重查票据写目标上最新一次未知单（ADR-0204 修订）：只按该次尝试登记的原 cloid 回读，本入口永不
 * 重新下单。得出结论（受理 / 拒绝）只结案这一次尝试（handle）——重查在途时同一目标又登记的更新尝试
 * 不受影响。重查不带原提交主语：受理只报「已受理」。受理收尾（清尝试位）由票据 runtime 跑。
 */
export async function recheckOrderForReceipt(
  input: RecheckOrderForReceiptInput,
): Promise<PerpsRecheckOutcome> {
  const { submission, unresolved } = input;
  const attempt = unresolved.ledger.latestAttempt(unresolved.target);
  if (submission?.reconcile === undefined || attempt === undefined || attempt.cloids.length === 0) {
    return PERPS_WITHHELD_RECHECK;
  }
  const reconcile = submission.reconcile.bind(submission);
  const settlement = await settleTradingWrite(
    submission,
    () =>
      reconcile({
        status: "unknown",
        attempts: attempt.cloids.map((cloid, index) => ({
          cloid,
          role: "single" as const,
          index,
          status: "unknown" as const,
        })),
      }),
    failureOf,
  );
  // 回读抛错不是权威结论：仍按 unknown 呈现，锁不动。
  const receipt =
    settlement.kind === "outcome"
      ? classifyRecheckedOrder(input.coin, settlement.outcome, settlement.signedBy)
      : classifyRecheckedOrder(input.coin, { status: "unknown", attempts: [] }, null);
  if (receipt.status !== "unknown") attempt.conclude();
  return receipt;
}

export interface StartChaseForReceiptInput {
  readonly vars: ChaseOrderVars;
  readonly isOnline: () => boolean;
  /** 写口未就绪（runner 缺席）传 null ⇒ `notSent`。 */
  readonly runner: Pick<ChaseRunner<PerpMarket>, "start"> | null;
  /** 本次签名者（与 `OrderReceiptSubmission.signerAddress` 同源）；拿不到传 undefined。 */
  readonly signerAddress?: () => Promise<Address>;
  /** 回执 `unknown` 时登记到的写目标；孤儿腿看守读到权威结论即按 cloid 结案。 */
  readonly unresolved?: UnresolvedAttemptTracking;
}

/**
 * Chase 启动 → 回执。runner 的启动失败按写失败三分抛出（kernel `L1ActionError`）：HL / 权威明确拒绝
 * → `rejected`；确定没落地（本地校验、协议保证已拒收）→ `notSent`；被中断 / 孤儿腿 / 提前终态等
 * 结果不明 → `unknown`（只引导核实，永不重发）。孤儿腿先于任何 await 登记由 `runTrackedWrite` 负责。
 */
export function startChaseForReceipt(input: StartChaseForReceiptInput): Promise<PerpsOrderReceipt> {
  const { runner, vars } = input;
  return runTrackedWrite({
    isOnline: input.isOnline,
    writer:
      runner === null
        ? undefined
        : { runner, ...(input.signerAddress ? { signerAddress: input.signerAddress } : {}) },
    submit: (writer) =>
      writer.runner.start({
        market: vars.market,
        side: vars.side,
        size: vars.size,
        reduceOnly: vars.reduceOnly ?? false,
        boundaryPrice: vars.boundaryPrice === null ? null : new BigNumber(vars.boundaryPrice),
      }),
    classify: (settlement) =>
      classifyOrderReceipt(
        vars,
        settlement.kind === "outcome"
          ? { kind: "chaseStarted", chaseId: settlement.outcome }
          : settlement,
      ),
    ...(input.unresolved ? { unresolved: input.unresolved } : {}),
    orphanCloidOf: chaseOrphanCloidOf,
  });
}
