// Vault 详情 hero 图（SIGLA-1051）—— 字段与切换对齐 web `VaultDetailContent` 的 HeroChart：
// Vault Performance / Your Performance × PnL / Value × 24h / 7D / 30D / All。投影与展示串全走 `@sigla/vaults` 的
// `vaultHeroChartOf`（两壳同一份），本件只做渲染；版式按设计稿 screen-vault-detail.jsx 的图表卡。
// 范围是列表与详情共用的偏好（`useVaultRangePreference`），由容器传入已落档的 `range`。
import { Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type {
  VaultAprTone,
  VaultChartScope,
  VaultDetail,
  VaultDetailRange,
  VaultPerformanceMetric,
  VaultPersonalPerformance,
} from "@sigla/vaults";
import { vaultHeroChartOf } from "@sigla/vaults/shell";

import { trendTone } from "../../../../platform/format/signedTone";
import type { ThemePalette } from "../../../../platform/theme/palette";
import { useThemeColors } from "../../../../platform/theme/useThemeColors";
import { AreaCurve, Card, Chip, Segmented, SignedText, Skeleton, toneClass } from "../../../../ui";

const EMPTY_VALUE = "N/A";

// 收 palette 而不是钉模块级常量——AreaCurve 的 stroke 是 imperative 色，主题切换必须跟着重算。
function toneColor(tone: VaultAprTone, colors: ThemePalette): string {
  if (tone === "positive") return colors.long;
  if (tone === "negative") return colors.short;
  return colors.text3;
}

interface VaultHeroChartProps {
  readonly detail: VaultDetail;
  readonly personalPerformance: VaultPersonalPerformance | null | undefined;
  readonly isPersonalPerformanceLoading: boolean;
  readonly range: VaultDetailRange;
  readonly availableRanges: readonly VaultDetailRange[];
  readonly metric: VaultPerformanceMetric;
  readonly scope: VaultChartScope;
  readonly onRangeChange: (range: VaultDetailRange) => void;
  readonly onMetricChange: (metric: VaultPerformanceMetric) => void;
  readonly onScopeChange: (scope: VaultChartScope) => void;
}

export function VaultHeroChart({
  detail,
  personalPerformance,
  isPersonalPerformanceLoading,
  range,
  availableRanges,
  metric,
  scope,
  onRangeChange,
  onMetricChange,
  onScopeChange,
}: VaultHeroChartProps) {
  const { t } = useLingui();
  const colors = useThemeColors();
  const availableRangeSet = new Set(availableRanges);
  const rangeLabels: Record<VaultDetailRange, string> = {
    day: t`24h`,
    week: t`7D`,
    month: t`30D`,
    allTime: t`All`,
  };
  const metricLabel =
    metric === "pnl" ? t`PnL` : t({ message: "Value", context: "vault-account-value" });
  const isPersonal = scope === "personal";
  const chart = vaultHeroChartOf({ detail, personalPerformance, scope, metric, range });
  const { pnlUsd } = chart;
  const headline = (metric === "pnl" ? chart.text.pnl : chart.text.accountValue) ?? EMPTY_VALUE;

  return (
    <Card className="mb-3.5" testID="vault-hero-chart">
      <Segmented
        testID="vault-chart-scope"
        options={[
          { value: "vault", label: t`Vault Performance` },
          { value: "personal", label: t`Your Performance` },
        ]}
        value={scope}
        onChange={(next) => onScopeChange(next === "personal" ? "personal" : "vault")}
      />
      <View className="mt-3 flex-row items-start justify-between gap-2.5">
        <View className="min-w-0 flex-1">
          <Text className="text-label font-medium text-muted-foreground">
            {metricLabel} · {rangeLabels[range]}
          </Text>
          <Text
            testID="vault-performance-headline"
            className={`mt-0.5 text-display-sm font-bold tabular-nums ${toneClass(
              // Account Value 是读数不是带符号数：不带语义色，别落 neutral 的弱化色。
              metric === "value" ? undefined : trendTone(chart.headlineTone),
            )}`}
          >
            {headline}
          </Text>
          {metric === "value" && pnlUsd !== null && (
            <SignedText
              testID="vault-performance-pnl"
              size="sm"
              weight="semibold"
              tone={trendTone(chart.pnlTone)}
              text={chart.text.pnl ?? EMPTY_VALUE}
              className="mt-0.5"
            />
          )}
          {isPersonal && !isPersonalPerformanceLoading && (
            <View testID="vault-personal-summary" className="mt-1.5 gap-0.5">
              <Text className="font-normal text-label text-muted-foreground">
                {t`All-time PnL`}: {chart.text.personalAllTimePnl ?? EMPTY_VALUE}
              </Text>
              <Text className="font-normal text-label text-muted-foreground">
                {t`Unrealized PnL`}: {chart.text.personalUnrealizedPnl ?? EMPTY_VALUE}
              </Text>
            </View>
          )}
        </View>
        <View className="w-[132px]">
          <Segmented
            testID="vault-chart-metric"
            options={[
              { value: "pnl", label: t`PnL` },
              { value: "value", label: t({ message: "Value", context: "vault-account-value" }) },
            ]}
            value={metric}
            onChange={(next) => onMetricChange(next === "value" ? "value" : "pnl")}
          />
        </View>
      </View>
      <View className="mb-1 mt-3 h-[120px]">
        {isPersonal && isPersonalPerformanceLoading ? (
          <Skeleton
            testID="vault-personal-performance-loading"
            className="h-[120px] w-full rounded-card"
          />
        ) : chart.hasPerformance ? (
          <AreaCurve
            values={chart.points.map((point) => point.value).map(Number)}
            color={toneColor(chart.chartTone, colors)}
            height={120}
          />
        ) : (
          <View
            testID={isPersonal ? "vault-personal-performance-empty" : "vault-performance-empty"}
            className="h-[120px] items-center justify-center rounded-card bg-fill-3"
          >
            <Text className="font-normal text-label text-muted-foreground">
              {isPersonal ? t`No personal performance history.` : t`No data yet`}
            </Text>
          </View>
        )}
      </View>
      <View className="mt-2 flex-row gap-1.5">
        {chart.ranges.map((item) => (
          <Chip
            key={item}
            fill
            testID={`vault-detail-range-${item}`}
            on={range === item}
            disabled={!availableRangeSet.has(item)}
            onPress={() => onRangeChange(item)}
          >
            {rangeLabels[item]}
          </Chip>
        ))}
      </View>
    </Card>
  );
}
