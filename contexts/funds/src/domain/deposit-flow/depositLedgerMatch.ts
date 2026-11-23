/**
 * 充值到账检测（funds CONTEXT.md「充值到账检测」；ADR-0155 决策 2 + 前置条件的按 route 分支条款）。
 *
 * 判据来自 HL 账本 `userNonFundingLedgerUpdates`，不看 equity。testnet 实测
 * （docs/spikes/hl-deposit-ledger-shape/FINDINGS.md，SIGLA-927）两条路线形态不同：
 * - Legacy：`{ type: "deposit", usdc }`，账本 `hash` 就是 Arbitrum tx hash ⇒ 按 hash 精确匹配。
 * - CCTP：不是 `deposit`，而是 CoreDepositWallet → 本账户的 USDC `send`，金额为扣 Circle fee 后，
 *   hash 与 Arbitrum tx 无关 ⇒ 按「来源 + 目的 + token + 时间下限 + 金额区间」匹配，并按账本 hash 去重。
 * - HyperEVM（ADR-0158，docs/spikes/hl-hyperevm-deposit-ledger-shape/FINDINGS.md）：该资产 system address →
 *   本账户的 `spotTransfer`，无手续费，hash 与 HyperEVM tx 无关 ⇒ 按「来源 + 目的 + token + 时间下限 +
 *   金额相等」匹配，同样按账本 hash 去重。
 * 文档：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions
 */
import { safeBNNullable } from "@sigla/shared-kernel";

import type { FundsLedgerEntry } from "../ledger/FundsLedgerEntry";
import type { CreditingDepositFlow, DepositFlow, DepositFlowCredit } from "./DepositFlow";

export interface DepositCreditMatchContext {
  /** 本账户（master）地址。 */
  readonly account: string;
  /** 当前网络的 CoreDepositWallet（CCTP forward 入账的 `send.user`）。 */
  readonly coreDepositWallet: string;
  /** 已被之前的 Flow 认领过的账本 hash（小写）。 */
  readonly consumedHashes: readonly string[];
}

/** CCTP 时间下限的时钟偏差容差：客户端 `submittedAt` 与 HL 账本 `time` 不同源（FINDINGS §4）。 */
export const DEPOSIT_LEDGER_CLOCK_SKEW_MS = 60_000;

/** 在账本条目里找本次 Flow 的入账；只对 `crediting` 的 Flow 有意义，找不到返回 `null`。 */
export function matchDepositCredit(
  flow: DepositFlow,
  entries: readonly FundsLedgerEntry[],
  context: DepositCreditMatchContext,
): DepositFlowCredit | null {
  if (flow.stage !== "crediting") return null;
  const matched = entries
    .filter((entry) => isCreditFor(entry, flow, context))
    .sort((a, b) => a.time - b.time)[0];
  if (matched === undefined) return null;
  const { delta } = matched;
  return {
    ledgerHash: matched.hash.toLowerCase(),
    amount: delta.type === "deposit" || delta.type === "withdraw" ? delta.usdc : delta.amount,
    time: matched.time,
  };
}

function isCreditFor(
  entry: FundsLedgerEntry,
  flow: CreditingDepositFlow,
  context: DepositCreditMatchContext,
): boolean {
  switch (flow.routeId) {
    case "legacy-bridge":
      return isLegacyCredit(entry, flow.txHash);
    case "cctp":
      return isCctpCredit(entry, flow, context);
    case "hyperevm":
      return isHyperEvmCredit(entry, flow, context);
  }
}

function isLegacyCredit(entry: FundsLedgerEntry, txHash: string): boolean {
  return entry.delta.type === "deposit" && entry.hash.toLowerCase() === txHash.toLowerCase();
}

/**
 * 两条「按来源 + 金额」匹配的路线（CCTP / HyperEVM）共用的门槛：目的地是本账户、不早于提交时刻减时钟容差、
 * 账本 hash 未被认领。各路线只补自己的 delta 类型 / 来源地址 / token / 金额判据。
 */
function isFreshCreditToAccount(
  entry: FundsLedgerEntry,
  destination: string,
  flow: CreditingDepositFlow,
  context: DepositCreditMatchContext,
): boolean {
  if (destination.toLowerCase() !== context.account.toLowerCase()) return false;
  if (entry.time < flow.submittedAt - DEPOSIT_LEDGER_CLOCK_SKEW_MS) return false;
  return !context.consumedHashes.includes(entry.hash.toLowerCase());
}

function isHyperEvmCredit(
  entry: FundsLedgerEntry,
  flow: CreditingDepositFlow,
  context: DepositCreditMatchContext,
): boolean {
  const { delta } = entry;
  if (delta.type !== "spotTransfer" || flow.coreSystemAddress === null) return false;
  if (delta.user.toLowerCase() !== flow.coreSystemAddress.toLowerCase()) return false;
  if (delta.token !== flow.asset) return false;
  if (!isFreshCreditToAccount(entry, delta.destination, flow, context)) return false;
  const credited = safeBNNullable(delta.amount);
  const submitted = safeBNNullable(flow.amount);
  // 无手续费：到账额严格等于提交额。
  return credited !== null && submitted !== null && credited.eq(submitted);
}

function isCctpCredit(
  entry: FundsLedgerEntry,
  flow: CreditingDepositFlow,
  context: DepositCreditMatchContext,
): boolean {
  const { delta } = entry;
  if (delta.type !== "send") return false;
  if (delta.user.toLowerCase() !== context.coreDepositWallet.toLowerCase()) return false;
  if (delta.token !== "USDC") return false;
  if (!isFreshCreditToAccount(entry, delta.destination, flow, context)) return false;
  const credited = safeBNNullable(delta.amount);
  const submitted = safeBNNullable(flow.amount);
  const maxFee = safeBNNullable(flow.maxFeeUsdc);
  if (credited === null || submitted === null || maxFee === null) return false;
  // Circle 实扣 `feeExecuted ≤ maxFee` ⇒ 到账额落在 [提交额 − maxFee, 提交额]。
  return credited.lte(submitted) && credited.gte(submitted.minus(maxFee));
}
