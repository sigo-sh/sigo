// 浏览页筛选 sheet（SIGLA-2166）：排序 / Deployer / 显示零成交市场。
//
// 归属：sheet 由浏览屏自持（`useSheet` + `<Sheet>`，ADR-0233），body 留在屏子树里，改动即时生效、
// 「Done」收起。选项全部来自浏览投影（`projectOutcomeBrowse` 的 `venues`），不在壳里另筛一遍。
import { Text, useWindowDimensions, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type { OutcomeBrowseSort } from "@sigla/outcome";

import {
  Chip,
  SectionTitle,
  Sheet,
  sheetBodyListMaxHeight,
  SheetHeader,
  SheetScrollView,
  Toggle,
  type SheetController,
} from "../../../../ui";
import type { OutcomeBrowseLabels } from "./outcomeBrowseFormat";

const SORTS: ReadonlyArray<OutcomeBrowseSort> = ["volume", "endingSoon", "probability"];

export interface OutcomeBrowseFiltersSheetProps {
  readonly controller: SheetController<void>;
  readonly labels: OutcomeBrowseLabels;
  readonly sort: OutcomeBrowseSort;
  readonly venue: string | undefined;
  readonly venues: ReadonlyArray<string>;
  readonly showEmpty: boolean;
  readonly onChangeSort: (sort: OutcomeBrowseSort) => void;
  readonly onChangeVenue: (venue: string | undefined) => void;
  readonly onChangeShowEmpty: (show: boolean) => void;
}

export function OutcomeBrowseFiltersSheet({
  controller,
  labels,
  sort,
  venue,
  venues,
  showEmpty,
  onChangeSort,
  onChangeVenue,
  onChangeShowEmpty,
}: OutcomeBrowseFiltersSheetProps) {
  const { t } = useLingui();
  const { height } = useWindowDimensions();
  return (
    <Sheet controller={controller} testID="outcome-browse-filter-sheet">
      <SheetHeader
        title={t`Filter and sort`}
        done={{
          label: t`Done`,
          onPress: () => controller.confirm(),
          testID: "outcome-browse-filter-done",
        }}
      />
      <SheetScrollView
        style={{ maxHeight: sheetBodyListMaxHeight(height) }}
        contentContainerClassName="px-5 pb-8"
      >
        <SectionTitle>{t`Sort by`}</SectionTitle>
        <View className="flex-row flex-wrap gap-2">
          {SORTS.map((option) => (
            <Chip
              key={option}
              testID={`outcome-browse-sort-${option}`}
              on={sort === option}
              onPress={() => onChangeSort(option)}
            >
              {labels.sort[option]}
            </Chip>
          ))}
        </View>

        {venues.length === 0 ? null : (
          <>
            <SectionTitle>{t`Deployer`}</SectionTitle>
            <View className="flex-row flex-wrap gap-2">
              <Chip
                testID="outcome-browse-venue-all"
                on={venue === undefined}
                onPress={() => onChangeVenue(undefined)}
              >
                {t`All`}
              </Chip>
              {venues.map((value) => (
                <Chip
                  key={value}
                  testID={`outcome-browse-venue-${value}`}
                  on={venue === value}
                  onPress={() => onChangeVenue(value)}
                >
                  {value}
                </Chip>
              ))}
            </View>
          </>
        )}

        <SectionTitle>{t`Markets`}</SectionTitle>
        <View className="flex-row items-center justify-between">
          <View className="min-w-0 flex-1 gap-0.5 pr-3">
            <Text className="text-body font-semibold text-foreground">
              {t`Show zero-volume markets`}
            </Text>
            <Text className="text-label text-muted-foreground">
              {t`Markets with no 24h volume are hidden by default.`}
            </Text>
          </View>
          <Toggle
            testID="outcome-browse-show-empty"
            on={showEmpty}
            onChange={onChangeShowEmpty}
            accessibilityLabel={t`Show zero-volume markets`}
          />
        </View>
      </SheetScrollView>
    </Sheet>
  );
}
