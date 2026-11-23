// 列表排序表头（稿 market-picker.jsx：`Name / Vol` · `Last price / 24h`）。排序只在四档预设里切（spec §5）：
// Vol → volume，24h 在 gainers / losers 之间切；Name 与 Last price 只作列名，不可点、不画箭头。
// 可点列头走 `ui` 的 `SortHeader`（SIGLA-1601）。
import { Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import {
  setMarketSelectorSortPreset,
  sortColumnOf,
  sortPresetForColumnClick,
  type MarketSelectorColumn,
  type MarketSelectorSortPreset,
} from "@sigla/market-selector";

import { SortHeader, type SortDirection } from "../../ui";

function directionOf(
  column: MarketSelectorColumn,
  preset: MarketSelectorSortPreset,
): SortDirection | null {
  if (sortColumnOf(preset) !== column) return null;
  return preset === "losers" ? "asc" : "desc";
}

function SortableLabel({
  testID,
  label,
  column,
  sortPreset,
}: {
  readonly testID: string;
  readonly label: string;
  readonly column: MarketSelectorColumn;
  readonly sortPreset: MarketSelectorSortPreset;
}) {
  const next = sortPresetForColumnClick(column, sortPreset);
  return (
    <SortHeader
      testID={testID}
      size="xs"
      label={label}
      direction={directionOf(column, sortPreset)}
      onPress={() => {
        if (next !== null) setMarketSelectorSortPreset(next);
      }}
    />
  );
}

export function MarketListSortHeader({
  testIDPrefix,
  sortPreset,
}: {
  readonly testIDPrefix: string;
  readonly sortPreset: MarketSelectorSortPreset;
}) {
  const { t } = useLingui();
  return (
    <View className="flex-row items-center justify-between px-gutter pb-1.5 pt-2.5">
      <View className="flex-row items-center gap-1">
        <Text className="text-text-3 text-caption font-medium">{t`Name`}</Text>
        <Text className="text-text-3 text-caption">/</Text>
        <SortableLabel
          testID={`${testIDPrefix}-sort-volume`}
          label={t`Vol`}
          column="volume24h"
          sortPreset={sortPreset}
        />
      </View>
      <View className="flex-row items-center gap-1">
        <Text className="text-text-3 text-caption font-medium">{t`Last price`}</Text>
        <Text className="text-text-3 text-caption">/</Text>
        <SortableLabel
          testID={`${testIDPrefix}-sort-change`}
          label={t`24h`}
          column="change24h"
          sortPreset={sortPreset}
        />
      </View>
    </View>
  );
}
