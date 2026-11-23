import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { useThemeColors } from "../../../../platform/theme/useThemeColors";
import { Icon, PillTabs, SearchField, SheetFlashList, SheetHeader } from "../../../../ui";
import { isQuickOverlayStudy } from "./chartStudyCatalog";
import type { ChartStudyController, ChartStudyState } from "./chartStudyController";
import { StudyFeedbackMessage } from "./StudyFeedbackMessage";
import { useChartStudyState } from "./useChartStudyState";

type CatalogFilter = "all" | "added";

interface IndicatorsSheetProps {
  readonly controller: ChartStudyController;
}

function filterCatalog(
  state: ChartStudyState,
  query: string,
  filter: CatalogFilter,
): ReadonlyArray<string> {
  const normalizedQuery = query.trim().toLowerCase();
  return state.catalog.filter((name) => {
    if (filter === "added" && state.entities[name] === undefined) return false;
    return normalizedQuery.length === 0 || name.toLowerCase().includes(normalizedQuery);
  });
}

export function IndicatorsSheet({ controller }: IndicatorsSheetProps) {
  const colors = useThemeColors();
  const { t } = useLingui();
  const studyState = useChartStudyState(controller);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<CatalogFilter>("all");
  const visibleStudies = filterCatalog(studyState, query, filter);

  return (
    <View testID="indicators-sheet" className="flex-1">
      <SheetHeader title={t`Indicators`} />
      <View className="px-5 pb-3 pt-3">
        <SearchField
          testID="indicator-search"
          clearTestID="indicator-search-clear"
          value={query}
          onChangeText={setQuery}
          placeholder={t`Search indicators`}
        />
      </View>
      <View className="px-5 pb-2">
        <PillTabs
          options={[
            { value: "all", label: t`All` },
            { value: "added", label: t`Added` },
          ]}
          value={filter}
          onChange={setFilter}
          testID="indicator-filter"
        />
      </View>
      {studyState.feedback !== undefined ? (
        <StudyFeedbackMessage
          feedback={studyState.feedback}
          className="px-5 pb-2 text-caption text-short"
        />
      ) : null}
      <SheetFlashList
        data={visibleStudies}
        keyExtractor={(name) => name}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: 20 }}
        renderItem={({ item: name }) => {
          const checked = studyState.entities[name] !== undefined;
          const pendingOperation = studyState.pending[name];
          const isPending = pendingOperation !== undefined;
          return (
            <Pressable
              testID={`indicator-row-${checked ? "added" : "available"}-${name}`}
              accessibilityRole="checkbox"
              accessibilityLabel={name}
              accessibilityHint={checked ? t`Remove indicator` : t`Add indicator`}
              accessibilityState={
                isPending ? { checked, disabled: true, busy: true } : { checked, disabled: false }
              }
              disabled={isPending}
              onPress={() =>
                controller.toggleStudy(name, { forceOverlay: isQuickOverlayStudy(name) })
              }
              className="flex-row items-center justify-between border-b border-hair py-3.5"
            >
              <View className="min-w-0 flex-1 pr-3">
                <Text
                  className={
                    checked
                      ? "text-title font-semibold text-primary"
                      : "text-title font-semibold text-foreground"
                  }
                >
                  {name}
                </Text>
                {pendingOperation !== undefined ? (
                  <Text className="font-normal mt-0.5 text-caption text-text-3">
                    {pendingOperation === "adding" ? t`Adding…` : t`Removing…`}
                  </Text>
                ) : null}
              </View>
              <Icon
                accessible={false}
                name={checked ? "checkmark-circle" : "add-circle-outline"}
                size={20}
                color={checked ? colors.primary : colors.text3}
              />
            </Pressable>
          );
        }}
        ListEmptyComponent={
          <Text className="font-normal py-8 text-center text-label text-text-3">{t`No indicators found.`}</Text>
        }
      />
    </View>
  );
}
