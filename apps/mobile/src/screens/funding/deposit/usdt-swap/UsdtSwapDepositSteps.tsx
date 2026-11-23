// USDT 兑换充值三步状态 + 失败说明（SIGLA-880，移植 web 同名件 SIGLA-879）。
//
// 纯渲染 `@sigla/funds` 发布的 `UsdtSwapDepositProgress`；未开始且无失败时不渲染。失败文案按
// 「资金此刻是什么形态」分三类：仍是 USDT（可整条重来）/ 已是钱包 USDC（重试充值）/ 未知（先核钱包）。
// 源串与 web 逐字相同——两壳同一套 Published Language，译文可直接对齐。
import { View } from "react-native";
import type { I18n } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type {
  UsdtSwapDepositFailure,
  UsdtSwapDepositProgress,
  UsdtSwapStep,
  UsdtSwapStepStatus,
} from "@sigla/funds";

import { FieldError, Row, type RowTone } from "../../../../ui";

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

const STATUS_TONE: Record<UsdtSwapStepStatus, RowTone | undefined> = {
  idle: undefined,
  pending: undefined,
  done: "long",
  skipped: undefined,
  failed: "short",
};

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
    <View testID="deposit-usdt-swap-steps" className="gap-2 px-1">
      {started &&
        STEPS.map((step) => (
          <View
            key={step}
            testID={`deposit-usdt-swap-step-${step}`}
            accessibilityValue={{ text: progress[step] }}
          >
            <Row
              size="xs"
              mono={false}
              label={stepLabel(i18n, step)}
              value={statusLabel(i18n, progress[step])}
              tone={STATUS_TONE[progress[step]]}
            />
          </View>
        ))}
      {progress.failure !== null && (
        <FieldError testID="deposit-usdt-swap-failure">
          {failureText(i18n, progress.failure, progress.receivedUsdc)}
        </FieldError>
      )}
    </View>
  );
}
