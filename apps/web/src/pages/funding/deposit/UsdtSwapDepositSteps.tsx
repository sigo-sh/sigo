/**
 * UsdtSwapDepositSteps — USDT 兑换充值三步状态 + 失败说明（SIGLA-879）。
 *
 * 纯渲染 `@sigla/funds` 发布的 `UsdtSwapDepositProgress`；未开始且无失败时不渲染。失败文案按
 * 「资金此刻是什么形态」分三类：仍是 USDT（可整条重来）/ 已是钱包 USDC（重试充值）/ 未知（先核钱包）。
 */
import type { I18n } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type {
  UsdtSwapDepositFailure,
  UsdtSwapDepositProgress,
  UsdtSwapStep,
  UsdtSwapStepStatus,
} from "@sigla/funds";
import { cn } from "@sigla/uikit";

function stepLabel(i18n: I18n, step: UsdtSwapStep): string {
  switch (step) {
    case "approve":
      return i18n._(msg`Approve USDT`);
    case "swap":
      return i18n._(msg`Swap USDT for USDC`);
    case "deposit":
      return i18n._(msg`Deposit USDC`);
  }
}

function statusLabel(i18n: I18n, status: UsdtSwapStepStatus): string {
  switch (status) {
    case "idle":
      return i18n._(msg`Waiting`);
    case "pending":
      return i18n._(msg`In progress…`);
    case "done":
      return i18n._(msg`Done`);
    case "skipped":
      return i18n._(msg`Already approved`);
    case "failed":
      return i18n._(msg`Failed`);
  }
}

function quoteFailureText(
  i18n: I18n,
  reason: Extract<UsdtSwapDepositFailure, { step: "quote" }>["reason"],
): string {
  switch (reason) {
    case "output-below-deposit-minimum":
      return i18n._(
        msg`The latest quote no longer covers the deposit minimum. Increase the amount.`,
      );
    case "price-moved":
      return i18n._(
        msg`The price moved beyond the quote you confirmed. No transaction was sent — review the new quote and try again.`,
      );
    case "unavailable":
    case "invalid":
      return i18n._(
        msg`Couldn't get a valid swap quote. No transaction was sent — try again later.`,
      );
  }
}

function failureText(
  i18n: I18n,
  failure: UsdtSwapDepositFailure,
  receivedUsdc: string | null,
): string {
  switch (failure.step) {
    case "quote":
      return quoteFailureText(i18n, failure.reason);
    case "approve":
      return i18n._(
        msg`The approval didn't go through. Your USDT hasn't moved — you can try again.`,
      );
    case "swap":
      return failure.reason === "unconfirmed"
        ? i18n._(
            msg`The swap was sent but couldn't be confirmed. Check your wallet before trying again — your funds may already be USDC.`,
          )
        : i18n._(msg`The swap didn't go through. Your USDT is still in your wallet.`);
    case "deposit":
      if (failure.reason === "unconfirmed") {
        return i18n._(
          msg({
            message: `Swap completed — ${ph({ amount: receivedUsdc ?? "" })} USDC reached your wallet, but the deposit may already have been sent. Check your deposit history before depositing again.`,
          }),
        );
      }
      return i18n._(
        msg({
          message: `Swap completed — ${ph({ amount: receivedUsdc ?? "" })} USDC is now in your wallet. Retry the deposit to move it to Hyperliquid.`,
        }),
      );
  }
}

const STEPS: readonly UsdtSwapStep[] = ["approve", "swap", "deposit"];

export function UsdtSwapDepositSteps({ progress }: { readonly progress: UsdtSwapDepositProgress }) {
  const { i18n } = useLingui();
  const started = STEPS.some((step) => progress[step] !== "idle");
  if (!started && progress.failure === null) return null;

  return (
    <div className="flex flex-col gap-2" data-testid="deposit-usdt-swap-steps">
      {started ? (
        <ol className="text-label flex flex-col gap-1.5 leading-4">
          {STEPS.map((step) => (
            <li
              key={step}
              className="flex items-center justify-between gap-2"
              data-testid={`deposit-usdt-swap-step-${step}`}
              data-status={progress[step]}
            >
              <span className="text-muted-foreground">{stepLabel(i18n, step)}</span>
              <span
                className={cn(
                  "text-foreground",
                  progress[step] === "failed" && "text-short",
                  progress[step] === "done" && "text-long",
                )}
              >
                {statusLabel(i18n, progress[step])}
              </span>
            </li>
          ))}
        </ol>
      ) : null}
      {progress.failure !== null ? (
        <p
          className="text-short text-label leading-4"
          role="alert"
          data-testid="deposit-usdt-swap-failure"
        >
          {failureText(i18n, progress.failure, progress.receivedUsdc)}
        </p>
      ) : null}
    </div>
  );
}
