/**
 * 交易写编排（ADR-0215 决策 2）：一次写从预检到「`unknown` 永不重发」的全部仪式归这里，
 * 各交易 context 只交写目标、提交闭包、分类器与回读函数。React-free。
 *
 * 承担：离线 / 写口未就绪预检（不发请求）、catch 与失败三分（缺省 kernel
 * `classifyL1ActionFailure`）、签名者读取（读不到按 null，不吞提交结果）、回执 `unknown` 登记
 * 未决写尝试、后台回读得出结论经 handle 解除（晚到的结论解不掉更新的尝试）、Chase 孤儿腿先于
 * 任何 await 登记（看守在下一个 clock tick 就可能读到结论）。
 *
 * 不承担：回执分类与 code（ADR-0187 §2，各 context 闭合集）、回读策略与解码（ADR-0008 /
 * ADR-0204 各 context 既有 recover）、「是否后台解锁」这类产品决策（不传 `readBack` 即不回读）。
 */
import {
  classifyL1ActionFailure,
  type Address,
  type Cloid,
  type L1ActionFailureKind,
} from "@sigla/shared-kernel/server";

import type { TradingWriteReceiptStatus } from "../domain/trading-write/tradingWriteReceipt";
import type { UnresolvedAttemptLedger } from "./UnresolvedWriteAttempts";

/** 一次写落定成分类器输入（各 context 的 SubmissionResult 都是它的超集）。 */
export type WriteSettlement<TRaw> =
  | { readonly kind: "offline" }
  /** 写口未就绪（signer / runner 缺席）：请求未发出。 */
  | { readonly kind: "unavailable" }
  /** 提交路径抛错，已归类；`message` 是原文；`signedBy` 供识别本 agent 失效。 */
  | {
      readonly kind: "failed";
      readonly failure: L1ActionFailureKind;
      readonly message: string;
      readonly signedBy: Address | null;
    }
  | { readonly kind: "outcome"; readonly outcome: TRaw; readonly signedBy: Address | null };

/**
 * 写口：报得出本次签名者就带上（ADR-0187：签名者身份是 writer 的事实，壳不传）；报不出（如
 * Chase runner 未接签名者）按 null，不产出 agent 失效判定。
 */
export interface TradingWriter {
  readonly signerAddress?: () => Promise<Address>;
}

export type FailureClassifier = (error: unknown) => L1ActionFailureKind;

/** 一次写要登记到哪本账、哪个写目标。 */
export interface UnresolvedAttemptTracking {
  readonly ledger: UnresolvedAttemptLedger;
  readonly target: string;
}

/** 本次签名者拿不到（读地址失败）时按 null：不产出 agent 失效判定，不吞提交结果。 */
async function signerOf(writer: TradingWriter): Promise<Address | null> {
  if (writer.signerAddress === undefined) return null;
  try {
    return await writer.signerAddress();
  } catch (error) {
    console.error(
      "[trackedWrite] signer address unavailable; skipping agent-invalid detection",
      error,
    );
    return null;
  }
}

async function failedSettlement(
  error: unknown,
  writer: TradingWriter,
  failureOf: FailureClassifier,
): Promise<Extract<WriteSettlement<never>, { readonly kind: "failed" }>> {
  return {
    kind: "failed",
    failure: failureOf(error),
    message: error instanceof Error ? error.message : "",
    signedBy: await signerOf(writer),
  };
}

/**
 * 单腿提交 + 失败分类 + 签名者（不含预检、不登记）。多腿一张回执的入口（outcome 全部平仓）
 * 预检一次后逐腿用它，再按腿 `trackUnresolvedAttempt`。
 */
export async function settleTradingWrite<TRaw>(
  writer: TradingWriter,
  submit: () => Promise<TRaw>,
  failureOf: FailureClassifier = classifyL1ActionFailure,
): Promise<Extract<WriteSettlement<TRaw>, { readonly kind: "outcome" | "failed" }>> {
  try {
    const outcome = await submit();
    return { kind: "outcome", outcome, signedBy: await signerOf(writer) };
  } catch (error) {
    return failedSettlement(error, writer, failureOf);
  }
}

export interface UnresolvedAttemptFollowUp {
  /** 可查询的订单身份（显式重查 / 按 cloid 结案用）；缺省 = 只能等用户确认已核实。 */
  readonly cloids?: ReadonlyArray<Cloid>;
  /** 后台回读：resolve `true` = 得出结论（受理或拒绝）即解锁；返回 undefined = 不回读。 */
  readonly readBack?: () => Promise<boolean> | undefined;
}

/** 登记一次未决尝试；给了回读就在后台跑，得出结论只结案本次尝试，仍不明或回读失败则留锁。 */
export function trackUnresolvedAttempt(
  tracking: UnresolvedAttemptTracking,
  followUp: UnresolvedAttemptFollowUp = {},
): void {
  const handle = tracking.ledger.register(
    tracking.target,
    followUp.cloids ? { cloids: followUp.cloids } : {},
  );
  followUp.readBack?.()?.then(
    (concluded) => {
      if (concluded) handle.conclude();
    },
    (error: unknown) => {
      console.error(
        "[trackedWrite] unknown write reconcile failed; attempt stays unresolved",
        error,
      );
    },
  );
}

export interface TrackedWrite<
  TRaw,
  TReceipt extends { readonly status: TradingWriteReceiptStatus },
  TWriter extends TradingWriter = TradingWriter,
> {
  /** 设备侧在线判据（ADR-0187 决策 5）：离线不调写口。 */
  readonly isOnline: () => boolean;
  /** 写口未就绪（signer / runner 缺席）传 undefined ⇒ `unavailable`，不发请求。 */
  readonly writer: TWriter | undefined;
  /** 拿到已就绪的写口才会被调用。 */
  readonly submit: (writer: TWriter) => Promise<TRaw>;
  readonly classify: (settlement: WriteSettlement<TRaw>) => TReceipt;
  /** 缺省 kernel `classifyL1ActionFailure`；写口自带三分错误（perps `OrderWriteError`）时覆盖。 */
  readonly failureOf?: FailureClassifier;
  /** 回执 `unknown` 时登记到的写目标；缺省 = 不登记。 */
  readonly unresolved?: UnresolvedAttemptTracking;
  readonly cloidsOf?: (outcome: TRaw) => ReadonlyArray<Cloid>;
  /** 回执 `unknown` 后的后台回读（各 context 既有 recover）；返回 undefined = 该结果不回读。 */
  readonly readBack?: (outcome: TRaw) => Promise<boolean> | undefined;
  /**
   * 抛错里带的孤儿腿身份（Chase 起单回执不明，注入 trading-kernel `chaseOrphanCloidOf`）：
   * 返回 cloid ⇒ 先于任何 await 按它登记未决尝试。缺省 = 无孤儿腿。
   */
  readonly orphanCloidOf?: (error: unknown) => Cloid | undefined;
}

/** 跑一次交易写并分类成回执：永不抛——离线 / 写口未就绪 / 抛错都折进回执（ADR-0187）。 */
export async function runTrackedWrite<
  TRaw,
  TReceipt extends { readonly status: TradingWriteReceiptStatus },
  TWriter extends TradingWriter = TradingWriter,
>(write: TrackedWrite<TRaw, TReceipt, TWriter>): Promise<TReceipt> {
  if (!write.isOnline()) return write.classify({ kind: "offline" });
  const { writer, unresolved } = write;
  if (writer === undefined) return write.classify({ kind: "unavailable" });
  let outcome: TRaw;
  try {
    outcome = await write.submit(writer);
  } catch (error) {
    // Chase 孤儿腿必是结果不明：先于任何 await 登记（带 cloid，看守读到结论按 cloid 结案）；
    // 之后不得再登记——看守若已结案，再登记就成了无人能解的锁。
    const orphanCloid = unresolved !== undefined ? write.orphanCloidOf?.(error) : undefined;
    const orphaned = orphanCloid !== undefined;
    if (orphaned) unresolved?.ledger.register(unresolved.target, { cloids: [orphanCloid] });
    const receipt = write.classify(
      await failedSettlement(error, writer, write.failureOf ?? classifyL1ActionFailure),
    );
    // 其余抛错路径没有可查询的订单身份：登记后只能等用户确认已核实。
    if (!orphaned && receipt.status === "unknown" && unresolved !== undefined) {
      trackUnresolvedAttempt(unresolved);
    }
    return receipt;
  }
  const receipt = write.classify({ kind: "outcome", outcome, signedBy: await signerOf(writer) });
  if (receipt.status === "unknown" && unresolved !== undefined) {
    const { cloidsOf, readBack } = write;
    trackUnresolvedAttempt(unresolved, {
      ...(cloidsOf ? { cloids: cloidsOf(outcome) } : {}),
      ...(readBack ? { readBack: () => readBack(outcome) } : {}),
    });
  }
  return receipt;
}
