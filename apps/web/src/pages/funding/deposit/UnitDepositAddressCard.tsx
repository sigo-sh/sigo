/**
 * UnitDepositAddressCard — Unit 充值收款地址块（SIGLA-873）。
 *
 * 三态互斥：`loading`（地址生成中，ZEC 等链实测 ~4s）→ `ready`（展示地址 + QR + 复制；
 * 地址信任对齐 HL 官方、不验签，ADR-0146）/ `unavailable`（前置条件不满足或 Unit 读不到——不展示地址）。
 *
 * 文案模板取自 HL 官方弹窗逐字（`.scratch/multi-asset-funding/FINDINGS.md`），走 i18n；ETA / fee / minimum
 * 改由 summary 键值行承载，注记段不再复述数字（红框丢币警告仍保留 minimum）；
 * 移除官方原句里的 "→ Perp account" 目的地文案（ADR-0145 决策 7，本资产直接到账 HL 无此语义）。
 */
import CopyToClipboard from "react-copy-to-clipboard";
import type { I18n } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";

import {
  useTrackedUnitDeposit,
  useUnitDepositAddress,
  type FundingCapability,
  type UnitDepositAssetRisk,
  type UnitDepositSafetyNotice,
  type UnitOperationPhase,
} from "@sigla/funds";
import { unitDepositSafetyNotice } from "@sigla/funds/shell";
import { safeBNNullable, type Address } from "@sigla/shared-kernel";
import { Button } from "@sigla/uikit/ui/button";
import { Icon } from "@sigla/uikit/ui/icon";
import { Skeleton } from "@sigla/uikit/ui/skeleton";
import { useToast } from "@sigla/uikit/ui/sonner";

import copyIcon from "../copy.svg";
import type { FundingAssetOption } from "../FundingAssets";
import {
  FundingAssetPicker,
  FundingLockedNetworkRow,
  FundingNote,
  FundingSummary,
} from "../FundingFormBlocks";
import { DepositAddressQr, DepositAddressQrSkeleton } from "./DepositAddressQr";

const UNIT_SUPPORT_URL = "https://app.hyperunit.xyz/support";

/**
 * 手续费展示位：Unit `deposit-fee-in-units` 是 16 位小数原文（如 `0.0000234678457423`），
 * 收到 3 位有效数字（`0.0000235`）。本就是估值（前缀 `~`），截断不改语义；缺值原样透传占位符。
 */
const FEE_DISPLAY_SIG_FIGS = 3;

function formatUnitFeeAmount(amount: string | undefined): string {
  const fee = safeBNNullable(amount);
  return fee === null ? "…" : fee.precision(FEE_DISPLAY_SIG_FIGS).toFixed();
}

/**
 * 官方红框模板逐字；资产专属句由 `@sigla/funds` 的风险标记决定（SIGLA-914），壳只管文案。
 * 缺失的 minimum 与 summary 行同一占位。
 */
function unitDepositWarningText(i18n: I18n, notice: UnitDepositSafetyNotice): string {
  const minimum = notice.minimum ?? "…";
  const asset = notice.asset;
  const chainLabel = notice.chain.label;
  const base = i18n._(
    msg({
      message: `There is a minimum deposit of ${ph({ minimum })} ${ph({ asset })}. This address can only receive ${ph({ asset })} on the ${ph({ chainLabel })} network.`,
    }),
  );
  const assetSpecific = notice.assetRisks.map((risk) => unitDepositAssetRiskText(i18n, risk));
  const lossWarning = i18n._(
    msg({
      message: `Deposits below ${ph({ minimum })} ${ph({ asset })} will result in a loss of funds.`,
    }),
  );
  return [base, ...assetSpecific, lossWarning].join(" ");
}

function unitDepositAssetRiskText(i18n: I18n, risk: UnitDepositAssetRisk): string {
  switch (risk) {
    case "eth-l2-or-non-eth-asset-lost":
      return i18n._(
        msg({
          message: `ETH sent from L2s (e.g. Arbitrum, Base, Optimism) will be lost. Any other asset (e.g., USDC, USDT) sent from Ethereum will be lost.`,
        }),
      );
    case "eth-credited-as-spot-not-perp-margin":
      return i18n._(
        msg({
          message: `ETH is credited as UETH, a spot asset that can't be used as perps margin directly. Sell it for USDC on the spot market first to trade perps.`,
        }),
      );
  }
}

function pendingOperationText(i18n: I18n, phase: UnitOperationPhase): string {
  switch (phase) {
    case "completed":
      return i18n._(msg`Deposit received — you can start trading now.`);
    case "failed":
      return i18n._(
        msg`Your last deposit to this address failed. Contact Unit support if funds were sent.`,
      );
    default:
      // discovered / in-progress / queued / unknown 一律「处理中」——未知态绝不当成已完成（SIGLA-873 AC）。
      return i18n._(msg`A deposit to this address is being processed by Unit.`);
  }
}

interface UnitDepositAddressCardProps {
  readonly capability: FundingCapability;
  readonly masterAddress: Address | null;
  readonly asset: string;
  readonly assetOptions: readonly FundingAssetOption[];
  readonly onAssetChange: (symbol: string) => void;
}

export function UnitDepositAddressCard({
  capability,
  masterAddress,
  asset,
  assetOptions,
  onAssetChange,
}: UnitDepositAddressCardProps) {
  const { t, i18n } = useLingui();
  const { toast } = useToast();

  const addressState = useUnitDepositAddress({ capability, masterAddress, enabled: true });

  const vendorAssetSymbol = capability.vendorAssetSymbol ?? capability.asset;
  const trackedDeposit = useTrackedUnitDeposit({ masterAddress, vendorAssetSymbol });
  const safetyNotice = unitDepositSafetyNotice(capability);

  const chainLabel = capability.chain.label;
  const minimum = capability.minimum ?? "…";
  const feeAmount = formatUnitFeeAmount(capability.fee?.amount);
  const feeAsset = capability.fee?.asset ?? asset;
  const eta = capability.eta ?? "…";

  return (
    <div className="flex flex-col gap-2.5" data-testid="unit-deposit-address-card">
      <FundingAssetPicker asset={asset} assetOptions={assetOptions} onAssetChange={onAssetChange} />
      <FundingLockedNetworkRow
        label={t`Deposit from network`}
        value={chainLabel}
        testId="unit-deposit-network"
      />

      {/* 骨架与 ready 态同形（QR 位 + 地址块），地址回来时只换内容不换高度 */}
      {addressState.status === "loading" && (
        <>
          <DepositAddressQrSkeleton />
          <div
            className="bg-fill-2 rounded-container flex flex-col gap-1.5 px-3.5 py-[13px]"
            data-testid="unit-deposit-address-loading"
          >
            <span className="text-muted-foreground text-label font-semibold">
              <Trans>Generating your deposit address…</Trans>
            </span>
            <div className="flex flex-col gap-1 py-0.5" aria-hidden="true">
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-2/3" />
            </div>
          </div>
        </>
      )}

      {addressState.status === "unavailable" && (
        <div
          className="bg-fill-2 text-muted-foreground rounded-container text-label flex h-24 items-center justify-center px-3 text-center"
          data-testid="unit-deposit-address-unavailable"
        >
          {addressState.reason === "changed" ? (
            <Trans>The deposit address changed. Refresh the page or contact support.</Trans>
          ) : (
            <Trans>This deposit address is temporarily unavailable. Please try again later.</Trans>
          )}
        </div>
      )}

      {addressState.status === "ready" && (
        <>
          <DepositAddressQr address={addressState.address} />

          <div className="bg-fill-2 rounded-container flex flex-col gap-1.5 px-3.5 py-[13px]">
            <span className="text-muted-foreground text-label font-semibold">
              <Trans>
                Your {chainLabel} {asset} deposit address
              </Trans>
            </span>
            {/* 完整地址折行、可框选核对（防投毒）；复制只落在图标上，点文本不触发 */}
            <div className="flex items-start gap-2.5">
              <span className="text-foreground text-body-lg min-w-0 flex-1 font-mono leading-5 font-semibold break-all">
                {addressState.address}
              </span>
              <CopyToClipboard
                text={addressState.address}
                onCopy={() => toast.show(i18n._(msg`Copied`))}
              >
                <Button
                  type="button"
                  variant="ghost"
                  size="small"
                  iconOnly
                  aria-label={t`Copy address`}
                  title={t`Copy address`}
                  className="text-muted-foreground hover:text-foreground -my-0.5 -mr-1.5"
                  data-testid="unit-deposit-address-copy"
                >
                  <Icon icon={copyIcon} className="size-4" aria-hidden="true" />
                </Button>
              </CopyToClipboard>
            </div>
          </div>

          {trackedDeposit !== null && (
            <p
              className="text-muted-foreground text-label leading-4"
              data-testid="unit-deposit-pending-operation"
            >
              {pendingOperationText(i18n, trackedDeposit.phase)}
            </p>
          )}
        </>
      )}

      {/* 报价类信息只依赖 capability、不依赖地址：loading 态也照常铺，免得地址回来时整块撑开 */}
      {addressState.status !== "unavailable" && (
        <>
          <FundingSummary
            rows={[
              { label: t`Minimum deposit`, value: `${minimum} ${asset}` },
              { label: t`Estimated fee`, value: `~${feeAmount} ${feeAsset}` },
              { label: t`Est. arrival`, value: `~${eta}`, strong: true },
            ]}
          />

          <FundingNote>
            {/* ETA / fee / minimum 已在上方 summary 行，此处只留第三方服务声明与支持入口 */}
            <Trans>
              This service is provided by Unit, an independent third-party. Pending deposits will be
              shown after they are reflected by Unit&apos;s API. For support with your deposit,{" "}
              <a
                href={UNIT_SUPPORT_URL}
                target="_blank"
                rel="noreferrer"
                className="text-foreground underline"
              >
                open a ticket with Unit
              </a>
              .
            </Trans>
          </FundingNote>

          <p className="text-muted-foreground text-label px-0.5 leading-[18px]">
            <span className="text-foreground font-bold">
              <Trans>Important:</Trans>{" "}
            </span>
            {unitDepositWarningText(i18n, safetyNotice)}
          </p>
        </>
      )}
    </div>
  );
}
