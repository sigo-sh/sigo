import { useState } from "react";
import { Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { useMarketFundingHistory, type MarketFundingRange } from "@sigla/perps";

import { Card, Segmented, Skeleton, SkeletonBlocks, StatePanel } from "../../../../ui";
import { FundingRateChart } from "./FundingRateChart";

/**
 * 资金费图骨架（SIGLA-643）——逐块对着 `FundingRateChart` 排：`gap-3` 两段序列（每段 =
 * 标题行 + 图例/说明行 + 72pt 绘图区，`gap-1.5`）+ 底部起止时间行。72pt 取自 `CHART_HEIGHT`，
 * 圆角取自绘图区的 `rounded-md`（稿 plot `RAD.md`），故骨架↔就绪之间这块面的高度不变。
 */
function FundingSeriesSkeleton({ showKeys }: { showKeys: boolean }) {
  return (
    <View className="gap-1.5">
      <View className="flex-row items-center justify-between">
        <Skeleton className="h-4 w-24 rounded-xs" />
        <Skeleton className="h-4 w-16 rounded-xs" />
      </View>
      {showKeys ? (
        <View className="flex-row gap-4">
          <Skeleton className="h-3.5 w-14 rounded-xs" />
          <Skeleton className="h-3.5 w-14 rounded-xs" />
        </View>
      ) : null}
      <Skeleton className="h-[72px] rounded-md" />
    </View>
  );
}

export function ChartFundingHistory({ coin }: { coin: string }) {
  const { t } = useLingui();
  const [range, setRange] = useState<MarketFundingRange>("8h");
  const history = useMarketFundingHistory(coin, range);
  const hasHistory = history.data !== undefined && history.data.length > 0;
  const isLoadingWithoutHistory = !hasHistory && history.isFetching;
  const isErrorWithoutHistory = !hasHistory && !history.isFetching && history.isError;
  const isEmpty =
    !hasHistory && !history.isFetching && !history.isError && history.data?.length === 0;
  const ranges: ReadonlyArray<{ readonly label: string; readonly value: MarketFundingRange }> = [
    { label: t`1h`, value: "1h" },
    { label: t`8h`, value: "8h" },
    { label: t`D`, value: "1d" },
  ];

  function retry() {
    if (!history.isFetching) void history.refetch();
  }

  return (
    <Card testID="funding-history-panel" pad="none">
      <View className="px-3.5 py-3">
        <View className="mb-3 flex-row items-center justify-between">
          <Text className="text-body font-semibold text-foreground">{t`Funding`}</Text>
          <Segmented
            options={ranges}
            value={range}
            onChange={setRange}
            testID="funding-range"
            className="w-40"
          />
        </View>

        {isLoadingWithoutHistory && (
          <View
            testID="funding-history-loading"
            accessibilityRole="progressbar"
            accessibilityLabel={t`Loading…`}
            accessibilityLiveRegion="polite"
          >
            <SkeletonBlocks className="min-h-52 gap-3">
              {/* 第一段（资金费率）带正负图例行，第二段（累计）没有——照就绪态原样。 */}
              <FundingSeriesSkeleton showKeys />
              <FundingSeriesSkeleton showKeys={false} />
              <View className="flex-row justify-between">
                <Skeleton className="h-3 w-16 rounded-xs" />
                <Skeleton className="h-3 w-16 rounded-xs" />
              </View>
            </SkeletonBlocks>
          </View>
        )}

        {isErrorWithoutHistory && (
          // 与骨架 / 空态同高（min-h-52），切态时图表区不跳版。
          <View className="min-h-52 justify-center">
            <StatePanel
              testID="funding-history-error"
              size="sm"
              message={t`Unavailable`}
              onRetry={retry}
            />
          </View>
        )}

        {isEmpty && (
          <Text
            testID="funding-history-empty"
            className="font-normal min-h-52 py-20 text-center text-caption text-muted-foreground"
            accessibilityLiveRegion="polite"
          >
            {t`No funding history`}
          </Text>
        )}

        {hasHistory && <FundingRateChart rows={history.data} range={range} />}
      </View>
    </Card>
  );
}
