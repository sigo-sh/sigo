// 资产选择触发卡（Deposit 与 Withdraw 共用，SIGLA-871 → SIGLA-890）——capability 投影驱动，
// 壳不持有静态资产清单。
//
// 版式照设计稿 screen-transfer.jsx：一张符号 + chevron 的卡（不画资产图标），点开资产 sheet 选择；多资产
// 不再平铺成整屏 radio 列表。稿里的副标（`→ Perp account` 目的地 / 资产全名）不画：目的地文案
// ADR-0145 决策 7 已去掉，capability 也不带资产全名。只有一项时卡不可点、无 chevron。
import { Pressable, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type { FundingAssetOption, FundingDirection } from "@sigla/funds";

import { useThemeColors } from "../../platform/theme/useThemeColors";
import { Icon, Sheet, useSheet } from "../../ui";
import { FundingAssetSheet } from "./FundingAssetSheet";

interface Props {
  readonly direction: FundingDirection;
  readonly assetOptions: readonly FundingAssetOption[];
  readonly selected: string;
  readonly onSelect: (symbol: string) => void;
  readonly testID: string;
  /** 流程进行中锁住资产切换（如 USDT 兑换已动过钱包，切走会卸载进度，SIGLA-880）。 */
  readonly disabled?: boolean;
}

export function FundingAssetChoice({
  direction,
  assetOptions,
  selected,
  onSelect,
  testID,
  disabled = false,
}: Props) {
  const { t } = useLingui();
  const colors = useThemeColors();
  // 卡自持选择 sheet（ADR-0233）：叠在充提表单上，选中 = 确认本次请求，回调在原生关闭完成后才换资产。
  const pickerSheet = useSheet<string>();

  const body = (
    <Text className="min-w-0 flex-1 text-title font-bold text-foreground">{selected}</Text>
  );

  if (assetOptions.length <= 1) {
    return (
      <View testID={testID} className="flex-row items-center gap-3 rounded-lg bg-fill-2 px-4 py-3">
        {body}
      </View>
    );
  }

  const openPicker = async (): Promise<void> => {
    const outcome = await pickerSheet.present();
    // 取消保留原值；重选当前项只关不回调（上层换资产会清空金额与写状态）。
    if (outcome.status === "confirmed" && outcome.value !== selected) onSelect(outcome.value);
  };

  return (
    <>
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={selected}
        accessibilityHint={t`Choose an asset`}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={() => void openPicker()}
        className={`flex-row items-center gap-3 rounded-lg bg-fill-2 px-4 py-3 ${disabled ? "opacity-40" : ""}`}
      >
        {body}
        <Icon name="chevron-forward" size={17} color={colors.text3} />
      </Pressable>
      {/* 最多约 16 项 + 搜索框：large 档 + 虚拟化列表内滚，过滤时 sheet 不跟着跳高。 */}
      <Sheet controller={pickerSheet} size="large" testID={`${testID}-native-sheet`}>
        <FundingAssetSheet
          title={direction === "withdraw" ? t`Withdraw asset` : t`Deposit asset`}
          assetOptions={assetOptions}
          selected={selected}
          onSelect={pickerSheet.confirm}
          testID={testID}
        />
      </Sheet>
    </>
  );
}
