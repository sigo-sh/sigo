/**
 * UsdtSwapDepositRunner — USDT 兑换充值编排（SIGLA-879，ADR-0145 决策 5）。
 *
 * 顺序：取新鲜 quote（本端校验）→ 最坏到手额够 deposit 最小额 → allowance 不足才 approve **精确**
 * fromAmount 并等确认 → 发 swap 并等确认 → **以钱包 USDC 余额增量为准**确认产出 → 用该增量执行
 * 当前默认 USDC deposit route。产出只回到用户钱包，从不直接打给 bridge2（收款方由 quote ACL 钉死）。
 *
 * deposit 金额取实测增量而非 quote 预估；swap 等待期间若恰有别的 USDC 转入，会被一并充进用户自己的
 * HL 账户（仍是本人资金、本人账户，且增量门槛 ≥ `toAmountMin` 已挡住「无关小额入账冒充产出」）。
 *
 * 每一步经 {@link advanceUsdtSwapDeposit} 发布；swap 已确认后 deposit 失败 ⇒ 停在可 `retryDeposit`
 * 的态，重试只重发 deposit，不重走 swap。
 */
import BigNumber from "bignumber.js";
import type { Hex } from "viem";

import type { Address } from "@sigla/shared-kernel";

import { InvalidDepositAmountError } from "../domain/deposit/DepositError";
import { usdtSwapOutputCoversDeposit } from "../domain/usdt-swap/usdtSwapAmount";
import {
  advanceUsdtSwapDeposit,
  canRetryUsdtSwapDeposit,
  IDLE_USDT_SWAP_DEPOSIT,
  type UsdtSwapDepositEvent,
  type UsdtSwapDepositProgress,
} from "../domain/usdt-swap/UsdtSwapDepositProgress";
import type { UsdtSwapQuote, UsdtSwapTransaction } from "../domain/usdt-swap/UsdtSwapQuote";
import { classifyFundingError } from "./fundingError";
import { waitForIncreasedBalance, type BalanceConfirmationPolicy } from "./waitForBalanceIncrease";

export interface UsdtSwapDepositPorts {
  /** 失败抛错；`kind: "invalid"` 的错误（quote 被 ACL 拒收）映射成 `invalid`，其余一律 `unavailable`。 */
  fetchQuote(): Promise<UsdtSwapQuote>;
  readAllowance(spender: Address): Promise<bigint>;
  sendApprove(spender: Address, amountUnits: bigint): Promise<Hex>;
  sendSwap(transaction: UsdtSwapTransaction): Promise<Hex>;
  waitForReceipt(hash: Hex): Promise<"success" | "reverted">;
  readUsdcBalance(): Promise<BigNumber>;
  /** 执行当前默认 USDC deposit route；抛错按 {@link isKnownNotSubmitted} 分档。 */
  deposit(amountUsdc: string): Promise<void>;
}

export interface UsdtSwapDepositRunnerOptions {
  /** 当前 deposit route 最小额；null（未知）⇒ 签名前 fail closed。 */
  readonly depositMinimumUsdc: string | null;
  /**
   * 用户确认时看到的 quote 的最少到手额。执行时重取的新 quote 预计到手额低于它 ⇒ 价格已走坏到超出用户
   * 接受的范围，不签（`price-moved`），让用户看新报价再确认。
   */
  readonly acceptedMinimumUsdc: string;
  readonly onProgress: (progress: UsdtSwapDepositProgress) => void;
  readonly balancePolicy?: BalanceConfirmationPolicy;
}

function isInvalidQuoteError(error: unknown): boolean {
  return (
    typeof error === "object" && error !== null && (error as { kind?: unknown }).kind === "invalid"
  );
}

/**
 * 钱包写请求失败时，只有能证明「交易没发出去」的错误才算未提交：拒签、切链失败、gas 不足 / gas 价变动
 * （节点在受理前拒绝）、本端金额门。其余（provider 回非法 hash、传输中断……）交易可能已广播 ⇒ 未确认。
 * swap / deposit 两腿把未确认当成「不许自动重来」，否则会再兑换一笔或把同一笔 USDC 充两次。
 */
function isKnownNotSubmitted(error: unknown): boolean {
  if (error instanceof InvalidDepositAmountError) return true;
  return classifyFundingError(error) !== "unknown";
}

type Emit = (event: UsdtSwapDepositEvent) => UsdtSwapDepositProgress;

interface ProgressTracker {
  readonly emit: Emit;
  current(): UsdtSwapDepositProgress;
}

function trackProgress(
  initial: UsdtSwapDepositProgress,
  onProgress: (progress: UsdtSwapDepositProgress) => void,
): ProgressTracker {
  let progress = initial;
  return {
    emit: (event) => {
      progress = advanceUsdtSwapDeposit(progress, event);
      onProgress(progress);
      return progress;
    },
    current: () => progress,
  };
}

/** receipt 等待本身失败（超时 / RPC 断）≠ 回滚：交易可能已上链，只能报「未确认」。 */
async function settle(
  ports: UsdtSwapDepositPorts,
  hash: Hex,
): Promise<"success" | "reverted" | "unconfirmed"> {
  try {
    return await ports.waitForReceipt(hash);
  } catch {
    return "unconfirmed";
  }
}

async function runDeposit(
  ports: UsdtSwapDepositPorts,
  emit: Emit,
  amountUsdc: string,
): Promise<UsdtSwapDepositProgress> {
  try {
    await ports.deposit(amountUsdc);
  } catch (error) {
    const reason = isKnownNotSubmitted(error) ? "not-submitted" : "unconfirmed";
    return emit({ type: "failed", failure: { step: "deposit", reason, error } });
  }
  return emit({ type: "deposit-done" });
}

async function approveIfNeeded(
  ports: UsdtSwapDepositPorts,
  emit: Emit,
  quote: UsdtSwapQuote,
): Promise<boolean> {
  let hash: Hex;
  try {
    const allowance = await ports.readAllowance(quote.approvalAddress);
    if (allowance >= quote.fromAmountUnits) {
      emit({ type: "approve-skipped" });
      return true;
    }
    hash = await ports.sendApprove(quote.approvalAddress, quote.fromAmountUnits);
  } catch (error) {
    const reason = isKnownNotSubmitted(error) ? "not-submitted" : "unconfirmed";
    emit({ type: "failed", failure: { step: "approve", reason, error } });
    return false;
  }
  const receipt = await settle(ports, hash);
  if (receipt !== "success") {
    emit({ type: "failed", failure: { step: "approve", reason: receipt } });
    return false;
  }
  emit({ type: "approve-done" });
  return true;
}

/** 返回钱包实际增加的 USDC；失败已发布，返回 null。 */
async function swap(
  ports: UsdtSwapDepositPorts,
  emit: Emit,
  quote: UsdtSwapQuote,
  policy: BalanceConfirmationPolicy | undefined,
): Promise<string | null> {
  let before: BigNumber;
  try {
    before = await ports.readUsdcBalance();
  } catch (error) {
    emit({ type: "failed", failure: { step: "swap", reason: "not-submitted", error } });
    return null;
  }
  let hash: Hex;
  try {
    hash = await ports.sendSwap(quote.transaction);
  } catch (error) {
    const reason = isKnownNotSubmitted(error) ? "not-submitted" : "unconfirmed";
    emit({ type: "failed", failure: { step: "swap", reason, error } });
    return null;
  }
  const receipt = await settle(ports, hash);
  if (receipt !== "success") {
    emit({ type: "failed", failure: { step: "swap", reason: receipt } });
    return null;
  }
  // 增量须 ≥ quote 最少到手额才算本笔产出落账——swap 期间无关的小额入账不会被误当成产出。
  const after = await waitForIncreasedBalance(
    () => ports.readUsdcBalance().catch(() => null),
    before,
    policy,
    new BigNumber(quote.toAmountMinUsdc),
  );
  if (after === null) {
    emit({ type: "failed", failure: { step: "swap", reason: "unconfirmed" } });
    return null;
  }
  return after.minus(before).toFixed();
}

export async function runUsdtSwapDeposit(
  ports: UsdtSwapDepositPorts,
  {
    depositMinimumUsdc,
    acceptedMinimumUsdc,
    onProgress,
    balancePolicy,
  }: UsdtSwapDepositRunnerOptions,
): Promise<UsdtSwapDepositProgress> {
  const tracker = trackProgress(IDLE_USDT_SWAP_DEPOSIT, onProgress);
  const { emit } = tracker;

  let quote: UsdtSwapQuote;
  try {
    quote = await ports.fetchQuote();
  } catch (error) {
    const reason = isInvalidQuoteError(error) ? "invalid" : "unavailable";
    return emit({ type: "failed", failure: { step: "quote", reason } });
  }
  if (new BigNumber(quote.toAmountUsdc).isLessThan(acceptedMinimumUsdc)) {
    return emit({ type: "failed", failure: { step: "quote", reason: "price-moved" } });
  }
  if (!usdtSwapOutputCoversDeposit(quote.toAmountMinUsdc, depositMinimumUsdc)) {
    return emit({
      type: "failed",
      failure: { step: "quote", reason: "output-below-deposit-minimum" },
    });
  }

  emit({ type: "start" });
  if (!(await approveIfNeeded(ports, emit, quote))) return tracker.current();

  const receivedUsdc = await swap(ports, emit, quote, balancePolicy);
  if (receivedUsdc === null) return tracker.current();

  emit({ type: "swap-done", receivedUsdc });
  return runDeposit(ports, emit, receivedUsdc);
}

/** swap 已确认、deposit 失败后的单独重试；其它态原样返回（不许借重试绕过 swap）。 */
export async function retryUsdtSwapDeposit(
  ports: UsdtSwapDepositPorts,
  progress: UsdtSwapDepositProgress,
  onProgress: (progress: UsdtSwapDepositProgress) => void,
): Promise<UsdtSwapDepositProgress> {
  if (!canRetryUsdtSwapDeposit(progress) || progress.receivedUsdc === null) return progress;
  const { emit } = trackProgress(progress, onProgress);
  emit({ type: "retry-deposit" });
  return runDeposit(ports, emit, progress.receivedUsdc);
}
