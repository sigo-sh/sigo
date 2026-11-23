// 充提资产选择 sheet（SIGLA-890，设计稿 screen-transfer.jsx 的 `Deposit asset` / `Withdraw asset`）。
//
// 行 = 符号 + 选中 ✓（底色高亮照稿，✓ 与 ChoiceSheet 的选中语义对齐）。对齐 HL 官方：不画资产图标、不带网络副标、
// 不带余额列（充提两个方向同款）。
// 搜索按符号过滤；**不 autoFocus**——键盘一弹会把列表挤到只剩两三行，多数人不搜直接点。
//
// 🔒 本件不负责关闭（ADR-0063「sheet body 纯视觉」）：选中只回调，关闭与「同项不切」归触发卡。
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type { FundingAssetOption } from "@sigla/funds";

import { useThemeColors } from "../../platform/theme/useThemeColors";
import { Icon, SearchField, SheetFlashList, SheetHeader } from "../../ui";

export interface FundingAssetSheetProps {
  readonly title: string;
  readonly assetOptions: readonly FundingAssetOption[];
  readonly selected: string;
  readonly onSelect: (symbol: string) => void;
  /** 容器落 `${testID}-sheet`，每行落 `${testID}-${symbol}`。 */
  readonly testID: string;
}

export function FundingAssetSheet({
  title,
  assetOptions,
  selected,
  onSelect,
  testID,
}: FundingAssetSheetProps) {
  const { t } = useLingui();
  const colors = useThemeColors();
  const [query, setQuery] = useState("");

  const rows = assetOptions.map((option) => ({ symbol: option.symbol }));
  const needle = query.trim().toLowerCase();
  const visibleRows =
    needle.length === 0 ? rows : rows.filter((row) => row.symbol.toLowerCase().includes(needle));

  return (
    <View testID={`${testID}-sheet`} className="flex-1">
      <SheetHeader title={title} />
      <View className="px-5 pb-2 pt-3">
        <SearchField
          testID={`${testID}-search`}
          clearTestID={`${testID}-search-clear`}
          value={query}
          onChangeText={setQuery}
          placeholder={t`Search a supported asset`}
        />
      </View>
      <SheetFlashList
        data={visibleRows}
        keyExtractor={(row) => row.symbol}
        renderItem={({ item: row }) => {
          const isSelected = row.symbol === selected;
          return (
            <Pressable
              testID={`${testID}-${row.symbol}`}
              accessibilityRole="radio"
              accessibilityState={{ selected: isSelected }}
              accessibilityLabel={row.symbol}
              onPress={() => onSelect(row.symbol)}
              className={`flex-row items-center gap-3 px-5 py-3.5 ${isSelected ? "bg-fill-2" : ""}`}
            >
              <Text className="min-w-0 flex-1 text-title font-bold text-foreground">
                {row.symbol}
              </Text>
              {isSelected && <Icon name="checkmark" size={18} color={colors.primary} />}
            </Pressable>
          );
        }}
        ListEmptyComponent={
          <Text className="font-normal py-8 text-center text-label text-text-3">
            {t`No assets found.`}
          </Text>
        }
      />
    </View>
  );
}
