// 回测报告（SIGLA-1883，钉稿 `mobile-strategy-backtest`；2026-11-18 策略 UI 评审第 2 批）——overlay `/strategy-backtest?id=&name=`，
// 策略页「Latest backtest」卡 / Run backtest 之后进入。指标与字段照 `contexts/strategy` 的 `BacktestSummary` 与 `ClosedTrade` 显示，不在壳里
// 重算。主视图 4 个核心数：Return（带 Net PnL）+ 权益曲线 → Performance（Max drawdown / Win rate 带笔数 / Profit factor），买入持有、
// 年化、各比率、多空分开、数据修订号与引擎版本收进默认收起的 More metrics → Fees & funding → Trades（最近 30 笔，第二行开平价 + 平仓原因）。
// 失败的回测：一句人话（出错的行 + 消息），错误码、行列与出错的 K 线收进默认收起的 Details。ⓘ 只留 Performance 一个（回测口径）。
import { useState, type ReactNode } from "react";
import { ScrollView, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { Plural, useLingui } from "@lingui/react/macro";
import { useLocalSearchParams } from "expo-router";

import {
  formatDate,
  formatDateTime,
  formatOfficialQuote,
  type MarketDataDemand,
} from "@sigla/shared-kernel";
import {
  useBacktest,
  useBacktestDetails,
  type BacktestSummary,
  type ClosedTrade,
  type StrategyOwnerSession,
  type TradeStats,
} from "@sigla/strategy";
import { backtestNetChangeOf } from "@sigla/strategy/shell";

import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import {
  Callout,
  Card,
  Header,
  LoadingPanel,
  Row,
  Screen,
  Stat,
  StatePanel,
  Tag,
  toneClass,
  useSheetWith,
} from "../../../ui";
import { useBotOwnerSession } from "../../bot/useBotOwnerSession";
import { pctOrDash, ratioOrDash, signedPct, signedQuote, toneOf } from "../strategyFormat";
import {
  InfoButton,
  SectionHeader,
  StrategyInfoSheet,
  type StrategyInfoTopic,
} from "../StrategyInfo";
import { BacktestEquityChart } from "./BacktestEquityChart";
import { ExpandToggle, FailureCard } from "./BacktestReportParts";
import { BacktestSampleSplit } from "./BacktestSampleSplit";
import type { EquityComparePoint } from "./equityCompareGeometry";
import { MarketCoverageNote } from "./MarketCoverageNote";

/** 交易列表最多列几笔（新的在前）。 */
const TRADES_SHOWN = 30;

export function StrategyBacktestScreen() {
  const { t } = useLingui();
  const { id, name } = useLocalSearchParams<{ id?: string; name?: string }>();
  const session = useBotOwnerSession();
  const demand = useScreenDemand();
  return (
    <Screen surface="grouped" underHeader testID="strategy-backtest-screen">
      <Header title={t`Backtest`} border={false} />
      {session === undefined ? (
        <LoadingPanel />
      ) : session === null ? (
        <StatePanel
          testID="strategy-backtest-guest"
          fill
          tone="neutral"
          message={t`Log in to see this backtest.`}
        />
      ) : (
        <ReportBody
          session={session}
          backtestId={id ?? ""}
          scriptName={name ?? ""}
          demand={demand}
        />
      )}
    </Screen>
  );
}

function SideColumn({ label, stats }: { readonly label: string; readonly stats: TradeStats }) {
  const { t } = useLingui();
  const line = (key: string, value: string, tone?: "long" | "short" | "neutral") => (
    <View className="flex-row justify-between gap-[6px]">
      <Text className="text-body text-muted-foreground">{key}</Text>
      <Text className={`font-mono-semibold text-body ${toneClass(tone)}`}>{value}</Text>
    </View>
  );
  return (
    <View className="min-w-0 flex-1 gap-[4px]">
      <Text className="text-body font-semibold text-foreground">{label}</Text>
      {line(t({ message: "Trades", context: "trade-count" }), String(stats.tradeCount))}
      {line(t`Win rate`, pctOrDash(stats.winRatePct))}
      {line(t`Payoff ratio`, ratioOrDash(stats.payoffRatio))}
      {line(t`Profit factor`, ratioOrDash(stats.profitFactor))}
      {line(t`Net PnL`, signedQuote(stats.netPnl), toneOf(stats.netPnl))}
    </View>
  );
}

function TradeRow({ trade, divider }: { readonly trade: ClosedTrade; readonly divider: boolean }) {
  const { t, i18n } = useLingui();
  return (
    <View className={`gap-[4px] px-[14px] py-[10px] ${divider ? "border-b border-hair" : ""}`}>
      <View className="flex-row items-center gap-[6px]">
        <Tag tone={trade.direction === "long" ? "up" : "down"}>
          {trade.direction === "long" ? t`Long` : t`Short`}
        </Tag>
        <Text numberOfLines={1} className="flex-1 text-label text-muted-foreground">
          {`${formatDateTime(trade.entryTime, i18n.locale)} → ${formatDateTime(trade.exitTime, i18n.locale)}`}
        </Text>
        <Text className={`font-mono-semibold text-body ${toneClass(toneOf(trade.netPnl))}`}>
          {signedQuote(trade.netPnl)}
        </Text>
      </View>
      {/* 第二行：开平价 + 平仓原因（原因长了截断，不另起一行） */}
      <View className="flex-row items-center justify-between gap-[8px]">
        <Text className="font-mono text-label text-foreground">
          {`${formatOfficialQuote(trade.entryPrice)} → ${formatOfficialQuote(trade.exitPrice)}`}
        </Text>
        {trade.exitReason === null ? null : (
          <Text numberOfLines={1} className="shrink text-label text-text-3">
            {trade.exitReason}
          </Text>
        )}
      </View>
    </View>
  );
}

function ReportBody({
  session,
  backtestId,
  scriptName,
  demand,
}: {
  readonly session: StrategyOwnerSession;
  readonly backtestId: string;
  readonly scriptName: string;
  readonly demand: MarketDataDemand;
}) {
  const { t, i18n } = useLingui();
  const record = useBacktest(session, backtestId, demand);
  const completed = record.data?.outcome.status === "completed";
  const details = useBacktestDetails(session, completed ? backtestId : "", demand);
  const info = useSheetWith<StrategyInfoTopic>();
  const openInfo = (topic: StrategyInfoTopic) => () => void info.present(topic);

  if (record.data === undefined) {
    return record.isError ? (
      <StatePanel
        testID="strategy-backtest-error"
        fill
        tone="short"
        message={t`Couldn’t load this backtest. Check your connection and try again.`}
        onRetry={() => void record.refetch()}
      />
    ) : (
      <LoadingPanel />
    );
  }
  const backtest = record.data;
  const { config, outcome } = backtest;
  // 市场一行（币 · 周期 · 杠杆），副行两段：初始资金 · 实际用到的数据段
  const title = `${config.coin} · ${config.interval} · ${config.leverage}×`;
  const period = `${formatDate(backtest.range.from, i18n.locale)} – ${formatDate(backtest.range.to, i18n.locale)}`;

  return (
    <>
      <ScrollView
        testID="strategy-backtest-scroll"
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        contentContainerClassName="px-gutter pb-10 pt-[4px]"
      >
        <View className="gap-[2px]">
          {scriptName === "" ? null : (
            <Text className="text-label text-muted-foreground">{scriptName}</Text>
          )}
          <Text className="text-title-lg font-bold text-foreground">{title}</Text>
          <Text className="text-label text-text-3">
            {`${formatOfficialQuote(config.initialCapital)} USDC · ${period}`}
          </Text>
        </View>

        {backtest.truncated && backtest.outcome.status === "completed" ? (
          <Callout tone="warning" title={t`Shorter than requested`} className="mt-[16px]">
            {i18n._(
              msg({
                message: `${ph({ market: `${config.coin} · ${config.interval}` })} data starts ${ph({ date: formatDate(backtest.range.from, i18n.locale) })}.`,
              }),
            )}
          </Callout>
        ) : null}

        <MarketCoverageNote record={backtest} />

        {outcome.status === "failed" ? (
          <FailureCard error={outcome.error} />
        ) : (
          <ReportSections
            summary={outcome.result.summary}
            curve={details.data?.equityCurve ?? null}
            coin={config.coin}
            trades={details.data?.trades ?? null}
            split={
              <BacktestSampleSplit
                record={backtest}
                onInfo={openInfo({
                  title: t`Earlier 70% vs latest 30%`,
                  description: t`The range is split by time. If the rules only did well in the earlier part, they may fit the past rather than the market.`,
                })}
              />
            }
            onInfo={openInfo({
              title: t`Performance`,
              description: i18n._(
                msg({
                  message: `Simulated on closed ${ph({ interval: config.interval })} candles: market orders fill at the next candle’s open plus slippage; if a stop and a take-profit are both hit in one candle, the stop fills first. Return and Net PnL are after Hyperliquid fees, Sigla’s builder fee and funding. Sharpe and Sortino use daily UTC returns, annualized over 365 days with no risk-free rate; Calmar divides annualized return by the max drawdown. Live trading can differ: exit orders trigger on the mark price and fills can land further from the price.`,
                }),
              ),
            })}
          />
        )}
      </ScrollView>
      <StrategyInfoSheet sheet={info} />
    </>
  );
}

function ReportSections({
  summary,
  curve,
  coin,
  trades,
  split,
  onInfo,
}: {
  readonly summary: BacktestSummary;
  /** 权益曲线（策略权益 + 同期买入持有）；详情还没到为 null。 */
  readonly curve: readonly EquityComparePoint[] | null;
  readonly coin: string;
  readonly trades: readonly ClosedTrade[] | null;
  /** 前 70% / 后 30% 对比（SIG-213），放在 Performance 之后。 */
  readonly split: ReactNode;
  readonly onInfo: () => void;
}) {
  const { t, i18n } = useLingui();
  const [more, setMore] = useState(false);
  const tone = toneOf(summary.totalReturnPct);
  // Return 下的 Net PnL = 期末权益 − 初始资金（同 web），不用 summary.netPnl：那个只算已平仓的交易，期末未平仓时两数对不上
  const netChange = backtestNetChangeOf(summary);
  // 摘要在场时净收益恒有值；类型上的 null 只对应「回测没跑完」（同 web）。
  if (netChange === null) return null;
  const stat = (label: string, value: string, statTone?: "long" | "short" | "neutral") => (
    <View className="w-1/3 py-[6px] pr-[8px]">
      <Stat
        label={label}
        value={value}
        size="md"
        mono
        {...(statTone === undefined ? {} : { tone: statTone })}
      />
    </View>
  );
  const recent = trades === null ? null : [...trades].reverse().slice(0, TRADES_SHOWN);
  return (
    <>
      <Card pad="md" className="mt-[16px]" testID="strategy-backtest-hero">
        <View className="gap-[10px]">
          <View>
            <Text className="text-label text-muted-foreground">{t`Return`}</Text>
            <Text className={`font-mono-bold text-display-sm ${toneClass(tone)}`}>
              {signedPct(summary.totalReturnPct)}
            </Text>
            <Text className="text-label text-muted-foreground">
              {t`Net PnL`}{" "}
              <Text className={`font-mono ${toneClass(toneOf(netChange))}`}>
                {signedQuote(netChange)}
              </Text>{" "}
              {"USDC"}
            </Text>
          </View>
          {curve === null || curve.length < 2 ? null : (
            <BacktestEquityChart points={curve} coin={coin} />
          )}
        </View>
      </Card>

      <View>
        <SectionHeader
          title={t`Performance`}
          info={<InfoButton label={t`About these numbers`} onPress={onInfo} />}
        />
        <Card pad="none" className="overflow-hidden" testID="strategy-backtest-performance">
          <View className="flex-row flex-wrap px-[14px] py-[8px]">
            {stat(t`Max drawdown`, pctOrDash(summary.maxDrawdownPct))}
            <View className="w-1/3 py-[6px] pr-[8px]">
              <Stat
                label={
                  <Plural
                    value={summary.tradeCount}
                    one="Win rate · # trade"
                    other="Win rate · # trades"
                  />
                }
                value={pctOrDash(summary.winRatePct)}
                size="md"
                mono
              />
            </View>
            {stat(t`Profit factor`, ratioOrDash(summary.profitFactor))}
          </View>
          {more ? (
            <View
              className="gap-[12px] border-t border-hair px-[14px] pb-[12px] pt-[8px]"
              testID="strategy-backtest-more-metrics"
            >
              <View className="flex-row flex-wrap">
                {/* 2026-11-23 策略稿裁决 #3：两壳部署页、回测页统一 6 项同顺序；买入持有只在权益图上，强平数进 Fees & funding */}
                {stat(t`Payoff ratio`, ratioOrDash(summary.payoffRatio))}
                {stat(t`Annualized`, pctOrDash(summary.annualizedReturnPct))}
                {stat(t`Sharpe`, ratioOrDash(summary.sharpeRatio))}
                {stat(t`Sortino`, ratioOrDash(summary.sortinoRatio))}
                {stat(t`Calmar`, ratioOrDash(summary.calmarRatio))}
                {stat(t`Won · lost`, `${summary.winningTrades} · ${summary.losingTrades}`)}
              </View>
              <View className="gap-[6px]">
                <Text className="text-label font-semibold text-muted-foreground">{t`Long vs short`}</Text>
                <View className="flex-row gap-[16px]">
                  <SideColumn label={t`Long`} stats={summary.long} />
                  <SideColumn label={t`Short`} stats={summary.short} />
                </View>
              </View>
            </View>
          ) : null}
          <ExpandToggle
            open={more}
            openLabel={t`Fewer metrics`}
            closedLabel={t`More metrics`}
            onPress={() => setMore(!more)}
            testID="strategy-backtest-more-metrics-toggle"
          />
        </Card>
      </View>

      {split}

      <View>
        <SectionHeader title={t`Fees & funding`} />
        <Card pad="none" className="overflow-hidden">
          <Row
            label={t`Hyperliquid fees`}
            value={formatOfficialQuote(summary.fees.hl)}
            mono
            inset
          />
          <Row
            label={t`Builder fee`}
            value={formatOfficialQuote(summary.fees.builder)}
            mono
            inset
            divider
          />
          <Row
            label={t`Total fees`}
            value={formatOfficialQuote(summary.fees.total)}
            mono
            inset
            divider
          />
          <Row
            label={t`Funding`}
            value={signedQuote(summary.funding)}
            tone={toneOf(summary.funding)}
            mono
            inset
            divider
          />
          <Row label={t`Liquidations`} value={String(summary.liquidations)} mono inset divider />
        </Card>
        <Text className="mt-[7px] px-gutter text-label text-text-3">{t`Hyperliquid fees use the fee tier you picked. Funding is charged each hour a position is open.`}</Text>
      </View>

      <View>
        <SectionHeader
          title={t({ message: "Trades", context: "trade-list" })}
          trailing={
            trades === null ? null : (
              <Text className="text-label text-text-3">
                {trades.length > TRADES_SHOWN
                  ? i18n._(
                      msg({
                        message: `Latest ${ph({ shown: TRADES_SHOWN })} of ${ph({ count: trades.length })}`,
                      }),
                    )
                  : i18n._(msg({ message: `${ph({ count: trades.length })} closed` }))}
              </Text>
            )
          }
        />
        <Card pad="none" className="overflow-hidden">
          {recent === null ? (
            <LoadingPanel />
          ) : recent.length === 0 ? (
            <Text className="px-[14px] py-[16px] text-center text-body text-muted-foreground">{t`No closed trades.`}</Text>
          ) : (
            recent.map((trade, index) => (
              <TradeRow
                key={`${trade.entryId}-${trade.exitTime}`}
                trade={trade}
                divider={index < recent.length - 1}
              />
            ))
          )}
        </Card>
        <Text className="mt-[7px] px-gutter text-label text-text-3">{t`PnL is after fees and funding · newest first`}</Text>
      </View>
    </>
  );
}
