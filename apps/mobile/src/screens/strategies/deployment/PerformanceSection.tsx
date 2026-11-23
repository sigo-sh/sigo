// 部署页的 Performance 区（SIGLA-1884，钉稿 `mobile-deployment`；2026-11-18 策略 UI 评审第 1 批）：主视图 4 个核心数，2026-11-23 策略稿
// 裁决 #3（方案 A）与回测同一组同顺序——Return（标签带 Net PnL）/ Max drawdown / Win rate（标签带笔数）/ Profit factor；More metrics 默认
// 收起，两壳统一 6 项：Payoff ratio / Annualized / Sharpe / Sortino / Calmar / Won · lost（同回测报告的口径，不满 30 天年化类为「—」）；
// ⓘ 讲口径，实盘另讲与回测的差别（原单独的「How live differs」行并进来）。下面是每笔盈亏分布 + 每日盈亏（最近 30 个 UTC 日，最好 /
// 最差 / 上涨天数）。数字都是 strategy 侧算好的十进制串，这里只格式化。
import { useState, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { Plural, useLingui } from "@lingui/react/macro";

import { formatDate } from "@sigla/shared-kernel";
import type { Deployment, DeploymentPerformance } from "@sigla/strategy";
import { dailyPnlSummaryOf } from "@sigla/strategy/shell";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { Card, Icon, Stat } from "../../../ui";
import { pctOrDash, ratioOrDash, signedPct, signedQuote, toneOf } from "../strategyFormat";
import { InfoButton, SectionHeader, type StrategyInfoTopic } from "../StrategyInfo";
import { DailyBars, PnlHistogram } from "./PnlBars";

/** 主视图的一个核心数（两列）。 */
function coreStat(label: ReactNode, value: string, tone?: "long" | "short" | "neutral") {
  return (
    <View className="w-1/2 py-[6px] pr-[8px]">
      <Stat label={label} value={value} size="lg" mono {...(tone === undefined ? {} : { tone })} />
    </View>
  );
}

export function PerformanceCard({
  deployment,
  performance,
  openInfo,
}: {
  readonly deployment: Deployment;
  readonly performance: DeploymentPerformance | undefined;
  readonly openInfo: (topic: StrategyInfoTopic) => () => void;
}) {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  const [more, setMore] = useState(false);
  const live = deployment.mode === "live";
  const started = formatDate(deployment.startedAt, i18n.locale);
  const daySummary = dailyPnlSummaryOf(performance?.daily);
  const stat = (label: string, value: string, tone?: "long" | "short" | "neutral") => (
    <View className="w-1/3 py-[6px] pr-[8px]">
      <Stat label={label} value={value} size="md" mono {...(tone === undefined ? {} : { tone })} />
    </View>
  );
  const header = (
    <SectionHeader
      title={t`Performance`}
      info={
        <InfoButton
          label={t`About performance`}
          onPress={openInfo({
            title: t`Performance`,
            description: live
              ? t`Net PnL is after fees and funding. Same measures as backtest reports, from actual fills on Hyperliquid; annualized return, Sharpe, Sortino and Calmar appear after 30 days. Live differs from backtests: exit orders trigger on the mark price, a triggered market stop can fill up to 10% away from its trigger, market orders can fill partially, and a safety stop at your drawdown cap stays on Hyperliquid.`
              : t`Net PnL is after fees and funding. Same measures as backtest reports, simulated with this run configuration’s fees and slippage; annualized return, Sharpe, Sortino and Calmar appear after 30 days.`,
          })}
        />
      }
      trailing={
        <Text className="text-label text-text-3">
          {i18n._(msg({ message: `Since ${ph({ started })}` }))}
        </Text>
      }
    />
  );
  if (performance === undefined || daySummary === null) {
    return (
      <View>
        {header}
        <Card pad="md">
          <Text className="py-[12px] text-center text-body text-muted-foreground">{t`Loading…`}</Text>
        </Card>
      </View>
    );
  }
  const { stats, distribution, daily } = performance;
  const firstDay = daily[0];
  return (
    <View>
      {header}
      <Card pad="none" className="overflow-hidden" testID="deployment-performance">
        <View className="flex-row flex-wrap px-[14px] pb-[8px] pt-[8px]">
          {coreStat(
            i18n._(msg({ message: `Return · ${ph({ pnl: signedQuote(stats.netPnl) })} USDC` })),
            signedPct(stats.totalReturnPct),
            toneOf(stats.totalReturnPct),
          )}
          {coreStat(t`Max drawdown`, pctOrDash(stats.maxDrawdownPct))}
          {coreStat(
            <Plural
              value={stats.tradeCount}
              one="Win rate · # trade"
              other="Win rate · # trades"
            />,
            pctOrDash(stats.winRatePct),
          )}
          {coreStat(t`Profit factor`, ratioOrDash(stats.profitFactor))}
        </View>
        {more ? (
          <View
            className="flex-row flex-wrap border-t border-hair px-[14px] pb-[8px] pt-[8px]"
            testID="deployment-more-metrics"
          >
            {stat(t`Payoff ratio`, ratioOrDash(stats.payoffRatio))}
            {stat(t`Annualized`, pctOrDash(stats.annualizedReturnPct))}
            {stat(t`Sharpe`, ratioOrDash(stats.sharpeRatio))}
            {stat(t`Sortino`, ratioOrDash(stats.sortinoRatio))}
            {stat(t`Calmar`, ratioOrDash(stats.calmarRatio))}
            {stat(t`Won · lost`, `${stats.winningTrades} · ${stats.losingTrades}`)}
          </View>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: more }}
          onPress={() => setMore(!more)}
          className="h-[36px] flex-row items-center justify-center gap-[4px] border-t border-hair"
          testID="deployment-more-metrics-toggle"
        >
          <Text className="text-label font-semibold text-muted-foreground">
            {more ? t`Fewer metrics` : t`More metrics`}
          </Text>
          <Icon name={more ? "chevron-up" : "chevron-down"} size={13} color={colors.text3} />
        </Pressable>
      </Card>

      <View>
        <SectionHeader
          title={t`PnL per trade`}
          trailing={
            <Text className="text-label text-text-3">
              <Plural value={stats.tradeCount} one="# closed trade" other="# closed trades" />
            </Text>
          }
        />
        <Card pad="md" testID="deployment-distribution">
          {distribution.length === 0 ? (
            <Text className="py-[12px] text-center text-body text-muted-foreground">{t`No closed trades yet.`}</Text>
          ) : (
            <>
              <PnlHistogram
                buckets={distribution}
                accessibilityLabel={i18n._(
                  msg({
                    message: `PnL per trade: ${ph({ counts: distribution.map((bucket) => bucket.count).join(", ") })} trades, from losses to gains`,
                  }),
                )}
              />
              <View className="mt-[4px] flex-row justify-between">
                <Text className="font-mono text-caption text-text-3">
                  {signedQuote(distribution[0]?.from ?? "0")}
                </Text>
                <Text className="font-mono text-caption text-text-3">{t`USDC per trade`}</Text>
                <Text className="font-mono text-caption text-text-3">
                  {signedQuote(distribution.at(-1)?.to ?? "0")}
                </Text>
              </View>
            </>
          )}
        </Card>
      </View>

      <View>
        <SectionHeader
          title={t`Daily PnL`}
          trailing={
            <Text className="text-label text-text-3">
              {daily.length >= 30 ? (
                t`Last 30 days`
              ) : (
                <Plural value={daily.length} one="# day so far" other="# days so far" />
              )}
            </Text>
          }
        />
        <Card pad="md" testID="deployment-daily">
          <View className="mb-[10px] flex-row gap-[8px]">
            <View className="min-w-0 flex-1">
              <Stat
                label={t`Best day`}
                value={daySummary.best === null ? "—" : signedQuote(daySummary.best)}
                size="sm"
                mono
                {...(daySummary.best === null ? {} : { tone: toneOf(daySummary.best) })}
              />
            </View>
            <View className="min-w-0 flex-1">
              <Stat
                label={t`Worst day`}
                value={daySummary.worst === null ? "—" : signedQuote(daySummary.worst)}
                size="sm"
                mono
                {...(daySummary.worst === null ? {} : { tone: toneOf(daySummary.worst) })}
              />
            </View>
            <View className="min-w-0 flex-1">
              <Stat
                label={t`Up days`}
                value={i18n._(
                  msg({
                    message: `${ph({ up: daySummary.upDays })} of ${ph({ total: daySummary.days })}`,
                  }),
                )}
                size="sm"
                mono
              />
            </View>
          </View>
          {daily.length === 0 ? null : (
            <>
              <DailyBars
                days={daily}
                accessibilityLabel={i18n._(
                  msg({
                    message: `Daily PnL: best day ${ph({ best: daySummary.best ?? "—" })}, worst day ${ph({ worst: daySummary.worst ?? "—" })} USDC`,
                  }),
                )}
              />
              <View className="mt-[4px] flex-row justify-between">
                <Text className="text-caption text-text-3">
                  {firstDay === undefined ? "" : formatDate(firstDay.day, i18n.locale)}
                </Text>
                <Text className="text-caption text-text-3">{t`USDC per day`}</Text>
                <Text className="text-caption text-text-3">
                  {deployment.stoppedAt === null
                    ? t`Now`
                    : formatDate(deployment.stoppedAt, i18n.locale)}
                </Text>
              </View>
            </>
          )}
        </Card>
      </View>
    </View>
  );
}
