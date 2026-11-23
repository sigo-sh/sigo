// `strategy.backtest` 卡（SIGLA-1876，`run_backtest`）：在什么市场与区间上跑（标题 `ETH · 4h · 2× · last 6 months`）、哪个策略的哪个
// 版本（副行），4 个数 Return / Max drawdown / Win rate / Trades（同策略摘要的最新回测）+ 权益迷你线；失败时写人话（错误码留在完整
// 报告里，2026-11-18 策略 UI 评审第 4 批）。数字照抄 tool 结果的十进制串，只做展示格式化，不在壳里重算。排在 bot 气泡外全宽。
// 对话屏挂了策略卡 sheet 宿主时（SIGLA-2189，稿 `mobile-bot-chat` thread = strategy）：点卡片主体打开策略摘要弹层，卡下 Full report（次）/
// Paper trade（主）两个按钮（失败的回测只给 Full report）；没有宿主（模板示例）照旧不可点。
// 4 个数下面一行前 70% / 后 30% 的收益与过拟合提示（SIG-198，`BacktestSampleSplit`）。
import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { StrategyBacktestCard, StrategyBacktestCardError } from "@sigla/agent-tooling";
import { backtestFailureLabel } from "@sigla/strategy/shell";

import { useThemeColors } from "../../../../platform/theme/useThemeColors";
import { Button, Icon, Sparkline, Stat, toneClass } from "../../../../ui";
import { LastSpan } from "../../../strategies/DetailSections";
import { pctOrDash, signedPct, toneOf } from "../../../strategies/strategyFormat";
import { threadCardKey } from "../threadCards";
import { useStrategyCardSheets } from "../useStrategyCardSheets";

/** 权益串 → 喂图的数值（渲染几何，非金融算术；同 `BotHlTrendCards` 的 `toSeries`）。 */
function toSeries(equity: readonly string[]): number[] {
  return equity.map(Number);
}

/** 回测出错：一句人话（错误码与源码行列在完整报告的 Details 里）。 */
function BacktestFailure({ code }: StrategyBacktestCardError) {
  const { t, i18n } = useLingui();
  return (
    <Text className="text-label text-muted-foreground">
      <Text className={`font-semibold ${toneClass("short")}`}>{t`Backtest failed`}</Text>
      {` · ${i18n._(backtestFailureLabel(code))}`}
    </Text>
  );
}

/** 4 个数一排（同策略摘要「Latest backtest」卡）。 */
function BacktestMetrics({ card }: { card: StrategyBacktestCard }) {
  const { t } = useLingui();
  const { totalReturnPct, maxDrawdownPct, winRatePct, tradeCount } = card;
  if (totalReturnPct === null || maxDrawdownPct === null) return null;
  return (
    <View className="flex-row gap-[8px]">
      <View className="min-w-0 flex-1">
        <Stat
          label={t`Return`}
          value={signedPct(totalReturnPct)}
          size="md"
          mono
          tone={toneOf(totalReturnPct)}
        />
      </View>
      <View className="min-w-0 flex-1">
        <Stat label={t`Max drawdown`} value={pctOrDash(maxDrawdownPct)} size="md" mono />
      </View>
      <View className="min-w-0 flex-1">
        <Stat label={t`Win rate`} value={pctOrDash(winRatePct)} size="md" mono />
      </View>
      <View className="min-w-0 flex-1">
        <Stat
          label={t({ message: "Trades", context: "trade-count" })}
          value={String(tradeCount ?? 0)}
          size="md"
          mono
        />
      </View>
    </View>
  );
}

/** 两段对比里的一段收益（照抄十进制串，带符号着色；缺席为「—」）。 */
function SampleReturn({ label, value }: { label: string; value: string | null }) {
  return (
    <Text className="text-label text-text-3">
      {`${label} `}
      <Text className={`font-semibold ${toneClass(value === null ? "neutral" : toneOf(value))}`}>
        {value === null ? "—" : signedPct(value)}
      </Text>
    </Text>
  );
}

/**
 * 4 个数下面一行（SIG-198）：按时间切的前 70% 与后 30% 各自的收益，过拟合提示用 warning 色小字。两段与提示都照抄 tool 结果的
 * `sampleComparison`，壳里不重算；旧卡缺省、收盘点不够为 null 时整块不出。
 */
function BacktestSampleSplit({ card }: { card: StrategyBacktestCard }) {
  const { t } = useLingui();
  const split = card.sampleComparison;
  if (split === null || split === undefined) return null;
  const warnings = [
    split.warnings.outOfSampleDegradation ? t`Weaker in the latest 30%` : null,
    split.warnings.tooManyParameters ? t`Few trades for its parameters` : null,
  ].filter((warning) => warning !== null);
  return (
    <View className="gap-[2px]">
      <View className="flex-row flex-wrap gap-x-[12px]">
        <SampleReturn label={t`Earlier 70%`} value={split.inSample.totalReturnPct} />
        <SampleReturn label={t`Latest 30%`} value={split.outOfSample.totalReturnPct} />
      </View>
      {warnings.length === 0 ? null : (
        <Text className={`text-label ${toneClass("warning")}`}>{warnings.join(" · ")}</Text>
      )}
    </View>
  );
}

export function BotStrategyBacktestCard({
  card,
  onOpen,
  actions,
}: {
  card: StrategyBacktestCard;
  /** 点卡片主体（打开策略摘要弹层）；不给则不可点。 */
  onOpen?: () => void;
  /** 卡片下方的常用操作（Full report / Paper trade）。 */
  actions?: ReactNode;
}) {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  const liquidations = card.liquidations ?? 0;
  // 区间被截短 / 有爆仓时补一行小字（标题与副行各只放两段）
  const notes = [
    card.truncated ? t`Shorter than requested` : null,
    liquidations > 0 ? i18n._(msg({ message: `Liquidated ${ph({ liquidations })}×` })) : null,
  ]
    .filter((part) => part !== null)
    .join(" · ");
  const lineColor =
    card.totalReturnPct === null
      ? colors.text3
      : toneOf(card.totalReturnPct) === "short"
        ? colors.short
        : colors.long;
  const body = (
    <>
      <Icon name="stats-chart-outline" size={18} color={colors.text3} />
      <View className="min-w-0 flex-1 gap-[10px]">
        <View className="flex-row items-start gap-[10px]">
          <View className="min-w-0 flex-1">
            <Text className="text-body font-bold text-foreground" numberOfLines={1}>
              {`${card.coin} · ${card.interval} · ${String(card.leverage)}× · `}
              <LastSpan range={{ from: Date.parse(card.from), to: Date.parse(card.to) }} />
            </Text>
            <Text className="text-label text-text-3" numberOfLines={1}>
              {`${card.strategyName} · v${String(card.versionNumber)}`}
            </Text>
            {notes === "" ? null : (
              <Text className="text-label text-text-3" numberOfLines={1}>
                {notes}
              </Text>
            )}
          </View>
          {card.status === "completed" && card.equity.length >= 2 && (
            <Sparkline values={toSeries(card.equity)} color={lineColor} width={56} height={26} />
          )}
        </View>
        {card.error === null ? (
          <>
            <BacktestMetrics card={card} />
            <BacktestSampleSplit card={card} />
          </>
        ) : (
          <BacktestFailure {...card.error} />
        )}
      </View>
    </>
  );
  return (
    <View
      testID={`bot-card-${threadCardKey(card)}`}
      className="gap-[12px] rounded-card bg-card px-[14px] py-[12px]"
    >
      {onOpen === undefined ? (
        <View className="flex-row gap-[10px]">{body}</View>
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={i18n._(
            msg({
              message: `${ph({ name: `${card.strategyName} v${String(card.versionNumber)}` })} backtest: open the strategy summary`,
            }),
          )}
          onPress={onOpen}
          className="flex-row gap-[10px]"
        >
          {body}
        </Pressable>
      )}
      {actions === undefined ? null : (
        // 稿：两列等宽、与正文左缘对齐（图标 18 + 间距 10）
        <View className="flex-row gap-[8px] pl-[28px]">{actions}</View>
      )}
    </View>
  );
}

/** 接上对话屏的策略卡 sheet 宿主：有宿主才可点、才有按钮。 */
export function BotStrategyBacktestCardConnected({ card }: { card: StrategyBacktestCard }) {
  const { t } = useLingui();
  const sheets = useStrategyCardSheets();
  if (sheets === null) return <BotStrategyBacktestCard card={card} />;
  const subject = { scriptId: card.strategyId, scriptName: card.strategyName };
  return (
    <BotStrategyBacktestCard
      card={card}
      onOpen={() => sheets.openSummary(subject)}
      actions={
        <>
          <View className="flex-1">
            <Button
              variant="secondary"
              size="small"
              full
              onPress={() => sheets.openReport(card.backtestId, card.strategyName)}
            >
              {t`Full report`}
            </Button>
          </View>
          {card.status === "completed" ? (
            <View className="flex-1">
              <Button
                variant="primary"
                size="small"
                full
                onPress={() => sheets.paperTrade({ ...subject, backtestId: card.backtestId })}
              >
                {t`Paper trade`}
              </Button>
            </View>
          ) : (
            // 失败的回测只有 Full report，仍占两列里的一列
            <View className="flex-1" />
          )}
        </>
      }
    />
  );
}
