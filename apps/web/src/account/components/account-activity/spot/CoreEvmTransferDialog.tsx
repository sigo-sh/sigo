import { useState } from "react";
import type { I18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import BigNumber from "bignumber.js";

import { useMasterAddress } from "@sigla/account";
import {
  useCoreEvmTransfer,
  type CoreEvmTransferAsset,
  type CoreEvmTransferDirection,
  type CoreEvmTransferGateBlock,
} from "@sigla/funds";
import { coreEvmTransferBalanceText } from "@sigla/funds/shell";
import { shortenAddress, withThousands } from "@sigla/shared-kernel";
import { Dialog, DialogDescription, DialogHeader, DialogTitle } from "@sigla/uikit/ui/dialog";
import { FlatDialogContent } from "@sigla/uikit/ui/flat";

import {
  fundingAmountPresets,
  FundingAmountWell,
  FundingCta,
  FundingNote,
  FundingSummary,
  FundingTransferRoute,
} from "@/pages/funding";

import { CoreEvmTransferAssetField } from "./CoreEvmTransferAssetField";
import type { CoreEvmTransferAssetOption } from "./coreEvmTransferAssetOptions";
import { CoreEvmTransferFlowStatus } from "./CoreEvmTransferFlowStatus";

const ZERO = new BigNumber(0);

interface CoreEvmTransferDialogProps {
  /** 打开时预选的币种（余额行点进来 = 那一行；Portfolio 顶栏 = USDC，同官方）。 */
  readonly initialAsset: CoreEvmTransferAssetOption;
  /** 币种下拉候选集（用户持有且已链接 HyperEVM 的 spot 余额）；只有一项时退化为只读文本。 */
  readonly assetOptions: readonly CoreEvmTransferAssetOption[];
  readonly coreHypeBalance: BigNumber;
  readonly refreshCoreBalances: () => Promise<void>;
  /** Hide Balances 开关：下拉里的 USDC 估值同 Balances 表一样打码（SIGLA-1293）。 */
  readonly maskBalances?: boolean;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

/** gas 用量是 HYPE token 数量（8dp wei 口径），不是 quote 金额，不走 ADR-0132 四门。 */
function formatHypeGas(value: BigNumber): string {
  // eslint-disable-next-line quote-format-gate/no-manual-quote-rounding -- HYPE 是 token 数量（8dp），非 quote 金额
  return withThousands(value.toFixed(8));
}

function gasMissingText(i18n: I18n, missingHype: BigNumber): string {
  const missing = formatHypeGas(missingHype);
  return i18n._(msg`Insufficient HYPE for gas. Missing ${missing} HYPE`);
}

function transferCtaText(i18n: I18n, amount: string, symbol: string): string {
  return i18n._(msg`Transfer ${amount} ${symbol}`);
}

/**
 * Spot→EVM 提交前闸挡下的原因：都发生在签名之前，确定什么都没发出。USDC 四条与 HyperEVM 提现表单同一条链上动作，
 * 文案逐字共用（ADR-0159 决策 9）；普通 ERC-20 是到账调用模拟会 revert（ADR-0238）。
 */
function gateBlockedText(reason: CoreEvmTransferGateBlock): React.ReactNode {
  switch (reason) {
    case "linkedTransferReverts":
      return (
        <Trans>
          The token contract on HyperEVM would reject this transfer right now. Nothing was sent.
        </Trans>
      );
    case "coreDepositWalletPaused":
      return <Trans>Circle has paused USDC withdrawals to HyperEVM. Nothing was sent.</Trans>;
    case "usdcPaused":
      return <Trans>Circle has paused USDC on HyperEVM. Nothing was sent.</Trans>;
    case "recipientBlacklisted":
      return <Trans>This address can&apos;t receive USDC on HyperEVM. Nothing was sent.</Trans>;
    case "unreadable":
      return (
        <Trans>
          We couldn&apos;t check HyperEVM before sending. Nothing was sent — try again in a moment.
        </Trans>
      );
    default: {
      const exhaustive: never = reason;
      return exhaustive;
    }
  }
}

export function CoreEvmTransferDialog({
  initialAsset,
  assetOptions,
  coreHypeBalance,
  refreshCoreBalances,
  maskBalances = false,
  open,
  onOpenChange,
}: CoreEvmTransferDialogProps) {
  // 选中的是**哪个资产**（身份）存 state，Core 余额每帧从候选集现取（WS 推送持续更新）。
  const [selectedAsset, setSelectedAsset] = useState(initialAsset);
  // 方向是用户意图，换币种不重置（官方同）；表单按币种重挂，方向从这里带进去。
  const [direction, setDirection] = useState<CoreEvmTransferDirection>("coreToEvm");
  const liveAsset = assetOptions.find(
    (option) => option.asset.tokenIndex === selectedAsset.asset.tokenIndex,
  );
  // 选中币从候选集消失（余额归零后 HL 不再下发该行）时不回落到别的币——同 Send 弹窗口径，额度按 0。
  const coreBalance = liveAsset?.coreBalance ?? ZERO;
  const asset = selectedAsset.asset;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <FlatDialogContent data-testid="core-evm-transfer-dialog">
        <DialogHeader>
          <DialogTitle>
            <Trans>Transfer EVM · Core</Trans>
          </DialogTitle>
          <DialogDescription>
            <Trans>Move tokens between HyperCore and HyperEVM.</Trans>
          </DialogDescription>
        </DialogHeader>
        {/* 换币种 = 换资产：内核的报价 / 提交态都按 token 建，重挂比逐字段清理更不易漏。 */}
        <CoreEvmTransferForm
          key={asset.tokenIndex}
          asset={asset}
          coreBalance={coreBalance}
          coreHypeBalance={coreHypeBalance}
          refreshCoreBalances={refreshCoreBalances}
          direction={direction}
          onDirectionChange={setDirection}
          assetField={
            <CoreEvmTransferAssetField
              selected={selectedAsset}
              options={assetOptions}
              direction={direction}
              maskBalances={maskBalances}
              onSelect={setSelectedAsset}
            />
          }
          onClose={() => onOpenChange(false)}
        />
      </FlatDialogContent>
    </Dialog>
  );
}

function CoreEvmTransferForm({
  asset,
  coreBalance,
  coreHypeBalance,
  refreshCoreBalances,
  direction,
  onDirectionChange,
  assetField,
  onClose,
}: {
  readonly asset: CoreEvmTransferAsset;
  readonly coreBalance: BigNumber;
  readonly coreHypeBalance: BigNumber;
  readonly refreshCoreBalances: () => Promise<void>;
  readonly direction: CoreEvmTransferDirection;
  readonly onDirectionChange: (direction: CoreEvmTransferDirection) => void;
  readonly assetField: React.ReactNode;
  readonly onClose: () => void;
}) {
  const { t, i18n } = useLingui();
  const [amount, setAmount] = useState("");
  const control = useCoreEvmTransfer({
    asset,
    coreBalance,
    coreHypeBalance,
    refreshCoreBalances,
    initialDirection: direction,
  });
  const validation = control.validate(direction, amount);
  const sourceBalance = control.sourceBalance(direction);
  const sourceBalanceText = coreEvmTransferBalanceText(asset, sourceBalance);
  const maximum = control.maximum(direction);
  const amountError = !validation.amount.valid
    ? validation.amount.reason === "unrepresentable"
      ? t`Amount cannot be represented on both Core and EVM without burning a decimal tail`
      : validation.amount.reason === "insufficientBalance"
        ? t`Amount exceeds the source balance`
        : amount.length > 0
          ? t`Enter a finite amount greater than zero`
          : null
    : null;
  const gasError =
    validation.gas?.valid === false ? gasMissingText(i18n, validation.gas.missingHype) : null;
  const canSubmit =
    control.isEnabled &&
    validation.amount.valid &&
    validation.gas?.valid === true &&
    !control.isPending;

  const changeDirection = (value: string): void => {
    if (value !== "coreToEvm" && value !== "evmToCore") return;
    onDirectionChange(value);
    setAmount("");
    control.reset();
    control.quoteGas(value, "");
  };

  const changeAmount = (value: string): void => {
    setAmount(value);
    control.quoteGas(direction, value);
  };

  const transferMore = (): void => {
    control.finish();
    setAmount("");
    control.quoteGas(direction, "");
  };

  const submit = (): void => {
    if (!canSubmit) return;
    void control.submit(direction, amount);
  };

  const masterAddress = useMasterAddress();
  const evmBalance = control.evmBalances?.token ?? null;
  const coreBalanceText = coreEvmTransferBalanceText(asset, coreBalance);
  const evmBalanceText = coreEvmTransferBalanceText(asset, evmBalance);
  const decimals = asset.transferableDecimals;
  const coin = asset.displayName;
  const core = {
    label: t`HyperCore`,
    caption: t`Spot balance`,
    balance: `${withThousands(coreBalanceText ?? "")} ${asset.displayName}`,
  };
  const evm = {
    label: t`HyperEVM`,
    caption: masterAddress === null ? "" : shortenAddress(masterAddress),
    balance:
      evmBalanceText === null ? "—" : `${withThousands(evmBalanceText)} ${asset.displayName}`,
  };
  const [from, to] = direction === "coreToEvm" ? [core, evm] : [evm, core];
  const gasText = control.isGasLoading
    ? t`Estimating gas…`
    : control.gasQuote
      ? `${formatHypeGas(control.gasQuote.costHype)} HYPE`
      : "—";
  const inlineError = amountError ?? gasError;
  const ctaLabel = control.isPending
    ? t`Confirming…`
    : amount.trim() === ""
      ? t`Enter an amount`
      : transferCtaText(i18n, amount.trim(), asset.displayName);

  // 签名之后由账户内划转 Flow 接管（ADR-0238）：关弹窗 / 刷新后重开看到的是进度或结论，不是第二张表单。
  return control.flow !== null && control.flow.phase !== "signing" ? (
    <CoreEvmTransferFlowStatus
      flow={control.flow}
      onClose={onClose}
      onDone={() => {
        control.finish();
        onClose();
      }}
      onTransferMore={transferMore}
      onEndTracking={() => control.endTracking()}
    />
  ) : (
    <div className="flex flex-col gap-2.5">
      {assetField}
      <FundingTransferRoute
        from={from}
        to={to}
        onFlip={() => changeDirection(direction === "coreToEvm" ? "evmToCore" : "coreToEvm")}
        testId="core-evm-transfer-route"
      />
      <FundingAmountWell
        value={amount}
        onChange={changeAmount}
        symbol={asset.displayName}
        presets={maximum === null ? null : fundingAmountPresets(maximum, decimals, t`Max`)}
        available={sourceBalanceText === null ? null : withThousands(sourceBalanceText)}
        error={inlineError}
        decimals={decimals}
        testId="core-evm-transfer-amount"
      />
      <FundingSummary
        rows={[
          {
            label: t`Gas fee`,
            value: gasText,
            testId: "core-evm-transfer-gas",
          },
          { label: t`Est. arrival`, value: t`~2 seconds` },
          {
            label: t`You'll receive`,
            value: `${amount.trim() === "" ? "0" : amount.trim()} ${asset.displayName}`,
            strong: true,
          },
        ]}
      />
      <FundingNote>
        <Trans>
          HyperEVM transactions pay gas in HYPE. Keep a small HYPE balance on HyperEVM to move
          tokens back.
        </Trans>
      </FundingNote>
      {asset.kind === "erc20" && direction === "coreToEvm" ? (
        <FundingNote>
          <Trans>
            HyperCore credits {coin} by calling its HyperEVM contract. Hyperliquid notes:
            &ldquo;There are no guarantees about what the transfer call does on the EVM.&rdquo; We
            check the contract before you sign and again when it arrives.
          </Trans>
        </FundingNote>
      ) : null}
      {control.submitFailure !== null ? (
        <p className="text-destructive text-label" role="alert">
          {control.submitFailure.reason === "gateBlocked" ? (
            gateBlockedText(control.submitFailure.block)
          ) : (
            <Trans>Transfer failed. Nothing was sent — review balances and retry.</Trans>
          )}
        </p>
      ) : null}
      <FundingCta
        type="button"
        data-testid="core-evm-transfer-confirm"
        loading={control.isPending}
        disabled={!canSubmit}
        onClick={() => void submit()}
      >
        {ctaLabel}
      </FundingCta>
    </div>
  );
}
