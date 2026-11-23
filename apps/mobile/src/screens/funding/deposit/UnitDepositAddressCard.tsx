/**
 * UnitDepositAddressCard — Unit 充值收款地址块（SIGLA-874，移植 web 同名件 SIGLA-873）。
 *
 * 三态互斥：`loading`（地址生成中，ZEC 等链实测 ~4s；QR 位 + 地址块骨架与 ready 同形，SIGLA-922）
 * → `ready`（展示地址 + QR + 复制；地址信任对齐 HL 官方、不验签，ADR-0146）/ `unavailable`
 *（前置条件不满足或 Unit 读不到——不展示地址）。
 *
 * mobile 恒为本 App 内的签名钱包（ADR-0182），QR 恒展示——不像 web 还要按钱包类型分叉
 * （ADR-0145 决策 6：QR 按钱包类型，mobile 只有 embedded 故恒显示）。
 *
 * 文案模板取自 HL 官方弹窗逐字（`.scratch/multi-asset-funding/FINDINGS.md`），走 i18n；
 * 移除官方原句里的 "→ Perp account" 目的地文案（本资产直接到账 HL 无此语义）。
 */
import { Linking, Pressable, Text, View } from "react-native";
import type { I18n } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import {
  useTrackedUnitDeposit,
  type FundingAssetOption,
  type FundingCapability,
  type UnitDepositAddressState,
  type UnitOperationPhase,
} from "@sigla/funds";
import { unitDepositSafetyNotice } from "@sigla/funds/shell";
import type { Address } from "@sigla/shared-kernel";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { Callout, Icon, QrCard, Row, Skeleton, SkeletonBlocks, useCopy } from "../../../ui";
import { FundingAssetChoice } from "../FundingAssetChoice";
import { FundingLockedNetworkRow } from "../FundingNetworkChoice";
import { unitDepositWarningText } from "./unitDepositNoticeText";

const UNIT_SUPPORT_URL = "https://app.hyperunit.xyz/support";

/** 地址行字形——ready 态的地址与 loading 骨架共用，骨架据此量出同一行高。 */
const ADDRESS_TEXT_CLASS = "font-mono text-body font-semibold";

/** 官方副标题模板逐字（FINDINGS.md）。 */
function unitDepositSubtitleText(
  i18n: I18n,
  eta: string,
  feeAmount: string,
  feeAsset: string,
  chainLabel: string,
): string {
  return i18n._(
    msg({
      message: `Deposits should arrive after ~${ph({ eta })}. This service is provided by Unit, an independent third-party. Unit charges an estimated fee of ~${ph({ feeAmount })} ${ph({ feeAsset })} depending on the ${ph({ chainLabel })} network. Pending deposits will be shown after they are reflected by Unit's API.`,
    }),
  );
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

async function openUnitSupport(): Promise<void> {
  try {
    await Linking.openURL(UNIT_SUPPORT_URL);
  } catch (error) {
    console.error("[UnitDepositAddressCard] 无法打开 Unit 支持链接", { error });
  }
}

interface UnitDepositAddressCardProps {
  readonly capability: FundingCapability;
  readonly masterAddress: Address | null;
  /** 地址三态由 `UnitDepositPanel` 持有：底部「Share address」的可用态也吃同一份。 */
  readonly addressState: UnitDepositAddressState;
  readonly asset: string;
  readonly assetOptions: readonly FundingAssetOption[];
  readonly onAssetChange: (symbol: string) => void;
}

export function UnitDepositAddressCard({
  capability,
  masterAddress,
  addressState,
  asset,
  assetOptions,
  onAssetChange,
}: UnitDepositAddressCardProps) {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  // `useCopy` 按值记已复制态：换资产 / 换资产地址后旧的 ✓ 不会糊在新地址上。
  const { copy, isCopied } = useCopy();

  const vendorAssetSymbol = capability.vendorAssetSymbol ?? capability.asset;
  const trackedDeposit = useTrackedUnitDeposit({ masterAddress, vendorAssetSymbol });
  const safetyNotice = unitDepositSafetyNotice(capability);

  const chainLabel = capability.chain.label;
  const minimum = capability.minimum ?? "…";
  const feeAmount = capability.fee?.amount ?? "…";
  const feeAsset = capability.fee?.asset ?? asset;
  const eta = capability.eta ?? "…";

  return (
    <View testID="unit-deposit-address-card" className="gap-2.5">
      {/* 资产卡：capability 只发布一枚资产时按既有单资产版式渲染（与 USDC 分支同一组件）。 */}
      <FundingAssetChoice
        testID="deposit-asset"
        direction="deposit"
        assetOptions={assetOptions}
        selected={asset}
        onSelect={onAssetChange}
      />

      <FundingLockedNetworkRow
        label={t`Deposit from network`}
        value={chainLabel}
        testID="unit-deposit-network"
        dotColor={null}
      />

      {/* 骨架与 ready 态同形（QR 位 + 地址块），地址回来时只换内容不换高度（web 同名件同口径）。 */}
      {addressState.status === "loading" && (
        <>
          <SkeletonBlocks className="items-center py-2">
            <Skeleton className="h-[170px] w-[170px] rounded-card" />
          </SkeletonBlocks>

          <View
            testID="unit-deposit-address-loading"
            accessibilityRole="progressbar"
            className="gap-1.5 rounded-card bg-fill-2 px-3.5 py-[13px]"
          >
            <Text className="font-semibold text-label text-muted-foreground">
              {t`Generating your deposit address…`}
            </Text>
            <SkeletonBlocks>
              <Skeleton className="w-full rounded-xs" matchText={ADDRESS_TEXT_CLASS} />
            </SkeletonBlocks>
          </View>
        </>
      )}

      {addressState.status === "unavailable" && (
        <Callout testID="unit-deposit-address-unavailable" tone="short" alert>
          {addressState.reason === "changed"
            ? t`The deposit address changed. Refresh the page or contact support.`
            : t`This deposit address is temporarily unavailable. Please try again later.`}
        </Callout>
      )}

      {addressState.status === "ready" && (
        <>
          {/* mobile 恒为 embedded 钱包（ADR-0041），QR 恒展示——不像 web 还要按钱包类型分叉。 */}
          <QrCard value={addressState.address} className="my-2 self-center" />

          <View className="gap-1.5 rounded-card bg-fill-2 px-3.5 py-[13px]">
            <Text className="font-semibold text-label text-muted-foreground">
              {i18n._(
                msg({ message: `Your ${ph({ chainLabel })} ${ph({ asset })} deposit address` }),
              )}
            </Text>
            <Pressable
              testID="unit-deposit-address-copy"
              accessibilityRole="button"
              accessibilityLabel={
                isCopied(addressState.address) ? t`Address copied` : t`Copy address`
              }
              onPress={() => copy(addressState.address)}
              className="flex-row items-center gap-2.5"
            >
              <Text
                selectable
                className={`flex-1 ${ADDRESS_TEXT_CLASS} text-foreground`}
                numberOfLines={1}
              >
                {addressState.address}
              </Text>
              <Icon
                name={isCopied(addressState.address) ? "checkmark" : "copy-outline"}
                size={16}
                color={isCopied(addressState.address) ? colors.primary : colors.mutedForeground}
              />
            </Pressable>
          </View>

          {trackedDeposit !== null && (
            <Text
              testID="unit-deposit-pending-operation"
              className="font-normal text-label leading-4 text-muted-foreground"
            >
              {pendingOperationText(i18n, trackedDeposit.phase)}
            </Text>
          )}
        </>
      )}

      {/* 最小额 / 费用 / 到账时间与两段说明只依赖 capability，loading 期照常显示——地址到了不再撑高；
          unavailable 不展示地址，也就不给这组围绕地址的说明。 */}
      {addressState.status !== "unavailable" && (
        <>
          <View className="px-1">
            <Row size="sm" label={t`Minimum deposit`} value={`${minimum} ${asset}`} />
            <Row size="sm" label={t`Estimated fee`} value={`~${feeAmount} ${feeAsset}`} />
            <Row size="sm" mono={false} label={t`Est. arrival`} value={`~${eta}`} />
          </View>

          <Text className="font-normal px-2 text-caption leading-4 text-text-3">
            {unitDepositSubtitleText(i18n, eta, feeAmount, feeAsset, chainLabel)}{" "}
            <Text className="text-primary underline" onPress={() => void openUnitSupport()}>
              {t`For support with your deposit, open a ticket with Unit.`}
            </Text>
          </Text>

          <Text className="font-normal px-2 text-caption leading-4 text-text-3">
            <Text className="font-bold text-foreground">{t`Important:`} </Text>
            {unitDepositWarningText(i18n, safetyNotice)}
          </Text>
        </>
      )}
    </View>
  );
}
