// 策略页的下半部分（SIGLA-1883，稿 `mobile-strategy`）：How it trades（一两行白话规则 + 参数现值，全文进 ⓘ）、
// 最新回测卡（市场 · 周期 · 杠杆 · 跨度、版本与时间、权益曲线、四个指标；对话里的策略摘要弹层也用，SIGLA-2189）、版本列表
// （最近 3 个，可展开全部；写明谁存的、各版本在跑几个部署；Current 用中性 Tag，accent 留给 Live）、代码（代码 sheet 里用：只读，行号 + 横向滚动、不显示滚动条；
// 保存校验不过时标出问题行）。
import { useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { Plural, useLingui } from "@lingui/react/macro";

import type { BotView } from "@sigla/bot";
import { formatDateTime, formatPercent } from "@sigla/shared-kernel";
import type {
  BacktestRecord,
  DeploymentRun,
  ParamDeclaration,
  RunConfig,
  ScriptIssue,
  StrategyVersionSummary,
  TimeRange,
} from "@sigla/strategy";
import {
  backtestFailureLabel,
  backtestSpanOf,
  runTally,
  savedByText,
  scriptLines,
} from "@sigla/strategy/shell";

import { useThemeColors } from "../../platform/theme/useThemeColors";
import { AreaCurve, Card, Icon, Row, Stat, Tag, toneClass } from "../../ui";
import { signedPct, toneOf } from "./strategyFormat";
import { InfoButton, SectionHeader, type StrategyInfoTopic } from "./StrategyInfo";

/** 版本列表默认列几个（新的在前）。 */
const VERSIONS_SHOWN = 3;

/** 权益串 → 喂图的数值（渲染几何，非金融算术；同 `BotStrategyCards` 的 `toSeries`）。 */
function toSeries(equity: readonly string[]): number[] {
  return equity.map(Number);
}

/**
 * How it trades：普通用户不读代码，这里给一两行白话规则（策略描述，全文进 ⓘ）和参数现值——最近一次在这个版本上回测用的值，
 * 没回测过取版本声明的默认值。改参数在跑回测时改（不产生新版本），这句也在 ⓘ 里。
 */
export function HowItTrades({
  name,
  description,
  params,
  used,
  openInfo,
}: {
  readonly name: string;
  readonly description: string;
  readonly params: readonly ParamDeclaration[];
  /** 最近一次回测用的参数值；没有为 null。 */
  readonly used: RunConfig["params"] | null;
  readonly openInfo: (topic: StrategyInfoTopic) => () => void;
}) {
  const { t, i18n } = useLingui();
  if (description === "" && params.length === 0) return null;
  const valueOf = (param: ParamDeclaration) => {
    const value = used?.[param.title] ?? param.defval;
    if (typeof value === "boolean")
      return value ? t`On` : t({ message: "Off", context: "toggle-value" });
    return String(value);
  };
  return (
    <View>
      <SectionHeader
        title={t`How it trades`}
        info={
          <InfoButton
            label={i18n._(msg({ message: `About how ${ph({ name })} trades` }))}
            onPress={openInfo({
              title: i18n._(msg({ message: `How ${ph({ name })} trades` })),
              description: [description, t`Change these values when you run a backtest.`]
                .filter((part) => part !== "")
                .join(" "),
            })}
          />
        }
      />
      <Card pad="none" className="overflow-hidden" testID="strategy-how-it-trades">
        {description === "" ? null : (
          <Text
            numberOfLines={2}
            className={`px-[14px] py-[12px] text-body text-foreground ${params.length > 0 ? "border-b border-hair" : ""}`}
          >
            {description}
          </Text>
        )}
        {params.map((param, index) => (
          <Row
            key={param.title}
            label={param.title}
            value={valueOf(param)}
            size="sm"
            mono
            inset
            divider={index > 0}
          />
        ))}
      </Card>
    </View>
  );
}

/** 回测跨度「last 6 months」：年 / 月 / 天，整句按复数规则出（对话里的回测卡同用）。 */
export function LastSpan({ range }: { readonly range: TimeRange }) {
  const { unit, count } = backtestSpanOf(range);
  if (unit === "year") return <Plural value={count} one="last # year" other="last # years" />;
  if (unit === "month") return <Plural value={count} one="last # month" other="last # months" />;
  return <Plural value={count} one="last # day" other="last # days" />;
}

export function LatestBacktestCard({
  record,
  versionNumber,
  curve,
  onPress,
}: {
  readonly record: BacktestRecord;
  /** 这次回测用的版本号；找不到为 null（不写版本）。 */
  readonly versionNumber: number | null;
  readonly onPress: () => void;
  /** 权益曲线（报告大块到了才有）。 */
  readonly curve: readonly string[] | null;
}) {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  const { config, outcome } = record;
  const when = formatDateTime(record.createdAt, i18n.locale);
  return (
    <Card pad="md" testID="strategy-latest-backtest">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t`Open latest backtest report`}
        onPress={onPress}
        className="gap-[12px]"
      >
        <View className="flex-row items-center gap-[8px]">
          <View className="min-w-0 flex-1 gap-[2px]">
            <Text className="text-body font-semibold text-foreground">
              {`${config.coin} · ${config.interval} · ${config.leverage}× · `}
              <LastSpan range={record.requestedRange} />
            </Text>
            <Text className="text-label text-text-3">
              {versionNumber === null
                ? i18n._(msg({ message: `run ${ph({ when })}` }))
                : i18n._(
                    msg({ message: `v${ph({ version: versionNumber })} · run ${ph({ when })}` }),
                  )}
            </Text>
          </View>
          <Icon name="chevron-forward" size={14} color={colors.text3} />
        </View>
        {outcome.status === "failed" ? (
          <View className="gap-[2px]">
            <Text
              className={`text-body font-semibold ${toneClass("short")}`}
            >{t`Backtest failed`}</Text>
            {/* 写人话；错误码与行列留在完整报告的 Details 里（2026-11-18 策略 UI 评审，同对话回测卡） */}
            <Text className="text-label text-muted-foreground">
              {i18n._(backtestFailureLabel(outcome.error.code))}
            </Text>
          </View>
        ) : (
          <>
            {curve === null || curve.length < 2 ? null : (
              <AreaCurve
                values={toSeries(curve)}
                color={
                  toneOf(outcome.result.summary.totalReturnPct) === "short"
                    ? colors.short
                    : colors.long
                }
                height={56}
              />
            )}
            <View className="flex-row gap-[8px]">
              <View className="min-w-0 flex-1">
                <Stat
                  label={t`Return`}
                  value={signedPct(outcome.result.summary.totalReturnPct)}
                  size="md"
                  mono
                  tone={toneOf(outcome.result.summary.totalReturnPct)}
                />
              </View>
              <View className="min-w-0 flex-1">
                <Stat
                  label={t`Max drawdown`}
                  value={`${formatPercent(outcome.result.summary.maxDrawdownPct, 2)}%`}
                  size="md"
                  mono
                />
              </View>
              <View className="min-w-0 flex-1">
                <Stat
                  label={t`Win rate`}
                  value={
                    outcome.result.summary.winRatePct === null
                      ? "—"
                      : `${formatPercent(outcome.result.summary.winRatePct, 2)}%`
                  }
                  size="md"
                  mono
                />
              </View>
              <View className="min-w-0 flex-1">
                <Stat
                  label={t({ message: "Trades", context: "trade-count" })}
                  value={String(outcome.result.summary.tradeCount)}
                  size="md"
                  mono
                />
              </View>
            </View>
          </>
        )}
      </Pressable>
    </Card>
  );
}

export function VersionList({
  versions,
  runs,
  bots,
}: {
  /** 先旧后新。 */
  readonly versions: readonly StrategyVersionSummary[];
  readonly runs: readonly DeploymentRun[];
  readonly bots: ReadonlyMap<string, BotView>;
}) {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  const [expanded, setExpanded] = useState(false);
  const newestFirst = [...versions].reverse();
  const shown = expanded ? newestFirst : newestFirst.slice(0, VERSIONS_SHOWN);
  const runningOf = (versionId: string) => runTally(runs, { versionId }).active;
  return (
    <Card pad="none" className="overflow-hidden" testID="strategy-versions">
      {shown.map((version, index) => {
        const running = runningOf(version.id);
        return (
          <View
            key={version.id}
            className={`flex-row items-center gap-[12px] px-[14px] py-[11px] ${index < shown.length - 1 || newestFirst.length > VERSIONS_SHOWN ? "border-b border-hair" : ""}`}
          >
            <View className="min-w-0 flex-1 gap-[2px]">
              <View className="flex-row items-center gap-[6px]">
                <Text className="font-mono-semibold text-body text-foreground">
                  {i18n._(msg({ message: `v${ph({ number: version.number })}` }))}
                </Text>
                {index === 0 ? (
                  <Tag>{t({ message: "Current", context: "version-badge" })}</Tag>
                ) : null}
              </View>
              <Text numberOfLines={1} className="text-label text-muted-foreground">
                {`${savedByText(i18n, version.provenance, (id) => bots.get(id)?.name ?? null)} · ${formatDateTime(version.createdAt, i18n.locale)}`}
              </Text>
            </View>
            {running > 0 ? (
              <Text className="text-label text-text-3">
                {i18n._(msg({ message: `${ph({ count: running })} running` }))}
              </Text>
            ) : null}
          </View>
        );
      })}
      {newestFirst.length > VERSIONS_SHOWN ? (
        <Pressable
          testID="strategy-versions-toggle"
          accessibilityRole="button"
          onPress={() => setExpanded(!expanded)}
          className="flex-row items-center gap-[8px] px-[14px] py-[12px]"
        >
          <Text className="flex-1 text-body text-foreground">
            {expanded
              ? t`Show fewer`
              : i18n._(msg({ message: `All ${ph({ count: newestFirst.length })} versions` }))}
          </Text>
          <Icon name={expanded ? "chevron-up" : "chevron-forward"} size={14} color={colors.text3} />
        </Pressable>
      ) : null}
    </Card>
  );
}

/** 只读代码区：行号 + 横向滚动；给了 `issues`（保存校验不过）就把出问题的行标红，行下列出问题。 */
export function CodeView({
  source,
  issues,
  testID = "strategy-code",
}: {
  readonly source: string;
  readonly issues?: readonly ScriptIssue[];
  readonly testID?: string;
}) {
  const colors = useThemeColors();
  const lines = scriptLines(source, issues);
  return (
    <Card pad="none" className="overflow-hidden" testID={testID}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerClassName="py-[10px] pr-[14px]"
      >
        <View>
          {lines.map((line) => {
            const flagged = line.issues.length > 0;
            return (
              // 行号即身份：源码只读，行不会重排
              <View key={line.number}>
                <View className={`flex-row items-baseline ${flagged ? "bg-short-wash" : ""}`}>
                  <Text
                    className={`w-[36px] pr-[10px] text-right font-mono text-caption ${flagged ? "text-short" : "text-text-3"}`}
                  >
                    {line.number}
                  </Text>
                  <Text className="font-mono text-label text-foreground">
                    {line.text === "" ? " " : line.text}
                  </Text>
                </View>
                {line.issues.map((issue) => (
                  <View
                    key={`${issue.column}:${issue.message}`}
                    testID="strategy-code-issue"
                    className="mb-[6px] ml-[36px] mt-[2px] w-[300px] flex-row items-start gap-[6px] rounded-sm bg-short-wash px-[10px] py-[6px]"
                  >
                    <Icon name="alert-circle" size={14} color={colors.short} />
                    <Text className={`flex-1 text-label ${toneClass("short")}`}>
                      <Text className="font-mono-semibold">{`${issue.line}:${issue.column}`}</Text>
                      {` ${issue.message}`}
                    </Text>
                  </View>
                ))}
              </View>
            );
          })}
        </View>
      </ScrollView>
    </Card>
  );
}
