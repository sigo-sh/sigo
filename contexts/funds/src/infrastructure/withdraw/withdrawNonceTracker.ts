/**
 * withdrawNonceTracker — 记下本次提现 action 的签名 nonce（Withdrawal Flow 的精确关联键，
 * docs/spikes/hl-withdraw-shape/FINDINGS.md §4「前提」）。
 *
 * HL SDK 每个 action 在签名前调一次 `nonceManager`（同一钱包串行加锁），HL 回包里不带 nonce。
 * 执行器进入每个 user-signed action 前先发布进度，故「进度处于 withdraw 时取到的 nonce」
 * 就是提现 action 的 nonce；分离账户先签的 spot→perp 划转不会被误记。
 */
import { nextFundsNonce } from "../FundsExchangeClient";
import type { WithdrawProgress } from "./WithdrawExecutor";

export interface WithdrawNonceTracker {
  /** 交给 `createFundsExchange` 的 nonce 源。 */
  readonly nonceManager: () => number;
  /** 接在执行器的 `onProgress` 上。 */
  readonly onProgress: (progress: WithdrawProgress) => void;
  /** 提现 action 的签名 nonce；尚未进入提现 action 为 `null`。 */
  readonly withdrawNonce: () => number | null;
}

export function createWithdrawNonceTracker(
  next: () => number = nextFundsNonce,
): WithdrawNonceTracker {
  let phase: WithdrawProgress["phase"] | null = null;
  let withdrawNonce: number | null = null;
  return {
    nonceManager: () => {
      const nonce = next();
      if (phase === "withdraw") withdrawNonce = nonce;
      return nonce;
    },
    onProgress: (progress) => {
      phase = progress.phase;
    },
    withdrawNonce: () => withdrawNonce,
  };
}
