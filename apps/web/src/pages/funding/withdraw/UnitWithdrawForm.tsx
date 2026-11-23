/**
 * UnitWithdrawForm — Unit 提现表单（SIGLA-876）。
 *
 * 两段式：① 输入段——目的地外链地址（本地按链系格式校验，`validateUnitWithdrawDestination`）
 * + 金额（校验/精度复用 Core Token Send 的资产计算），「Continue」进入确认段；② 确认段——
 * 反查 Unit `/gen/hyperliquid/:chain/:asset/:目的地址` 取 protocol address（`useUnitWithdrawAddress`；
 * 与 HL 官方一致直接采用 Unit 返回值、不验签，ADR-0146），拿到地址前不给可提交界面，拿到后展示
 * 资产 / 数量 / 目的链 / 目的地址供用户复核，签名前必须停在这一屏（AC4）。写失败落地口径
 * 按 `withdrawSubmissionDisposition` 分叉：`unknown` 是阻断态（结果不明，不给「再试一次」），
 * `notSubmitted` 允许原地重试。
 */
import { useState } from "react";
import type { I18n } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";

import {
  useUnitWithdraw,
  useUnitWithdrawAddress,
  type CoreTokenSendSpotAsset,
  type FundingCapability,
  type FundsActionWallet,
  type UnitWithdrawAmountIssue,
} from "@sigla/funds";
import { unitWithdrawForm, withdrawSubmissionDispositionOf } from "@sigla/funds/shell";
import { useRefreshAccountBalances } from "@sigla/portfolio";
import { asAddress, type Address, type Network } from "@sigla/shared-kernel";
import { useRefreshSpotAccount } from "@sigla/spot";
import { maskBalance } from "@sigla/trade-settings";
import { Field, FieldError, FieldLabel } from "@sigla/uikit/ui/field";
import { InputGroup, InputGroupInput } from "@sigla/uikit/ui/input-group";

import { useMaskBalances } from "@/account";

import { fundingAmountPresets } from "../fundingAmountInput";
import type { FundingAssetOption } from "../FundingAssets";
import {
  FundingAmountWell,
  FundingAssetPicker,
  FundingCta,
  FundingLockedNetworkRow,
  FundingNote,
  FundingSummary,
} from "../FundingFormBlocks";
import { FundingWalletError } from "../FundingWalletError";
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

function destinationErrorText(
  i18n: I18n,
  issue: "empty" | "invalid-format" | null,
  chainLabel: string,
): string | null {
  if (issue !== "invalid-format") return null;
  return i18n._(msg({ message: `Enter a valid ${ph({ chainLabel })} address` }));
}

function amountIssueText(
  i18n: I18n,
  issue: UnitWithdrawAmountIssue | null,
  minimum: string,
  symbol: string,
): string | null {
  switch (issue) {
    case "below-minimum":
      return i18n._(msg({ message: `Minimum withdrawal is ${ph({ minimum })} ${ph({ symbol })}` }));
    case "exceeds-balance":
      return i18n._(msg`Amount exceeds your available balance`);
    default:
      return null;
  }
}

interface Props {
  readonly capability: FundingCapability;
  readonly wallet: FundsActionWallet | null;
  readonly masterAddress: Address | null;
  readonly network: Network;
  readonly asset: string;
  readonly assetOptions: readonly FundingAssetOption[];
  readonly onAssetChange: (symbol: string) => void;
  readonly onDone: () => void;
}

export function UnitWithdrawForm({
  capability,
  wallet,
  masterAddress,
  network,
  asset,
  assetOptions,
  onAssetChange,
  onDone,
}: Props) {
  const { t, i18n } = useLingui();
  const maskBalances = useMaskBalances();
  const [phase, setPhase] = useState<"input" | "confirm">("input");
  const [destination, setDestination] = useState("");
  const [amount, setAmount] = useState("");

  const spotAsset = useUnitWithdrawSpotAsset(
    capability.coreToken ?? null,
    masterAddress ?? undefined,
    {
      display: true,
      data: true,
    },
  );
  const activeAsset = spotAsset.asset ?? PLACEHOLDER_ASSET;
  // 余额快照未就绪时 total 是占位 0，不是余额（SIGLA-891）：不印 available、不报超余额、不放行。
  const balanceReady = spotAsset.balanceStatus === "ready";
  const refreshSpotAccount = useRefreshSpotAccount(masterAddress ?? undefined);

  const trimmedDestination = destination.trim();
  // 金额校验含 capability 最小额：Unit 提现是单向 spotSend，低于最小额的一笔签出去就收不回（与 mobile
  // 同一校验，按签名精度量化后比较，SIGLA-924）。确认页展示与 mutate 的都是签名金额（向下量化），
  // 复核的就是签出去的那个数。`destinationNotice` 是目的地址的链系专属约束（ZEC 只收 transparent，HL 官方提现弹窗同句）。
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

  const addressState = useUnitWithdrawAddress({
    capability,
    destinationAddress: phase === "confirm" ? trimmedDestination : null,
    enabled: phase === "confirm",
  });

  const protocolAddress =
    addressState.status === "ready" ? asAddress(addressState.protocolAddress) : null;
  // 成败都回读余额：失败也可能已发出，不回读就按陈旧 spot 余额重算可用额（与 mobile 同口径）。
  const refreshAccountBalances = useRefreshAccountBalances(masterAddress ?? undefined);
  const withdraw = useUnitWithdraw({
    wallet,
    asset: activeAsset,
    maximum,
    minimum: capability.minimum,
    protocolAddress,
    afterWrite: () => void refreshAccountBalances(),
  });
  const submissionDisposition = withdrawSubmissionDispositionOf(withdraw.error);

  const backToInput = (): void => {
    withdraw.reset();
    setPhase("input");
  };

  const handleContinue = (): void => {
    if (!canContinue) return;
    setPhase("confirm");
  };

  const handleConfirm = (): void => {
    if (protocolAddress === null || signedAmount === null || withdraw.isPending) return;
    withdraw.mutate({ amount: signedAmount });
  };

  if (withdraw.isSuccess) {
    return (
      <div className="flex flex-col gap-3" data-testid="unit-withdraw-submitted">
        <p className="text-foreground text-label leading-4">
          <Trans>
            Withdrawal submitted to Unit. Track its progress in your pending withdrawals.
          </Trans>
        </p>
        <FundingCta onClick={onDone} data-testid="unit-withdraw-done">
          <Trans>Done</Trans>
        </FundingCta>
      </div>
    );
  }

  if (withdraw.error !== null && submissionDisposition === "unknown") {
    return (
      <div className="flex flex-col gap-3" data-testid="unit-withdraw-unknown">
        <p className="text-foreground text-label leading-4">
          <Trans>Withdrawal result unknown</Trans>
        </p>
        <p className="text-muted-foreground text-label leading-4">
          <Trans>
            We could not confirm whether this withdrawal reached Hyperliquid. Check your account
            balance and funds history before withdrawing again.
          </Trans>
        </p>
        <FundingCta onClick={onDone} data-testid="unit-withdraw-unknown-done">
          <Trans>Got it</Trans>
        </FundingCta>
      </div>
    );
  }

  if (phase === "confirm") {
    return (
      <div className="flex flex-col gap-2.5" data-testid="unit-withdraw-confirm">
        <FundingSummary
          rows={[
            { label: t`Asset`, value: asset },
            { label: t`Amount`, value: `${signedAmount ?? "—"} ${asset}`, strong: true },
            { label: t`Destination chain`, value: capability.chain.label },
            { label: t`Destination address`, value: trimmedDestination },
          ]}
        />

        {addressState.status === "loading" && (
          <div
            className="bg-fill-2 text-muted-foreground rounded-container text-label flex h-16 items-center justify-center"
            data-testid="unit-withdraw-address-loading"
          >
            <Trans>Resolving destination…</Trans>
          </div>
        )}

        {addressState.status === "unavailable" && (
          <p
            className="text-short bg-fill-2 rounded-container text-label px-3.5 py-3 leading-4"
            data-testid="unit-withdraw-address-unavailable"
          >
            <Trans>
              This withdrawal destination is temporarily unavailable. Please try again later.
            </Trans>
          </p>
        )}

        {withdraw.error !== null && <FundingWalletError error={withdraw.error} />}

        <FundingCta
          variant="secondary"
          type="button"
          onClick={backToInput}
          disabled={withdraw.isPending}
          data-testid="unit-withdraw-back"
        >
          <Trans>Back</Trans>
        </FundingCta>
        <FundingCta
          loading={withdraw.isPending}
          disabled={protocolAddress === null || signedAmount === null || withdraw.isPending}
          onClick={handleConfirm}
          data-testid="unit-withdraw-confirm-submit"
        >
          <Trans>Confirm & Withdraw</Trans>
        </FundingCta>
      </div>
    );
  }

  // 本网络 spot 元数据里没有这枚 wrapped token（按 tokenId）：不铺一张永远点不了的表单（否则占位
  // 精度 0 会把任何金额量化成 0），给明确的不可用态；资产行仍在，可换资产（与 mobile 同口径）。
  if (spotAsset.unsupported) {
    return (
      <div className="flex flex-col gap-2.5" data-testid="unit-withdraw-form">
        <FundingAssetPicker
          asset={asset}
          assetOptions={assetOptions}
          onAssetChange={onAssetChange}
        />
        <FundingLockedNetworkRow
          label={t`Withdraw to network`}
          value={capability.chain.label}
          testId="unit-withdraw-network"
        />
        <p
          className="text-muted-foreground bg-fill-2 rounded-container text-label px-3.5 py-3 leading-4"
          data-testid="unit-withdraw-asset-unsupported"
        >
          {i18n._(
            msg({
              message: `${ph({ symbol: asset })} withdrawals are not available on this network yet.`,
            }),
          )}
        </p>
      </div>
    );
  }

  // 余额读失败：不铺一张 max=0 的死表单，给可重试的不可用态。
  if (spotAsset.balanceStatus === "unavailable") {
    return (
      <div className="flex flex-col gap-2.5" data-testid="unit-withdraw-form">
        <FundingAssetPicker
          asset={asset}
          assetOptions={assetOptions}
          onAssetChange={onAssetChange}
        />
        <FundingLockedNetworkRow
          label={t`Withdraw to network`}
          value={capability.chain.label}
          testId="unit-withdraw-network"
        />
        <p
          className="text-muted-foreground bg-fill-2 rounded-container text-label px-3.5 py-3 leading-4"
          data-testid="unit-withdraw-balance-unavailable"
        >
          <Trans>Your balances could not be loaded, so withdrawals are paused. Try again.</Trans>
        </p>
        <FundingCta
          variant="secondary"
          type="button"
          // 读失败时 refresh 会 reject；不吞会成未处理 rejection，失败态由 feed 的 isError 承载。
          onClick={() => void refreshSpotAccount().catch(() => undefined)}
          data-testid="unit-withdraw-balance-retry"
        >
          <Trans>Retry</Trans>
        </FundingCta>
      </div>
    );
  }

  const presets =
    spotAsset.asset !== null && balanceReady
      ? fundingAmountPresets(maximum, activeAsset.decimals, t`Max`)
      : null;

  return (
    <div className="flex flex-col gap-2.5" data-testid="unit-withdraw-form">
      <FundingAssetPicker asset={asset} assetOptions={assetOptions} onAssetChange={onAssetChange} />
      <FundingLockedNetworkRow
        label={t`Withdraw to network`}
        value={capability.chain.label}
        testId="unit-withdraw-network"
      />

      <Field data-invalid={trimmedDestination.length > 0 && destinationIssue === "invalid-format"}>
        <FieldLabel htmlFor="unit-withdraw-destination">
          <Trans>Destination address</Trans>
        </FieldLabel>
        <InputGroup>
          <InputGroupInput
            id="unit-withdraw-destination"
            autoComplete="off"
            spellCheck={false}
            data-testid="unit-withdraw-destination"
            value={destination}
            aria-invalid={trimmedDestination.length > 0 && destinationIssue === "invalid-format"}
            onChange={(event) => setDestination(event.currentTarget.value)}
          />
        </InputGroup>
        {trimmedDestination.length > 0 && destinationIssue === "invalid-format" && (
          <FieldError>
            {destinationErrorText(i18n, destinationIssue, capability.chain.label)}
          </FieldError>
        )}
        {destinationNotice === "zcash-transparent-only" && (
          <p
            className="text-muted-foreground text-label leading-4"
            data-testid="unit-withdraw-destination-notice"
          >
            <Trans>
              ZEC will be sent to a transparent address only. Ensure your wallet supports
              transparent Zcash transactions.
            </Trans>
          </p>
        )}
      </Field>

      <FundingAmountWell
        value={amount}
        onChange={setAmount}
        symbol={asset}
        presets={presets}
        available={
          spotAsset.asset !== null && balanceReady
            ? maskBalance(maximum.toFixed(activeAsset.decimals), maskBalances)
            : null
        }
        error={
          // 元数据未到时是占位精度、余额未就绪时是占位 0，结论不作数——不印错误（Continue 仍挡着）。
          spotAsset.asset !== null && balanceReady && amount.trim().length > 0
            ? amountIssueText(i18n, amountIssue, capability.minimum ?? "…", asset)
            : null
        }
        decimals={activeAsset.decimals}
        testId="unit-withdraw-amount-input"
      />

      {spotAsset.asset !== null && !balanceReady && (
        <p
          className="text-muted-foreground text-label px-1"
          data-testid="unit-withdraw-balance-loading"
        >
          <Trans>Loading your withdrawable balance…</Trans>
        </p>
      )}

      <FundingNote>
        <Trans>
          Unit withdrawals go to the destination address above on the {capability.chain.label}{" "}
          network. Double-check it — this cannot be reversed.
        </Trans>
      </FundingNote>

      <FundingCta
        disabled={!canContinue}
        onClick={handleContinue}
        data-testid="unit-withdraw-continue"
      >
        <Trans>Continue</Trans>
      </FundingCta>
    </div>
  );
}
