/**
 * InternalTransferForm — Perps ⇄ Spot 的 USDC 划转（jojo 稿 `Transfer USDC`，与 Deposit / Withdraw 同一套区块）：
 * From / To 路线卡（中间换向钮）→ 金额井（25% / 50% / Max）→ 划转后两侧余额 → 注记 → CTA。
 *
 * 稿 summary 里的「Fee: Free」与副标题「instant and free」HL 文档未写明（usdClassTransfer 条目只说
 * 「transfer USDC from spot wallet to perp wallet and vice versa」），刻意不画。
 */
import { useState } from "react";
import type { I18n } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type BigNumber from "bignumber.js";

import type { InternalTransferDirection } from "@sigla/funds";
import { internalTransferForm } from "@sigla/funds/shell";
import { formatCapacityQuote, isAmbiguousUserSignedWrite } from "@sigla/shared-kernel";
import { maskBalance } from "@sigla/trade-settings";
import { FieldError } from "@sigla/uikit/ui/field";

import { useMaskBalances } from "@/account";
import { UnconfirmedWriteNotice } from "@/platform/wallet/UnconfirmedWriteNotice";

import { fundingAmountPresets } from "../fundingAmountInput";
import {
  FundingAmountWell,
  FundingCta,
  FundingNote,
  FundingSummary,
  FundingTransferRoute,
} from "../FundingFormBlocks";

/** USDC 在 HL usdClassTransfer 上的协议精度（与 validateInternalTransferAmount 的 6dp 截断同源）。 */
const USDC_DECIMALS = 6;

interface InternalTransferFormProps {
  readonly balances: {
    readonly spotAvailableUsdc: BigNumber;
    readonly perpsWithdrawableUsdc: BigNumber;
  };
  readonly pending: boolean;
  readonly error: Error | null;
  /** 打开弹窗时的方向预设（SIGLA-1282 `Transfer to Perps` 入口用）；未传 / null = 维持原默认 `perps-to-spot`。 */
  readonly initialDirection?: InternalTransferDirection | null;
  readonly onSubmit: (vars: {
    readonly amountUsdc: string;
    readonly direction: InternalTransferDirection;
  }) => void;
}

function oppositeDirection(direction: InternalTransferDirection): InternalTransferDirection {
  return direction === "spot-to-perps" ? "perps-to-spot" : "spot-to-perps";
}

/** 两侧余额与划转后余额都是「还能动用多少」的容量口径：走 FLOOR 门，与金额井可用额同一个数。 */
function usdcText(value: BigNumber): string {
  return `${formatCapacityQuote(value)} USDC`;
}

function transferCtaLabel(i18n: I18n, amount: string): string {
  return i18n._(msg({ message: `Transfer ${ph({ amount })} USDC` }));
}

export function InternalTransferForm({
  balances,
  pending,
  error,
  initialDirection,
  onSubmit,
}: InternalTransferFormProps) {
  const { t, i18n } = useLingui();
  const maskBalances = useMaskBalances();
  const [direction, setDirection] = useState<InternalTransferDirection>(
    initialDirection ?? "perps-to-spot",
  );
  const [amount, setAmount] = useState("");
  const trimmedAmount = amount.trim();
  const {
    available: availableBalance,
    issue,
    after,
  } = internalTransferForm({
    amount: trimmedAmount,
    direction,
    balances: { perps: balances.perpsWithdrawableUsdc, spot: balances.spotAvailableUsdc },
  });
  // 结果未确认（超时 / 断线）时 HL 可能已受理：同一表单不允许一键重发，关闭弹窗重开才复位。
  const unconfirmed = isAmbiguousUserSignedWrite(error);
  const canSubmit = issue === null && !pending && !unconfirmed;
  const perps = {
    label: t`Perps`,
    caption: t`Trading account`,
    balance: maskBalance(usdcText(balances.perpsWithdrawableUsdc), maskBalances),
  };
  const spot = {
    label: t`Spot`,
    caption: t`Spot balance`,
    balance: maskBalance(usdcText(balances.spotAvailableUsdc), maskBalances),
  };
  const [from, to] = direction === "perps-to-spot" ? [perps, spot] : [spot, perps];

  const ctaLabel =
    issue === "empty" || issue === "nan"
      ? t`Enter an amount`
      : issue === "non-positive"
        ? t`Amount must be greater than zero`
        : issue === "exceeds-balance"
          ? t`Insufficient balance`
          : transferCtaLabel(i18n, trimmedAmount);

  const handleSubmit = () => {
    if (!canSubmit) return;
    onSubmit({ amountUsdc: trimmedAmount, direction });
  };

  return (
    <div className="flex flex-col gap-2.5">
      <FundingTransferRoute
        from={from}
        to={to}
        onFlip={() => {
          setDirection(oppositeDirection(direction));
          setAmount("");
        }}
        testId="internal-transfer-route"
      />

      <FundingAmountWell
        value={amount}
        onChange={setAmount}
        symbol="USDC"
        presets={fundingAmountPresets(availableBalance, USDC_DECIMALS, t`Max`)}
        available={maskBalance(formatCapacityQuote(availableBalance), maskBalances)}
        error={issue === "exceeds-balance" ? t`Exceeds available balance` : null}
        decimals={USDC_DECIMALS}
        testId="internal-transfer-amount-input"
      />

      <FundingSummary
        rows={[
          {
            label: t`Perps balance after`,
            value: maskBalance(usdcText(after.perps), maskBalances),
          },
          {
            label: t`Spot balance after`,
            value: maskBalance(usdcText(after.spot), maskBalances),
            strong: true,
          },
        ]}
      />

      <FundingNote>
        {direction === "perps-to-spot"
          ? t`Moving USDC out of Perps lowers the collateral backing your cross positions.`
          : t`USDC moved into Perps can be used as cross margin.`}
      </FundingNote>

      {unconfirmed ? (
        <UnconfirmedWriteNotice />
      ) : (
        error && <FieldError className="text-label leading-4">{error.message}</FieldError>
      )}

      <FundingCta
        loading={pending}
        disabled={!canSubmit}
        onClick={handleSubmit}
        data-testid="internal-transfer-submit"
      >
        {ctaLabel}
      </FundingCta>
    </div>
  );
}
