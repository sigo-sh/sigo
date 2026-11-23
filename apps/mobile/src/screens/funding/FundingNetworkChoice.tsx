// 资金网络 / route 选择触发卡（Deposit 与 Withdraw 共用，设计稿 screen-transfer.jsx 的
// `Deposit from network` / `Withdraw to network` 组）。
//
// 稿只画了一行「色点 + 网名 + 🔒 Only network supported」，因为 mockup 里只有一条路。本仓的
// `getFundingRoutes` 会给出 1~3 条（deposit 方向按 HL `usdcRouting` 默认 route 决定是否带出显式
// Legacy Bridge 兼容项，另有 HyperEVM route；withdraw 方向 ADR-0145 决策 4 不给 Arbitrum 手选，
// 只多出 HyperEVM）。几条路的费用 / 最低额 / executor 都不同，藏不得——但不再平铺成单选组
// （SIGLA-918）：与资产卡 `FundingAssetChoice` 同构，卡 + chevron 点开 `ChoiceSheet`，每项一句
// 说明讲清差异；只有一条路时同一张卡不可点、无 chevron，保留稿的 🔒 锁定提示。
//
// 说明句只讲「是哪条路」，不放 fee / 最低额——实时数字留在 summary，sheet 不另读报价。口径见
// https://hyperliquid.gitbook.io/hyperliquid-docs/hypercore/usdc（CCTP 走 Circle 原生 USDC；
// legacy Arbitrum bridge 另存一套）。USDC2 只是 testnet legacy 的到账资产，故说明句不写它。
import { Pressable, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type { FundingDirection, FundingRoute, FundingRouteId } from "@sigla/funds";

import { useThemeColors } from "../../platform/theme/useThemeColors";
import { ChoiceSheet, fixedColors, Icon, Sheet, useSheet } from "../../ui";
import { fundingRouteLabel } from "./fundingRoutePresentation";

function routeDotColor(routeId: FundingRouteId): string {
  return routeId === "hyperevm"
    ? fixedColors.networkDot.hyperliquid
    : fixedColors.networkDot.arbitrum;
}

function NetworkDot({ color }: { readonly color: string }) {
  return (
    <View className="h-[9px] w-[9px] shrink-0 rounded-full" style={{ backgroundColor: color }} />
  );
}

interface Props {
  readonly direction: FundingDirection;
  readonly label: string;
  readonly routes: readonly FundingRoute[];
  readonly selectedId: FundingRouteId;
  readonly onSelect: (routeId: FundingRouteId) => void;
  /** 卡落 `testID`；sheet 落 `${testID}-sheet`，每项 `${testID}-${routeId}`。 */
  readonly testID: string;
}

export function FundingNetworkChoice({
  direction,
  label,
  routes,
  selectedId,
  onSelect,
  testID,
}: Props) {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  // 卡自持选择 sheet（ADR-0233）：叠在充提表单上，选中 = 确认本次请求，换 route 在原生关闭完成后才回调。
  const pickerSheet = useSheet<FundingRouteId>();
  const selected = routes.find((route) => route.id === selectedId) ?? routes[0];
  const selectedLabel = selected === undefined ? "" : fundingRouteLabel(i18n, selected);
  const dotColor = routeDotColor(selected?.id ?? selectedId);

  if (routes.length <= 1) {
    return (
      <FundingLockedNetworkRow
        label={label}
        value={selectedLabel}
        dotColor={dotColor}
        testID={testID}
      />
    );
  }

  // 按标签角色取说明，不按 route id：默认 Arbitrum route 不论 CCTP / Legacy 都只讲「原生 USDC」，
  // 「legacy bridge」只描述非默认兼容项（ADR-0145 决策 4）。
  const descriptions: Readonly<Record<FundingRoute["labelKey"], string>> =
    direction === "withdraw"
      ? {
          arbitrum: t`Receive native USDC on Arbitrum`,
          "arbitrum-legacy": t`Via the legacy Arbitrum bridge`,
          hyperevm: t`Move USDC to your HyperEVM address`,
        }
      : {
          arbitrum: t`Native USDC from Arbitrum`,
          "arbitrum-legacy": t`Via the legacy Arbitrum bridge`,
          hyperevm: t`Move USDC from your HyperEVM balance`,
        };

  const openPicker = async (): Promise<void> => {
    const outcome = await pickerSheet.present();
    // 取消保留原值；重选当前项只关不回调——上层换 route 会清空金额与写状态。
    if (outcome.status === "confirmed" && outcome.value !== selectedId) onSelect(outcome.value);
  };

  return (
    <View className="gap-1.5">
      <Text className="px-1 text-caption font-semibold text-text-3">{label}</Text>
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={selectedLabel}
        accessibilityHint={t`Choose a network`}
        onPress={() => void openPicker()}
        className="flex-row items-center gap-2.5 rounded-lg bg-fill-2 px-4 py-3"
      >
        <NetworkDot color={dotColor} />
        <Text className="min-w-0 flex-1 text-body font-bold text-foreground">{selectedLabel}</Text>
        <Icon name="chevron-forward" size={17} color={colors.text3} />
      </Pressable>
      <Sheet controller={pickerSheet} testID={`${testID}-native-sheet`}>
        <ChoiceSheet
          title={label}
          testID={testID}
          options={routes.map((route) => ({
            value: route.id,
            label: fundingRouteLabel(i18n, route),
            description: descriptions[route.labelKey],
          }))}
          value={selectedId}
          onSelect={pickerSheet.confirm}
        />
      </Sheet>
    </View>
  );
}

/**
 * 锁定网络卡：与可选卡同形（同一张 well 卡），无 chevron、不可点，标 🔒 Only network supported。
 * 也供不绑 USDC route 的 vendor 形态直接用（USDT 兑换充值只有一条执行路径，SIGLA-880；
 * Unit 资产的源链，SIGLA-922）。`dotColor={null}` 不画色点——本仓只持有 Arbitrum / HyperEVM
 * 两枚品牌色，Unit 的 Bitcoin / Solana 等链不借用它们。
 */
export function FundingLockedNetworkRow({
  label,
  value,
  testID,
  dotColor = fixedColors.networkDot.arbitrum,
}: {
  readonly label: string;
  readonly value: string;
  readonly testID: string;
  readonly dotColor?: string | null;
}) {
  const { t } = useLingui();
  const colors = useThemeColors();
  return (
    <View className="gap-1.5">
      <Text className="px-1 text-caption font-semibold text-text-3">{label}</Text>
      <View
        testID={testID}
        className="flex-row items-center gap-2.5 rounded-lg bg-fill-2 px-4 py-3"
      >
        {dotColor !== null && <NetworkDot color={dotColor} />}
        <Text className="min-w-0 flex-1 text-body font-bold text-foreground">{value}</Text>
        <Icon name="lock-closed-outline" size={13} color={colors.text3} />
        <Text className="text-label font-semibold text-text-3">{t`Only network supported`}</Text>
      </View>
    </View>
  );
}
