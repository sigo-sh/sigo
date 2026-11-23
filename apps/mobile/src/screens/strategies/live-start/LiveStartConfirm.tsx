// 开实盘流程第 3 步「确认」（SIGLA-2053，钉稿 `mobile-live-start` step=confirm）：要开的东西逐项一遍（同开模拟口径：Version / Setup /
// Initial capital / Drawdown cap，加策略名与主账户）、最近一次回测摘要（同回测卡的四个数）、一句和回测的口径差、必勾的风险确认。
// 2026-11-18 策略 UI 评审第 4 批：这一步不放 ⓘ（口径差与风险都写成正文）。没开成在这里给一行原因（「Couldn’t start」），什么都没交易。
// 所用回测样本偏少（SIGLA-2271，后端判定）：回测摘要下提示只覆盖几天、几笔，并多一项必勾的确认；只提示，不拦。
import { Pressable, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { formatDate, formatPercent, withThousands } from "@sigla/shared-kernel";
import type { LiveStartReport } from "@sigla/strategy";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { Callout, Card, Icon, Stat } from "../../../ui";
import { pctOrDash, signedPct, toneOf } from "../strategyFormat";
import { LiveRiskAcks } from "./LiveRiskAcks";
import { accountLabel } from "./liveStartCopy";
import { SmallBacktestCallout } from "./SmallBacktestCallout";
import type { LiveStartForm } from "./useLiveStartForm";

export function LiveStartConfirm({
  report,
  form,
  onViewBacktest,
}: {
  readonly report: LiveStartReport;
  readonly form: LiveStartForm;
  readonly onViewBacktest: (backtestId: string) => void;
}) {
  const { t, i18n } = useLingui();
  const { subject, facts } = report;
  const { config } = subject;
  const summaryRows: readonly (readonly [string, string])[] = [
    [t`Strategy`, subject.scriptName],
    [t`Version`, `v${subject.versionNumber}`],
    [t`Setup`, `${config.coin} · ${config.interval} · ${config.leverage}×`],
    [t`Initial capital`, `${withThousands(form.capital)} USDC`],
    [t`Drawdown cap`, `${form.drawdown}%`],
    ...(facts.account === null ? [] : [[t`Account`, accountLabel(i18n, facts.account)] as const]),
  ];
  return (
    <View className="gap-[16px]">
      <Card pad="none" className="overflow-hidden" testID="live-start-facts">
        {summaryRows.map(([label, value], index) => (
          <View
            key={label}
            className={`flex-row items-baseline gap-[12px] px-[16px] py-[12px] ${index < summaryRows.length - 1 ? "border-b border-hair" : ""}`}
          >
            <Text className="shrink-0 text-body text-muted-foreground">{label}</Text>
            <Text className="flex-1 text-right font-mono-semibold text-body text-foreground">
              {value}
            </Text>
          </View>
        ))}
      </Card>

      <LastBacktest report={report} onView={onViewBacktest} />

      {facts.backtestSample?.small === true ? (
        <SmallBacktestCallout
          days={facts.backtestSample.days}
          tradeCount={facts.backtestSample.tradeCount}
          testID="live-start-small-sample"
        />
      ) : null}

      <Text className="px-gutter text-label text-text-3" testID="live-start-live-difference">
        {t`Live fills can differ from the backtest: exits trigger on the mark price, and market orders can fill only partly.`}
      </Text>

      <LiveRiskAcks acks={form} />

      {form.failure === null ? null : (
        <Callout tone="short" size="md" alert title={t`Couldn’t start`} testID="live-start-failure">
          {form.failure}
        </Callout>
      )}
    </View>
  );
}

/** 最近一次同币同周期的成功回测：区间 + 同回测卡的四个数（Return / Max drawdown / Win rate / Trades），点 View 看报告。 */
function LastBacktest({
  report,
  onView,
}: {
  readonly report: LiveStartReport;
  readonly onView: (backtestId: string) => void;
}) {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  const backtest = report.facts.backtest;
  if (backtest?.outcome.status !== "completed") return null;
  const { summary } = backtest.outcome.result;
  return (
    <Card pad="md" className="gap-[12px]" testID="live-start-backtest">
      <View className="flex-row items-baseline gap-[8px]">
        <View className="flex-1 gap-[2px]">
          <Text className="text-body font-semibold text-foreground">{t`Last backtest`}</Text>
          <Text className="text-label text-muted-foreground">
            {`${backtest.config.coin} · ${backtest.config.interval} · ${formatDate(backtest.range.from, i18n.locale)} – ${formatDate(backtest.range.to, i18n.locale)}`}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t`View the last backtest`}
          onPress={() => onView(backtest.id)}
          className="flex-row items-center gap-[2px]"
        >
          <Text className="text-body font-semibold text-info">{t`View`}</Text>
          <Icon name="chevron-forward" size={13} color={colors.info} />
        </Pressable>
      </View>
      <View className="flex-row gap-[10px]">
        <View className="min-w-0 flex-1">
          <Stat
            label={t`Return`}
            value={signedPct(summary.totalReturnPct)}
            tone={toneOf(summary.totalReturnPct)}
            size="md"
            mono
          />
        </View>
        <View className="min-w-0 flex-1">
          <Stat
            label={t`Max drawdown`}
            value={`${formatPercent(summary.maxDrawdownPct, 2)}%`}
            size="md"
            mono
          />
        </View>
        <View className="min-w-0 flex-1">
          <Stat label={t`Win rate`} value={pctOrDash(summary.winRatePct)} size="md" mono />
        </View>
        <View className="min-w-0 flex-1">
          <Stat
            label={t({ message: "Trades", context: "trade-count" })}
            value={String(summary.tradeCount)}
            size="md"
            mono
            align="end"
          />
        </View>
      </View>
    </Card>
  );
}
