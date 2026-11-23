// 静默签名（社交 / 本地钱包）钱包的 USDC 充值面——ADR-0043 B1「显收款地址」，对齐 web `DepositForm` 的
// embedded 分支（SIGLA-920）；到账后不再自动签桥，改为「到账提示 + 一次确认」（SIGLA-1484）。
//
// 无金额框、无 fee / 到手 summary：钱包初始为空，用户往地址转 USDC + 少量 ETH gas，余额≥最低额且 ETH 够 gas
// 时亮「存入」——用户点按，宿主持有的 `useArrivalBridge` 发桥，确认面一次覆盖整批签名。本组件只渲染它派生的
// phase。桥发出后宿主切到到账三态，与手动签分支同一收尾。
// 地址标题 / 警示 / 「存入中」文案 msgid 与 web 逐字一致（占位名 `CURRENT_ASSET` / `chainLabel` 亦同），复用既有译文。
import { Text } from "react-native";
import type { I18n } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type BigNumber from "bignumber.js";

import type { FundingAssetOption, FundingRoute, FundingRouteId } from "@sigla/funds";
import { withThousands } from "@sigla/shared-kernel";

import { platformRuntime } from "../../../boot/platformRuntime";
import { PresentationErrorText } from "../../../platform/errors/PresentationErrorText";
import { Button, FieldError, Sheet, useSheetWith } from "../../../ui";
import { FundingAssetChoice } from "../FundingAssetChoice";
import { FundingNetworkChoice } from "../FundingNetworkChoice";
import { fundingFeeErrorText, useFundingWriteErrorSummary } from "../fundingRoutePresentation";
import { ReceiveAddressBlock } from "../ReceiveAddressBlock";
import { TransferPanelShell } from "../TransferPanelShell";
import type { ArrivalBridgePhase } from "./arrivalBridge";
import {
  embeddedDepositWarningText,
  type EmbeddedDepositNotice,
} from "./embeddedDepositNoticeText";
import {
  EmbeddedDepositShareSheet,
  type EmbeddedDepositShareSheetProps,
} from "./EmbeddedDepositShareSheet";

// loading（余额读中）与 need-funds 不出状态行：地址块本身即引导（web 同口径）。
function depositStatusText(
  i18n: I18n,
  phase: ArrivalBridgePhase,
  asset: string,
  received: string,
): string | null {
  const CURRENT_ASSET = asset;
  switch (phase) {
    case "need-gas":
      return i18n._(
        msg({
          message: `${ph({ CURRENT_ASSET })} received. Send a small amount of ETH to this address for gas, then confirm the deposit.`,
        }),
      );
    case "ready":
      return i18n._(
        msg({
          message: `${ph({ received })} ${ph({ CURRENT_ASSET })} received. Confirm once to move it into your trading account.`,
        }),
      );
    case "bridging":
      return i18n._(
        msg({ message: `Depositing ${ph({ CURRENT_ASSET })} into your trading account…` }),
      );
    default:
      return null;
  }
}

interface EmbeddedDepositPanelProps {
  readonly address: string;
  readonly asset: string;
  readonly assetOptions: readonly FundingAssetOption[];
  readonly onAssetChange: (symbol: string) => void;
  readonly route: FundingRoute;
  readonly routes: readonly FundingRoute[];
  readonly onRouteChange: (routeId: FundingRouteId) => void;
  /** null = 最低额未就绪（CCTP 手续费读中）。 */
  readonly minUsdc: string | null;
  readonly phase: ArrivalBridgePhase;
  /** 收款钱包当前 USDC 余额（`ready` 时即将桥入的全额）；未读到为 null。 */
  readonly receivedUsdc: BigNumber | null;
  readonly error: Error | null;
  /** 用户点「存入」。 */
  readonly onBridge: () => void;
  readonly feeError: unknown;
  readonly onDone: () => void;
}

export function EmbeddedDepositPanel({
  address,
  asset,
  assetOptions,
  onAssetChange,
  route,
  routes,
  onRouteChange,
  minUsdc,
  phase,
  receivedUsdc,
  error,
  onBridge,
  feeError,
  onDone,
}: EmbeddedDepositPanelProps) {
  const { t, i18n } = useLingui();
  const errorSummary = useFundingWriteErrorSummary(error);
  // 分享 sheet 自持（ADR-0233）：主体 = 点击那一刻的地址与文案（导出的图必须等于打开时看到的图）。
  const shareSheet = useSheetWith<EmbeddedDepositShareSheetProps>();
  const isMainnet = platformRuntime.network.getCurrentNetwork() === "mainnet";
  // 链名与 web `FundingNetwork.ts` 同值：警示句用全称，地址标题用用户侧短名。
  const chainLabel = isMainnet ? "Arbitrum One" : "Arbitrum Sepolia";
  const titleChainLabel = isMainnet ? "Arbitrum" : "Arbitrum Sepolia";
  // 全精度展示：按钮说多少就桥多少（`bridge()` 发的是全额余额，不能显示截断后的数）。
  const received = receivedUsdc === null ? "…" : withThousands(receivedUsdc.toFixed());
  const statusText = depositStatusText(i18n, phase, asset, received);
  const notice: EmbeddedDepositNotice = { asset, chainLabel, minUsdc, route };

  return (
    <>
      <TransferPanelShell
        footer={[
          // 导出物不得缺最小额上下文：最低额未就绪（卡面只会印「…」）时不开放分享（ADR-0145 Addendum）。
          <Button
            key="share"
            testID="deposit-embedded-share"
            variant="secondary"
            size="large"
            disabled={minUsdc === null}
            onPress={() => void shareSheet.present({ notice, address })}
          >
            {t`Share address`}
          </Button>,
          phase === "ready" ? (
            <Button
              key="bridge"
              testID="deposit-embedded-bridge"
              variant="primary"
              size="large"
              onPress={onBridge}
            >
              {i18n._(msg({ message: `Deposit ${ph({ amount: received })} ${ph({ asset })}` }))}
            </Button>
          ) : (
            <Button
              key="done"
              testID="deposit-embedded-done"
              variant="primary"
              size="large"
              disabled={phase === "bridging"}
              onPress={onDone}
            >
              {t`Done`}
            </Button>
          ),
        ]}
      >
        <FundingAssetChoice
          testID="deposit-asset"
          direction="deposit"
          assetOptions={assetOptions}
          selected={asset}
          onSelect={onAssetChange}
        />

        <FundingNetworkChoice
          direction="deposit"
          testID="deposit-network"
          label={t`Deposit from network`}
          routes={routes}
          selectedId={route.id}
          onSelect={onRouteChange}
        />

        <ReceiveAddressBlock
          testID="deposit-embedded-address"
          address={address}
          title={i18n._(
            msg({
              message: `Your ${ph({ chainLabel: titleChainLabel })} ${ph({ asset })} deposit address`,
            }),
          )}
        />

        {statusText !== null && (
          <Text
            testID="deposit-embedded-status"
            className="font-normal text-label text-muted-foreground"
          >
            {statusText}
          </Text>
        )}
        {feeError != null && <FieldError>{fundingFeeErrorText(i18n)}</FieldError>}
        {error !== null && (
          <PresentationErrorText testID="deposit-error" summary={errorSummary} cause={error} />
        )}

        {/* 警示按 ADR-0043 我方自动桥的真实前提（只收原生 USDC + 需 ETH gas），不跟官方「任意币自动到账」。 */}
        <Text className="font-normal px-2 text-caption leading-4 text-muted-foreground">
          <Text className="font-bold text-foreground">{t`Important:`} </Text>
          {embeddedDepositWarningText(i18n, notice)}
        </Text>
      </TransferPanelShell>
      <Sheet controller={shareSheet.controller} testID="deposit-embedded-share-native-sheet">
        {shareSheet.subject !== null && <EmbeddedDepositShareSheet {...shareSheet.subject} />}
      </Sheet>
    </>
  );
}
