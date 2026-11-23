// 策略列表的一行（SIGLA-1883，稿 `mobile-strategies` My strategies；2026-11-18 策略 UI 评审第 1 批）：名字 / 状态一句（Live · Paper
// 徽标 + 圆点 + Running · Paused · 1 running · 1 paused，只有一个部署时带市场）/ 归属 Bot（模板建的写 From template），右边迷你权益曲线 +
// 收益（有实盘看实盘合计、否则看模拟合计）。没在跑的写 Backtest +x%，整句弱化、不按涨跌上色（别被当成真钱收益）。整行进策略页。
import { Pressable, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { BotView } from "@sigla/bot";
import type { OfficialTemplateListing } from "@sigla/strategy";

import { useThemeColors } from "../../platform/theme/useThemeColors";
import { Icon, Sparkline, Tag, toneClass } from "../../ui";
import { BotAvatar } from "../bot/BotAvatar";
import { signedPct, signedQuote, toneOf } from "./strategyFormat";
import type { RowStatus, StrategyRowModel } from "./strategyRows";

/** 权益串 → 喂图的数值（渲染几何，非金融算术；同 `BotStrategyCards` 的 `toSeries`）。 */
function toSeries(equity: readonly string[]): number[] {
  return equity.map(Number);
}

function useStatusText(status: RowStatus): string {
  const { t, i18n } = useLingui();
  if (status.kind === "idle") return t`Not running`;
  const { running, paused } = status;
  if (paused === 0)
    return running === 1 ? t`Running` : i18n._(msg({ message: `${ph({ running })} running` }));
  if (running === 0)
    return paused === 1 ? t`Paused` : i18n._(msg({ message: `${ph({ paused })} paused` }));
  return i18n._(msg({ message: `${ph({ running })} running · ${ph({ paused })} paused` }));
}

export function StrategyListRow({
  row,
  bots,
  templates,
  divider,
  onPress,
}: {
  readonly row: StrategyRowModel;
  readonly bots: ReadonlyMap<string, BotView>;
  readonly templates: readonly OfficialTemplateListing[];
  readonly divider: boolean;
  readonly onPress: () => void;
}) {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  const { status, value, origin } = row;
  const statusText = useStatusText(status);
  const allPaused = status.kind === "running" && status.running === 0;
  const market =
    status.kind === "running" && status.market !== null
      ? `· ${status.market.coin} ${status.market.interval}`
      : null;
  const bot = origin?.kind === "bot" ? bots.get(origin.bot.botId) : undefined;
  const originText =
    origin === null
      ? null
      : origin.kind === "bot"
        ? (bot?.name ?? t`Deleted bot`)
        : i18n._(
            msg({
              message: `From template · ${ph({
                name:
                  templates.find((template) => template.id === origin.templateId)?.name ??
                  origin.templateId,
              })}`,
            }),
          );
  const tone = value.kind === "running" ? toneOf(value.returnPct) : "neutral";
  // 没在跑的那一句：最近一次回测（弱化，不上色）
  const idleText =
    value.kind === "backtest"
      ? i18n._(msg({ message: `Backtest ${ph({ ret: signedPct(value.returnPct) })}` }))
      : value.kind === "backtest-failed"
        ? t`Backtest failed`
        : t`No backtest`;
  return (
    <Pressable
      testID={`strategy-row-${row.id}`}
      accessibilityRole="button"
      accessibilityLabel={[
        row.name,
        row.live ? t`Live` : null,
        row.paper ? t`Paper` : null,
        statusText,
        value.kind === "running" ? signedPct(value.returnPct) : idleText,
        originText,
      ]
        .filter(Boolean)
        .join(", ")}
      onPress={onPress}
      className={`flex-row items-center gap-[10px] px-[14px] py-[12px] ${divider ? "border-b border-hair" : ""}`}
    >
      <View className="min-w-0 flex-1 gap-[3px]">
        <Text numberOfLines={1} className="text-title font-semibold text-foreground">
          {row.name}
        </Text>
        <View className="min-w-0 flex-row items-center gap-[5px]">
          {row.live ? <Tag tone="accent">{t`Live`}</Tag> : null}
          {row.paper ? <Tag>{t`Paper`}</Tag> : null}
          {status.kind === "running" ? (
            <View
              className={`ml-[1px] size-[6px] shrink-0 rounded-full ${allPaused ? "bg-warning" : "bg-long"}`}
            />
          ) : null}
          <Text numberOfLines={1} className="shrink text-label text-muted-foreground">
            <Text
              className={
                status.kind === "idle"
                  ? "text-text-3"
                  : allPaused
                    ? "text-warning"
                    : "text-foreground"
              }
            >
              {statusText}
            </Text>
            {market === null ? null : ` ${market}`}
          </Text>
        </View>
        {originText === null ? null : (
          <View className="min-w-0 flex-row items-center gap-[5px]">
            {origin?.kind === "bot" && bot !== undefined ? (
              <BotAvatar avatar={bot.avatar} size={14} />
            ) : origin?.kind === "template" ? (
              <Icon name="document-text-outline" size={13} color={colors.text3} />
            ) : null}
            <Text numberOfLines={1} className="shrink text-label text-text-3">
              {originText}
            </Text>
          </View>
        )}
      </View>
      {value.kind === "running" ? (
        <>
          {row.curve === null ? null : (
            <Sparkline
              values={toSeries(row.curve)}
              color={tone === "short" ? colors.short : colors.long}
              width={56}
              height={24}
            />
          )}
          <View className="items-end gap-[2px]">
            {/* 实盘与模拟都在跑时收益取实盘，带个 Live 标说明是哪一个（只有一种模式时状态行已写明） */}
            <View className="flex-row items-center gap-[5px]">
              {row.live && row.paper ? <Tag tone="accent">{t`Live`}</Tag> : null}
              <Text className={`font-mono-semibold text-body ${toneClass(tone)}`}>
                {signedPct(value.returnPct)}
              </Text>
            </View>
            <Text className="font-mono text-label text-muted-foreground">
              {`${signedQuote(value.netPnl)} USDC`}
            </Text>
          </View>
        </>
      ) : (
        <Text className="text-label text-muted-foreground">{idleText}</Text>
      )}
      <Icon name="chevron-forward" size={14} color={colors.text3} />
    </Pressable>
  );
}
