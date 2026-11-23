// UnitWithdrawPanel — Unit 资产提现面（SIGLA-877，移植 web `UnitWithdrawForm` SIGLA-876）。
//
// 两段式，与 web 同构：① 输入段——目的地外链地址（本地按链系格式校验，`validateUnitWithdrawDestination`）
// + 金额（校验 / 精度复用 Core Token Send 的资产计算），「Continue」进入确认段；② 确认段——反查 Unit
// `/gen/hyperliquid/:chain/:asset/:目的地址` 取 protocol address（`useUnitWithdrawAddress`；与 HL 官方
// 一致直接采用 Unit 返回值、不验签，ADR-0146），拿到地址前提交恒禁用，拿到后展示资产 / 数量 / 目的链 /
// 目的地址供复核，签名前必停在这一屏。写失败落地口径按 `withdrawSubmissionDisposition` 分叉：`unknown`
// 是阻断态（结果不明，不给「再试一次」），`notSubmitted` 原地印错误、允许重试。
//
// 本组件只呈现：金额 / 地址规则、可用额度、wire 装配与执行全在 `@sigla/funds`，壳内零金融派生。
// 最小额 / 费用 / ETA 只读 capability 的实时 vendor 报价（SIGLA-870「壳不持静态资产表」）。
import { useState } from "react";
import { Text, View } from "react-native";
import type { I18n } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import {
  useUnitWithdraw,
  useUnitWithdrawAddress,
  type CoreTokenSendSpotAsset,
  type FundingAssetOption,
  type FundingCapability,
  type FundsActionWallet,
  type UnitWithdrawAddressState,
  type UnitWithdrawAmountIssue,
} from "@sigla/funds";
import { unitWithdrawForm, withdrawSubmissionDispositionOf } from "@sigla/funds/shell";
import { useRefreshAccountBalances } from "@sigla/portfolio";
import {
  asAddress,
  withThousands,
  type Address,
  type MarketDataDemand,
  type Network,
} from "@sigla/shared-kernel";
import { useRefreshSpotAccount } from "@sigla/spot";

import { PresentationErrorText } from "../../../platform/errors/PresentationErrorText";
import { Button, Callout, Chip, FieldError, Input, Row } from "../../../ui";
import { FundingAssetChoice } from "../FundingAssetChoice";
import { FundingLockedNetworkRow } from "../FundingNetworkChoice";
import {
  retainValidFundingAmountInput,
  useFundingWriteErrorSummary,
} from "../fundingRoutePresentation";
import { TransferPanelShell } from "../TransferPanelShell";
import { useFundingLeaveGuard } from "../useFundingLeaveGuard";
import { useUnitWithdrawSpotAsset } from "./useUnitWithdrawSpotAsset";

/** 占位资产：仅在真实 spot 元数据未就绪时喂给 hook 满足非空类型，从不会真正被提交。 */
const PLACEHOLDER_ASSET: CoreTokenSendSpotAsset = {
  name: "",
  displayName: "",
  tokenIndex: 0,
  hyperliquidToken: "",
  dex: "spot",
  decimals: 0,
  systemAddress: "0x0000000000000000000000000000000000000000",
};

function amountIssueText(
  i18n: I18n,
  issue: UnitWithdrawAmountIssue | null,
  minimum: string,
  asset: string,
): string | null {
  switch (issue) {
    case "below-minimum":
      return i18n._(msg({ message: `Minimum withdrawal is ${ph({ minimum })} ${ph({ asset })}` }));
    case "exceeds-balance":
      return i18n._(msg`Amount exceeds your available balance`);
    case "nan":
    case "non-positive":
      return i18n._(msg`Enter an amount greater than zero`);
    default:
      return null;
  }
}

interface Props {
  readonly capability: FundingCapability;
  readonly wallet: FundsActionWallet | null;
  readonly masterAddress: Address;
  readonly network: Network;
  readonly demand: MarketDataDemand;
  readonly asset: string;
  readonly assetOptions: readonly FundingAssetOption[];
  readonly onAssetChange: (symbol: string) => void;
  readonly onDone: () => void;
}

export function UnitWithdrawPanel({
  capability,
  wallet,
  masterAddress,
  network,
  demand,
  asset,
  assetOptions,
  onAssetChange,
  onDone,
}: Props) {
  const { t, i18n } = useLingui();
  const [phase, setPhase] = useState<"input" | "confirm">("input");
  const [destination, setDestination] = useState("");
  const [amount, setAmount] = useState("");

  const spotAsset = useUnitWithdrawSpotAsset(capability.coreToken ?? null, masterAddress, demand);
  const refreshSpotAccount = useRefreshSpotAccount(masterAddress);
  const activeAsset = spotAsset.asset ?? PLACEHOLDER_ASSET;
  // 余额快照未就绪时 total 是占位 0，不是余额（SIGLA-891）：不印 capacity、不报超余额、不放行。
  const balanceReady = spotAsset.balanceStatus === "ready";

  const trimmedDestination = destination.trim();
  // 金额校验含 capability 最小额：低于最小额的单向转账签出去就收不回（按签名精度量化后比较）。
  // 确认页展示与 mutate 的都是签名金额（向下量化），不是原始输入——复核的就是签出去的那个数。
  // `destinationNotice` 是目的地址的链系专属约束（ZEC 只收 transparent，HL 官方提现弹窗同句，SIGLA-924）。
  const { maximum, destinationIssue, amountIssue, signedAmount, destinationNotice } =
    unitWithdrawForm({
      asset: activeAsset,
      total: spotAsset.total,
      hold: spotAsset.hold,
      chainId: capability.chain.id,
      minimum: capability.minimum,
      network,
      destination: trimmedDestination,
      amount,
      balanceReady,
    });
  const canContinue =
    spotAsset.asset !== null && balanceReady && destinationIssue === null && amountIssue === null;

  // 只在确认段、且目的地址已过本地格式校验后才反查——不随打字逐键打 Unit API。
  const addressState = useUnitWithdrawAddress({
    capability,
    destinationAddress: phase === "confirm" ? trimmedDestination : null,
    enabled: phase === "confirm",
  });
  const protocolAddress =
    addressState.status === "ready" ? asAddress(addressState.protocolAddress) : null;
  // 成功与失败都回读余额：失败也可能已落地（unknown 档），不回读就会拿旧余额再提一次。
  const refreshAccountBalances = useRefreshAccountBalances(masterAddress);
  const withdraw = useUnitWithdraw({
    wallet,
    asset: activeAsset,
    maximum,
    minimum: capability.minimum,
    protocolAddress,
    afterWrite: () => void refreshAccountBalances(),
  });
  const submissionDisposition = withdrawSubmissionDispositionOf(withdraw.error);
  // 签名 / 提交期挡离开；提交回执后等 Unit 到账可离开（ADR-0147 决策 3）。
  useFundingLeaveGuard(withdraw.isPending);

  const chainLabel = capability.chain.label;
  const minimum = capability.minimum ?? "…";
  const feeAmount = capability.fee?.amount ?? "…";
  const feeAsset = capability.fee?.asset ?? asset;
  const eta = capability.eta ?? "…";

  const backToInput = () => {
    withdraw.reset();
    setPhase("input");
  };

  const handleConfirm = () => {
    // pending 防重复；protocol address 未解析 = 零 wire（ADR-0146：`/gen` 不可用即不提交）。
    if (protocolAddress === null || signedAmount === null || withdraw.isPending) return;
    withdraw.mutate({ amount: signedAmount });
  };

  // 提交回执 ≠ 到账；结果未知 = 请求可能已落到 HL（口径由 @sigla/funds 裁决，壳不读异常文本）。
  if (withdraw.isSuccess) {
    return (
      <UnitWithdrawOutcome kind="submitted" chainLabel={chainLabel} eta={eta} onDone={onDone} />
    );
  }
  if (withdraw.error !== null && submissionDisposition === "unknown") {
    return <UnitWithdrawOutcome kind="unknown" chainLabel={chainLabel} eta={eta} onDone={onDone} />;
  }

  if (phase === "confirm") {
    return (
      <UnitWithdrawConfirmStep
        asset={asset}
        signedAmount={signedAmount}
        chainLabel={chainLabel}
        destination={trimmedDestination}
        fee={`~${feeAmount} ${feeAsset}`}
        addressStatus={addressState.status}
        canSubmit={protocolAddress !== null && signedAmount !== null && !withdraw.isPending}
        pending={withdraw.isPending}
        error={withdraw.error}
        onConfirm={handleConfirm}
        onBack={backToInput}
      />
    );
  }

  // 本网络没有这枚 wrapped token：不铺表单（否则占位精度 0 会把任何金额量化成 0，印出误导的最小额错误）。
  if (spotAsset.unsupported) {
    return (
      <TransferPanelShell footer={null}>
        <FundingAssetChoice
          testID="withdraw-asset"
          direction="withdraw"
          assetOptions={assetOptions}
          selected={asset}
          onSelect={onAssetChange}
        />
        <FundingLockedNetworkRow
          label={t`Withdraw to network`}
          value={chainLabel}
          testID="unit-withdraw-network"
          dotColor={null}
        />
        <Callout testID="unit-withdraw-asset-unsupported" tone="neutral">
          {i18n._(
            msg({ message: `${ph({ asset })} withdrawals are not available on this network yet.` }),
          )}
        </Callout>
      </TransferPanelShell>
    );
  }

  // 余额读失败：不铺一张 max=0 的死表单，给可重试的不可用态（与 USDC `withdraw-balance-unavailable` 同口径）。
  if (spotAsset.balanceStatus === "unavailable") {
    return (
      <TransferPanelShell
        footer={
          <Button
            testID="unit-withdraw-balance-retry"
            variant="secondary"
            size="large"
            full
            // 读失败时 refresh 会 reject；不吞会成未处理 rejection，失败态由 feed 的 isError 承载。
            onPress={() => void refreshSpotAccount().catch(() => undefined)}
          >
            {t`Retry`}
          </Button>
        }
      >
        <FundingAssetChoice
          testID="withdraw-asset"
          direction="withdraw"
          assetOptions={assetOptions}
          selected={asset}
          onSelect={onAssetChange}
        />
        <FundingLockedNetworkRow
          label={t`Withdraw to network`}
          value={chainLabel}
          testID="unit-withdraw-network"
          dotColor={null}
        />
        <Callout testID="unit-withdraw-balance-unavailable" tone="neutral">
          {t`Your balances could not be loaded, so withdrawals are paused. Try again.`}
        </Callout>
      </TransferPanelShell>
    );
  }

  const showDestinationError =
    trimmedDestination.length > 0 && destinationIssue === "invalid-format";
  // 元数据未到时是占位精度、余额未就绪时是占位 0，金额校验结论不作数——不印错误（Continue 仍由 canContinue 挡着）。
  const amountError =
    spotAsset.asset !== null && balanceReady && amount.trim().length > 0
      ? amountIssueText(i18n, amountIssue, minimum, asset)
      : null;

  return (
    <TransferPanelShell
      footer={
        <Button
          testID="unit-withdraw-continue"
          variant="primary"
          size="large"
          full
          disabled={!canContinue}
          onPress={() => canContinue && setPhase("confirm")}
        >
          {t`Continue`}
        </Button>
      }
    >
      <FundingAssetChoice
        testID="withdraw-asset"
        direction="withdraw"
        assetOptions={assetOptions}
        selected={asset}
        onSelect={onAssetChange}
      />
      <FundingLockedNetworkRow
        label={t`Withdraw to network`}
        value={chainLabel}
        testID="unit-withdraw-network"
        dotColor={null}
      />

      <View className="gap-1.5">
        <Text className="font-semibold px-1 text-label text-muted-foreground">
          {i18n._(msg({ message: `${ph({ chainLabel })} destination address` }))}
        </Text>
        <Input
          testID="unit-withdraw-destination"
          accessibilityLabel={t`Destination address`}
          value={destination}
          onChangeText={setDestination}
          autoCapitalize="none"
          autoCorrect={false}
          spellCheck={false}
          className="rounded-card bg-fill-2 px-4 py-3.5 font-mono text-body text-foreground"
        />
        {showDestinationError && (
          <FieldError testID="unit-withdraw-destination-error" className="mx-1">
            {i18n._(msg({ message: `Enter a valid ${ph({ chainLabel })} address` }))}
          </FieldError>
        )}
        {destinationNotice === "zcash-transparent-only" && (
          <Text
            testID="unit-withdraw-destination-notice"
            className="font-normal px-1 text-label leading-4 text-muted-foreground"
          >
            {t`ZEC will be sent to a transparent address only. Ensure your wallet supports transparent Zcash transactions.`}
          </Text>
        )}
      </View>

      <View className="gap-1.5">
        <Input
          testID="unit-withdraw-amount-input"
          accessibilityLabel={t`Amount`}
          value={amount}
          onChangeText={(next) => setAmount(retainValidFundingAmountInput(next, amount))}
          placeholder="0.00"
          keyboardType="decimal-pad"
          className="rounded-card bg-fill-2 px-4 py-3.5 text-display-sm font-bold tabular-nums text-foreground"
        />
        {spotAsset.asset !== null && !balanceReady && (
          <Text
            testID="unit-withdraw-balance-loading"
            className="font-normal px-1 text-label text-text-3"
          >
            {t`Loading your withdrawable balance…`}
          </Text>
        )}
        {spotAsset.asset !== null && balanceReady && (
          <View className="flex-row items-center justify-between px-1">
            <Text
              testID="unit-withdraw-amount-capacity"
              className="font-mono text-label text-text-3"
            >
              {i18n._(
                msg({
                  message: `${ph({ available: withThousands(maximum.toFixed(activeAsset.decimals)) })} ${ph({ asset })} available`,
                }),
              )}
            </Text>
            <Chip
              testID="unit-withdraw-amount-max"
              onPress={() => setAmount(maximum.toFixed(activeAsset.decimals))}
            >
              {t`Max`}
            </Chip>
          </View>
        )}
        {amountError !== null && (
          <FieldError testID="unit-withdraw-amount-error" className="mx-1">
            {amountError}
          </FieldError>
        )}
      </View>

      {/* 最小额 / 费用 / ETA 只读 capability 的实时 vendor 报价，壳不持静态值。 */}
      <View className="px-1">
        <Row
          size="sm"
          label={t`Minimum withdrawal`}
          testID="unit-withdraw-minimum"
          value={`${minimum} ${asset}`}
        />
        <Row
          size="sm"
          label={t`Estimated fee`}
          testID="unit-withdraw-fee"
          value={`~${feeAmount} ${feeAsset}`}
        />
        <Row size="sm" mono={false} label={t`Network`} value={chainLabel} />
        <Row size="sm" mono={false} label={t`Est. arrival`} value={`~${eta}`} />
      </View>

      <Text className="font-normal px-2 text-caption leading-4 text-text-3">
        {i18n._(
          msg({
            message: `This service is provided by Unit, an independent third-party. Unit withdrawals go to the destination address above on the ${ph({ chainLabel })} network. Double-check it — this cannot be reversed.`,
          }),
        )}
      </Text>
    </TransferPanelShell>
  );
}
/** 终态：已提交给 Unit（不冒充外链到账）/ 结果未知（阻断，不给「再试一次」）。 */
function UnitWithdrawOutcome({
  kind,
  chainLabel,
  eta,
  onDone,
}: {
  readonly kind: "submitted" | "unknown";
  readonly chainLabel: string;
  readonly eta: string;
  readonly onDone: () => void;
}) {
  const { t, i18n } = useLingui();
  if (kind === "submitted") {
    return (
      <TransferPanelShell
        footer={
          <Button testID="unit-withdraw-done" variant="primary" size="large" full onPress={onDone}>
            {t`Done`}
          </Button>
        }
      >
        <Text testID="unit-withdraw-submitted" className="text-body font-semibold text-foreground">
          {t`Withdrawal submitted to Unit`}
        </Text>
        <Text className="font-normal text-label leading-4 text-muted-foreground">
          {i18n._(
            msg({
              message: `Unit sends it to your ${ph({ chainLabel })} address, usually within ~${ph({ eta })}. Your balance updates once Unit processes it.`,
            }),
          )}
        </Text>
      </TransferPanelShell>
    );
  }
  return (
    <TransferPanelShell
      footer={
        <Button
          testID="unit-withdraw-unknown-done"
          variant="secondary"
          size="large"
          full
          onPress={onDone}
        >
          {t`Got it`}
        </Button>
      }
    >
      <Text testID="unit-withdraw-unknown" className="text-body font-semibold text-foreground">
        {t`Withdrawal result unknown`}
      </Text>
      <Text className="font-normal text-label leading-4 text-muted-foreground">
        {t`We could not confirm whether this withdrawal reached Hyperliquid. Check your account balance and funds history before withdrawing again.`}
      </Text>
    </TransferPanelShell>
  );
}

interface ConfirmStepProps {
  readonly asset: string;
  /** 向下量化后的签名金额（null = 金额未过校验，此时提交恒禁用）。 */
  readonly signedAmount: string | null;
  readonly chainLabel: string;
  readonly destination: string;
  readonly fee: string;
  readonly addressStatus: UnitWithdrawAddressState["status"];
  readonly canSubmit: boolean;
  readonly pending: boolean;
  /** 只会是「确定没提交」那一档；unknown 由父组件切到终态。 */
  readonly error: Error | null;
  readonly onConfirm: () => void;
  readonly onBack: () => void;
}

/** 确认段：签名前必停在这一屏复核资产 / 数量 / 目的链 / 目的地址；protocol address 就绪前提交恒禁用。 */
function UnitWithdrawConfirmStep({
  asset,
  signedAmount,
  chainLabel,
  destination: trimmedDestination,
  fee,
  addressStatus,
  canSubmit,
  pending,
  error,
  onConfirm,
  onBack,
}: ConfirmStepProps) {
  const { t } = useLingui();
  const errorSummary = useFundingWriteErrorSummary(error);
  return (
    <TransferPanelShell
      footer={
        <View className="gap-2">
          <Button
            loading={pending}
            testID="unit-withdraw-confirm-submit"
            variant="primary"
            size="large"
            full
            disabled={!canSubmit}
            onPress={onConfirm}
          >
            {t`Confirm & Withdraw`}
          </Button>
          <Button
            testID="unit-withdraw-back"
            variant="secondary"
            size="large"
            full
            disabled={pending}
            onPress={onBack}
          >
            {t`Back`}
          </Button>
        </View>
      }
    >
      <View testID="unit-withdraw-confirm" className="rounded-card bg-fill-2 px-3.5 py-2">
        <Row
          size="sm"
          mono={false}
          label={t`Asset`}
          testID="unit-withdraw-confirm-asset"
          value={asset}
        />
        <Row
          size="sm"
          label={t`Amount`}
          testID="unit-withdraw-confirm-amount"
          value={`${signedAmount ?? "—"} ${asset}`}
        />
        <Row
          size="sm"
          mono={false}
          label={t`Destination chain`}
          testID="unit-withdraw-confirm-chain"
          value={chainLabel}
        />
        <Row
          size="sm"
          label={t`Destination address`}
          testID="unit-withdraw-confirm-address"
          value={trimmedDestination}
        />
        <Row size="sm" label={t`Estimated fee`} value={fee} />
      </View>

      {addressStatus === "loading" && (
        <View
          testID="unit-withdraw-address-loading"
          className="h-16 items-center justify-center rounded-card bg-fill-2 px-3"
        >
          <Text className="font-normal text-center text-label text-muted-foreground">
            {t`Resolving destination…`}
          </Text>
        </View>
      )}

      {addressStatus === "unavailable" && (
        <Callout testID="unit-withdraw-address-unavailable" tone="short" alert>
          {t`This withdrawal destination is temporarily unavailable. Please try again later.`}
        </Callout>
      )}

      {/* 确定没提交的失败：稳定摘要恒显示，技术原因只在 Display Verbose Errors 命中 allowlist 时追加。 */}
      {error !== null && (
        <PresentationErrorText testID="unit-withdraw-error" summary={errorSummary} cause={error} />
      )}
    </TransferPanelShell>
  );
}
