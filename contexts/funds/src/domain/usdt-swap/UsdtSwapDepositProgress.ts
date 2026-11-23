/**
 * UsdtSwapDepositProgress — USDT 兑换充值三步（approve / swap / deposit）对外发布的状态机（SIGLA-879）。
 *
 * 纯 reducer：编排器（`application/UsdtSwapDepositRunner`）只发事件，壳只读结果。
 * 关键语义：
 * - `approve` 在 allowance 已足额时是 `skipped`（不是 done——没发生过签名）。
 * - swap 已确认（钱包 USDC 余额增量已观测）后 deposit 失败 ⇒ `receivedUsdc` 保留，壳必须告知
 *   「资金已是钱包里的 USDC」并允许 {@link UsdtSwapDepositEvent} `retryDeposit`；此时绝不能引导用户
 *   重走整条 swap（会再花一笔 USDT）。
 * - swap 交易已发出但结果无法确认（`unconfirmed`）⇒ 资金可能是 USDT 也可能已是 USDC，只能让用户
 *   先核钱包，不给自动重试。
 */
export type UsdtSwapStep = "approve" | "swap" | "deposit";

export type UsdtSwapStepStatus = "idle" | "pending" | "done" | "skipped" | "failed";

export type UsdtSwapDepositFailure =
  /** 签名前：LI.FI quote 读不到 / 被本端校验拒绝 / 最坏到手额不够 deposit 最小额。零签名。 */
  | {
      readonly step: "quote";
      readonly reason: "unavailable" | "invalid" | "output-below-deposit-minimum" | "price-moved";
    }
  | {
      readonly step: "approve";
      readonly reason: "not-submitted" | "reverted" | "unconfirmed";
      readonly error?: unknown;
    }
  | {
      readonly step: "swap";
      readonly reason: "not-submitted" | "reverted" | "unconfirmed";
      readonly error?: unknown;
    }
  /**
   * `not-submitted` = 确定没发出（拒签 / 切链失败 / gas 不足 / 金额门）⇒ 可单独重试；
   * `unconfirmed` = 可能已发出 ⇒ 只能让用户先核充值历史，不给重试（防同一笔 USDC 充两次）。
   */
  | {
      readonly step: "deposit";
      readonly reason: "not-submitted" | "unconfirmed";
      readonly error?: unknown;
    };

export interface UsdtSwapDepositProgress {
  readonly approve: UsdtSwapStepStatus;
  readonly swap: UsdtSwapStepStatus;
  readonly deposit: UsdtSwapStepStatus;
  /** swap 后钱包实际增加的 USDC（human 十进制串）= deposit 金额；swap 确认前为 null。 */
  readonly receivedUsdc: string | null;
  readonly failure: UsdtSwapDepositFailure | null;
}

export type UsdtSwapDepositEvent =
  | { readonly type: "start" }
  | { readonly type: "approve-skipped" }
  | { readonly type: "approve-done" }
  | { readonly type: "swap-done"; readonly receivedUsdc: string }
  | { readonly type: "deposit-done" }
  | { readonly type: "retry-deposit" }
  | { readonly type: "failed"; readonly failure: UsdtSwapDepositFailure };

export const IDLE_USDT_SWAP_DEPOSIT: UsdtSwapDepositProgress = {
  approve: "idle",
  swap: "idle",
  deposit: "idle",
  receivedUsdc: null,
  failure: null,
};

export function advanceUsdtSwapDeposit(
  progress: UsdtSwapDepositProgress,
  event: UsdtSwapDepositEvent,
): UsdtSwapDepositProgress {
  switch (event.type) {
    case "start":
      return { ...IDLE_USDT_SWAP_DEPOSIT, approve: "pending" };
    case "approve-skipped":
      return { ...progress, approve: "skipped", swap: "pending" };
    case "approve-done":
      return { ...progress, approve: "done", swap: "pending" };
    case "swap-done":
      return { ...progress, swap: "done", deposit: "pending", receivedUsdc: event.receivedUsdc };
    case "deposit-done":
      return { ...progress, deposit: "done", failure: null };
    case "retry-deposit":
      // 只有「swap 已确认、deposit 失败」这一态可以重试 deposit；其它态忽略，防止跳过 swap。
      if (!canRetryUsdtSwapDeposit(progress)) return progress;
      return { ...progress, deposit: "pending", failure: null };
    case "failed": {
      const { step } = event.failure;
      // quote 阶段失败时三步都没开始——回到全 idle，只留失败原因。
      if (step === "quote") return { ...IDLE_USDT_SWAP_DEPOSIT, failure: event.failure };
      return { ...progress, [step]: "failed", failure: event.failure };
    }
  }
}

export type UsdtSwapDepositPhase = "idle" | "running" | "deposited" | "failed";

export function usdtSwapDepositPhase(progress: UsdtSwapDepositProgress): UsdtSwapDepositPhase {
  if (progress.failure !== null) return "failed";
  if (progress.deposit === "done") return "deposited";
  if (progress.approve === "idle") return "idle";
  return "running";
}

/** swap 已确认、仅 deposit 失败 ⇒ 资金是钱包里的 USDC，可单独重试 deposit。 */
export function canRetryUsdtSwapDeposit(progress: UsdtSwapDepositProgress): boolean {
  return (
    progress.swap === "done" &&
    progress.deposit === "failed" &&
    progress.failure?.step === "deposit" &&
    progress.failure.reason === "not-submitted" &&
    progress.receivedUsdc !== null
  );
}

/**
 * 能否（重新）发起整条 approve → swap → deposit。只有「USDT 一定还在钱包里」时才行：从未开始、
 * quote / approve 阶段失败、swap 未提交或已回滚。swap 结果未确认或已确认（deposit 待重试 / 已完成）
 * 时再走一遍会多花一笔 USDT ⇒ 禁止。
 */
export function canStartUsdtSwapDeposit(progress: UsdtSwapDepositProgress): boolean {
  const { failure } = progress;
  if (failure === null) return progress.approve === "idle";
  if (failure.step === "quote" || failure.step === "approve") return true;
  if (failure.step === "swap") return failure.reason !== "unconfirmed";
  return false;
}
