// 概率图卡（照稿 pred-detail.jsx 的 chart card）：头条读数 + 折线 + 时间框档 + 多线图例。
//
// 序列组装全在内核：`chartTokenIds`（要拉哪几条腿——binary 只 Yes、multi 剔已结算后 top 4）
// + `projectProbabilitySeries`（历史 → 线）。壳只负责选档、量宽、画。
import { useState } from "react";
import { Text, View } from "react-native";
import { useSharedValue } from "react-native-reanimated";
import { Trans, useLingui } from "@lingui/react/macro";

import { usePriceHistories, type EventDetailView } from "@sigla/prediction";
import {
  chartTokenIds,
  formatChancePercent,
  probabilityChartMode,
  projectProbabilitySeries,
} from "@sigla/prediction/shell";
import { formatDateTime } from "@sigla/shared-kernel";

import { Card, NO_HIT, PillTabs, ScrubReadout, Skeleton } from "../../../ui";
import { outcomeColor } from "../predictionPalette";
import { SurfaceError } from "../SurfaceStates";
import { DEFAULT_PREDICTION_INTERVAL, PREDICTION_INTERVALS } from "./predictionIntervals";
import { ProbabilityChart } from "./ProbabilityChart";
import { probabilityScrubReadings } from "./probabilityScrubReadings";

export function DetailChartCard({ view }: { view: EventDetailView }) {
  const { i18n } = useLingui();
  const [interval, setInterval] = useState(DEFAULT_PREDICTION_INTERVAL);
  const tokenIds = chartTokenIds(view);
  const { series: histories, isLoading, isError, refetch } = usePriceHistories(tokenIds, interval);
  const series = projectProbabilitySeries(view, histories);
  // 图与图例共用同一个命中索引 ⇒ 图例数字跟着十字线走（官方：图例是活的读数面板）。
  const scrubIndex = useSharedValue(NO_HIT);
  // 十字线时间戳走 kernel 的日期时间单一门面（ADR 记在 `shared-kernel/datetime`）：本壳不另开第二处，
  // 也不自己拼 `Intl` 选项——iOS Hermes 上 `{ calendar: "gregory" }` 静默失效，th-TH 会渲成佛历。
  const readings = probabilityScrubReadings(series, {
    time: (unixSeconds) => formatDateTime(unixSeconds * 1000, i18n.locale),
    chance: formatChancePercent,
  });
  // 图例只在 3~4 条线时出（2 条线稿里走末端标签，本版未做末端标签，故 2 条也给图例——
  // 没有任何标注的两条彩线读不出谁是谁）。
  const showLegend = probabilityChartMode(series.length) !== "bare";

  return (
    <Card className="gap-3">
      <View className="flex-row items-baseline gap-2">
        <Text className="text-display font-extrabold tabular-nums text-foreground">
          {formatChancePercent(view.headline.yes.price)}
        </Text>
        <Text className="text-label font-bold text-muted-foreground" numberOfLines={1}>
          {view.headline.label}
        </Text>
      </View>

      {isLoading ? (
        // 图卡高度是确定的（`h-[180px]` 与就绪态同盒），骨架直接占满 —— 曲线到位时不改高度。
        <Skeleton className="h-[180px] rounded-md" testID="prediction-detail-chart-loading" />
      ) : isError ? (
        // 🔴 **失败 ≠ 没有历史**：两者都是「不加载 + 空序列」，只有 hook 分得出（它为此专门给了
        // `isError`）。把一次网络故障渲成「这个盘没有历史」是对市场事实的错误断言，且不给出路——
        // 与浏览面失败态同一条纪律，故这里复用同一颗 Retry。
        <View className="h-[180px] items-center justify-center">
          <SurfaceError onRetry={refetch} />
        </View>
      ) : series.length === 0 ? (
        // 走到这里才是真的没有历史（新开的盘常见）⇒ 明说，别留一块空白。
        <View className="h-[180px] items-center justify-center">
          <Text className="text-center text-body text-muted-foreground">
            <Trans>No price history available.</Trans>
          </Text>
        </View>
      ) : (
        <ProbabilityChart series={series} readings={readings} scrubIndex={scrubIndex} />
      )}

      <PillTabs
        options={PREDICTION_INTERVALS}
        value={interval}
        onChange={setInterval}
        accessibilityRole="radio"
        fill
        testID="prediction-interval"
      />

      {showLegend ? (
        <View className="flex-row flex-wrap gap-x-3.5 gap-y-1.5">
          {series.map((line, index) => (
            <View key={line.tokenId} className="flex-row items-center gap-1.5">
              <View
                className="rounded-full"
                style={{ width: 8, height: 8, backgroundColor: outcomeColor(line.colorIndex) }}
              />
              <Text className="text-label font-medium text-muted-foreground" numberOfLines={1}>
                {line.label}
              </Text>
              <ScrubReadout
                index={scrubIndex}
                values={readings.lines[index]?.chances ?? []}
                fallback={formatChancePercent(line.latest)}
                className="w-[32px] text-label font-semibold tabular-nums text-foreground"
              />
            </View>
          ))}
        </View>
      ) : null}
    </Card>
  );
}
