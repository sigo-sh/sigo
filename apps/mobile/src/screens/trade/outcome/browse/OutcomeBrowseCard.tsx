// Outcome 浏览卡（SIGLA-2166，照稿 `mobile-trade-outcome`）：46/44 图标 + 标题 + 次行，行列表
// （圆点 + 结果名 + 右对齐概率胶囊），底部 chips（24h 量 / deployer）。
//
// 点按语义（设计规格 §4）：胶囊 → 详情并预选该方向；卡片其余区域 → 详情（该卡首行的结果 / 侧）。
// 卡片整体是一个 Pressable，胶囊是内层 Pressable —— RN 的手势应答者给最内层，故点胶囊不会同时触发整卡。
import { Pressable, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { OutcomeCard, OutcomeCardRow } from "@sigla/outcome";

import { useThemeColors } from "../../../../platform/theme/useThemeColors";
import { capsuleShape, Card } from "../../../../ui";
import {
  outcomeChanceText,
  outcomeSettlementDateText,
  outcomeSettlesInText,
  outcomeVolumeText,
} from "./outcomeBrowseFormat";
import { OutcomeBrowseIcon } from "./OutcomeBrowseIcon";
import { outcomeRowPaint, type OutcomeRowPaint } from "./outcomeBrowsePalette";

const CHIP_SHAPE = capsuleShape(24);
const PILL_SHAPE = capsuleShape(34);
/** 稿里概率胶囊固定 78×34。 */
const PILL_WIDTH = 78;
/** 稿里行圆点 8。 */
const DOT_SIZE = 8;

/** 静态信息 chip（稿：高 24、胶囊、fill-2 底、label 档灰字）。 */
export function OutcomeBrowseChip({
  children,
  mono = false,
}: {
  readonly children: string;
  readonly mono?: boolean;
}) {
  return (
    <View style={CHIP_SHAPE} className="flex-row items-center bg-fill-2 px-2.5">
      <Text className={`text-label font-semibold text-muted-foreground ${mono ? "font-mono" : ""}`}>
        {children}
      </Text>
    </View>
  );
}

function RowDot({ paint }: { readonly paint: OutcomeRowPaint }) {
  return (
    <View
      className="items-center justify-center rounded-full border border-border"
      style={{ width: DOT_SIZE + 4, height: DOT_SIZE + 4 }}
    >
      {paint.dotColor === undefined ? null : (
        <View
          className="rounded-full"
          style={{ width: DOT_SIZE, height: DOT_SIZE, backgroundColor: paint.dotColor }}
        />
      )}
    </View>
  );
}

/** 概率胶囊：`63%`（% 号小一档，照稿）。文字为主、无可见标签以外的文义，读屏名给「结果 + 概率」。 */
function ChancePill({
  row,
  paint,
  onPress,
}: {
  readonly row: OutcomeCardRow;
  readonly paint: OutcomeRowPaint;
  readonly onPress: () => void;
}) {
  const chance = outcomeChanceText(row.chance);
  // 设计稿把 % 号排小一档；只对带 % 的真实概率做，缺失占位 `—` 原样。
  const suffix = chance.endsWith("%") ? "%" : "";
  const value = suffix === "" ? chance : chance.slice(0, -1);
  return (
    <Pressable
      testID={`outcome-browse-pill-${row.coin}`}
      accessibilityRole="button"
      accessibilityLabel={`${row.label} ${chance}`}
      onPress={onPress}
      style={[PILL_SHAPE, { width: PILL_WIDTH, backgroundColor: paint.wash }]}
      className="items-center justify-center active:opacity-70"
    >
      <Text style={{ color: paint.color }} className="font-mono-bold text-title">
        {value}
        {suffix === "" ? null : <Text className="font-mono-bold text-caption">{suffix}</Text>}
      </Text>
    </Pressable>
  );
}

function CardRow({
  row,
  onOpenRow,
}: {
  readonly row: OutcomeCardRow;
  readonly onOpenRow: (row: OutcomeCardRow) => void;
}) {
  const colors = useThemeColors();
  const paint = outcomeRowPaint(row, {
    outcomeYes: colors.outcomeYes,
    outcomeNo: colors.outcomeNo,
    foreground: colors.foreground,
    fill2: colors.fill2,
  });
  return (
    <View className="flex-row items-center gap-2.5">
      <RowDot paint={paint} />
      <Text className="min-w-0 flex-1 text-body font-semibold text-foreground" numberOfLines={1}>
        {row.label}
      </Text>
      <ChancePill row={row} paint={paint} onPress={() => onOpenRow(row)} />
    </View>
  );
}

/** 卡次行：有 `settlesAt` 印倒计时（warning），二元无倒计时印 Live，问题卡印「结果数 · 结算日」。 */
function CardSubtitle({ card, now }: { readonly card: OutcomeCard; readonly now: number }) {
  const { t, i18n } = useLingui();
  const countdown = outcomeSettlesInText(card.settlesAt, now);
  if (countdown !== undefined) {
    return (
      <Text className="font-mono-bold text-label text-warning">
        {i18n._(msg({ message: `Settles in ${ph({ time: countdown })}` }))}
      </Text>
    );
  }
  if (card.isBinary) {
    return (
      <View className="flex-row items-center gap-1.5">
        <View className="h-1.5 w-1.5 rounded-full bg-short" />
        <Text className="text-label text-muted-foreground">{t`Live`}</Text>
      </View>
    );
  }
  const date = outcomeSettlementDateText(card.settlesAt, i18n.locale);
  return (
    <Text className="text-label text-muted-foreground">
      {date === undefined
        ? i18n._(msg({ message: `${ph({ count: card.outcomeCount })} outcomes` }))
        : i18n._(
            msg({
              message: `${ph({ count: card.outcomeCount })} outcomes · ${ph({ date })}`,
            }),
          )}
    </Text>
  );
}

export interface OutcomeBrowseCardProps {
  readonly card: OutcomeCard;
  readonly now: number;
  /** 整卡 / 标题区点按：进详情（不带方向）。 */
  readonly onOpen: (slug: string) => void;
  /** 概率胶囊点按：进详情并预选该结果 / 方向。 */
  readonly onOpenRow: (row: OutcomeCardRow) => void;
}

export function OutcomeBrowseCard({ card, now, onOpen, onOpenRow }: OutcomeBrowseCardProps) {
  const firstRow = card.rows[0];
  const openCard = firstRow === undefined ? undefined : () => onOpen(firstRow.slug);
  // 展示口径与零成交隐藏判据同源：全部结果两侧合计（SIGLA-2175）。
  const volume = outcomeVolumeText(card.selectorVolume24h);
  return (
    <Card
      pad="md"
      testID={`outcome-browse-card-${card.identityKey}`}
      {...(openCard === undefined ? {} : { onPress: openCard })}
    >
      <View className="flex-row items-center gap-3">
        <OutcomeBrowseIcon card={card} />
        <View className="min-w-0 flex-1 gap-[3px]">
          <Text className="text-title font-bold text-foreground" numberOfLines={2}>
            {card.title}
          </Text>
          <CardSubtitle card={card} now={now} />
        </View>
      </View>

      <View className="mt-3 gap-2">
        {card.rows.map((row) => (
          <CardRow key={row.coin} row={row} onOpenRow={onOpenRow} />
        ))}
      </View>

      <View className="mt-3 flex-row items-center gap-1.5">
        <OutcomeBrowseChip mono>{`${volume} Vol`}</OutcomeBrowseChip>
        {card.venue === undefined ? null : <OutcomeBrowseChip>{card.venue}</OutcomeBrowseChip>}
      </View>
    </Card>
  );
}
