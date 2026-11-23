// 回测报告的前 70% / 后 30%（SIG-213，spec §14.11，SIG-198 的 `sampleComparison`，用词同对话里的回测卡与 web）：两列并排五个数
//（Return / Max drawdown / Win rate / Payoff ratio / Trades），列头下写日期段；两条过拟合提示 warning 色、各带一行说明。数字都是
// strategy 侧算好的，壳只格式化。旧报告没有这块写一句「再跑一次才有」；任一段缺收盘点（null）整块不出。
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { formatDate } from "@sigla/shared-kernel";
import type { BacktestRecord, BacktestSampleMetrics } from "@sigla/strategy";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { Card, Icon, toneClass } from "../../../ui";
import { pctOrDash, ratioOrDash, signedPct, toneOf } from "../strategyFormat";
import { InfoButton, SectionHeader } from "../StrategyInfo";

interface Cell {
  readonly text: string;
  readonly className: string;
}

const plain = (text: string): Cell => ({ text, className: "text-foreground" });

export function BacktestSampleSplit({
  record,
  onInfo,
}: {
  readonly record: BacktestRecord;
  readonly onInfo: () => void;
}) {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  if (record.outcome.status !== "completed") return null;
  const { sampleComparison: split, summary } = record.outcome.result;
  if (split === null) return null;
  const header = (
    <SectionHeader
      title={t`Earlier 70% vs latest 30%`}
      info={<InfoButton label={t`About the split`} onPress={onInfo} />}
    />
  );
  if (split === undefined) {
    return (
      <View testID="strategy-backtest-split">
        {header}
        <Card pad="row">
          <Text className="text-body text-muted-foreground">{t`This report was made before the comparison existed. Run it again to see it.`}</Text>
        </Card>
      </View>
    );
  }

  const rows: ReadonlyArray<{
    readonly label: string;
    readonly cell: (m: BacktestSampleMetrics) => Cell;
  }> = [
    {
      label: t`Return`,
      cell: (m) =>
        m.totalReturnPct === null
          ? plain("—")
          : { text: signedPct(m.totalReturnPct), className: toneClass(toneOf(m.totalReturnPct)) },
    },
    { label: t`Max drawdown`, cell: (m) => plain(pctOrDash(m.maxDrawdownPct)) },
    { label: t`Win rate`, cell: (m) => plain(pctOrDash(m.winRatePct)) },
    { label: t`Payoff ratio`, cell: (m) => plain(ratioOrDash(m.payoffRatio)) },
    { label: t`Trades`, cell: (m) => plain(String(m.tradeCount)) },
  ];
  const warnings = [
    split.warnings.outOfSampleDegradation
      ? {
          title: t`Weaker in the latest 30%`,
          text: t`Its return per day fell to under half of the earlier part.`,
        }
      : null,
    split.warnings.tooManyParameters
      ? {
          title: t`Few trades for its parameters`,
          text: i18n._(
            msg({
              message: `${ph({ trades: summary.tradeCount })} trades for ${ph({ params: split.parameterCount })} parameters, so the rules may fit the past too closely.`,
            }),
          ),
        }
      : null,
  ].filter((warning) => warning !== null);
  const date = (at: number) => formatDate(at, i18n.locale);
  const columns = [
    {
      key: "earlier",
      title: t`Earlier 70%`,
      range: `${date(record.range.from)} – ${date(split.splitAt)}`,
      metrics: split.inSample,
    },
    {
      key: "latest",
      title: t`Latest 30%`,
      range: `${date(split.splitAt)} – ${date(record.range.to)}`,
      metrics: split.outOfSample,
    },
  ];

  return (
    <View testID="strategy-backtest-split">
      {header}
      <Card pad="none" className="px-[14px] py-[12px]">
        <View className="flex-row gap-[8px] pb-[8px]">
          <View className="flex-1" />
          {columns.map((column) => (
            <View key={column.key} className="w-[104px] items-end">
              <Text className="text-label font-semibold text-foreground">{column.title}</Text>
              <Text className="text-caption text-text-3">{column.range}</Text>
            </View>
          ))}
        </View>
        {rows.map((row) => (
          <View key={row.label} className="flex-row gap-[8px] border-t border-hair py-[7px]">
            <Text className="flex-1 text-body text-muted-foreground">{row.label}</Text>
            {columns.map((column) => {
              const cell = row.cell(column.metrics);
              return (
                <Text
                  key={column.key}
                  className={`w-[104px] text-right font-mono-semibold text-body ${cell.className}`}
                >
                  {cell.text}
                </Text>
              );
            })}
          </View>
        ))}
        {warnings.map((warning) => (
          <View
            key={warning.title}
            className="mt-[4px] flex-row items-start gap-[8px] border-t border-hair pt-[10px]"
          >
            <Icon name="warning-outline" size={16} color={colors.warning} />
            <View className="min-w-0 flex-1 gap-[2px]">
              <Text className="text-body font-semibold text-warning">{warning.title}</Text>
              <Text className="text-label text-muted-foreground">{warning.text}</Text>
            </View>
          </View>
        ))}
      </Card>
    </View>
  );
}
