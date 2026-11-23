// 详情页 Outcomes 列表（SIGLA-2167，照稿 `mobile-outcome-detail`）：每行 = 一个可交易结果 / 侧，
// 色点 + 名字 + 「Yes x¢ · No y¢」+ 右对齐概率胶囊；选中行铺 fill-2，并同步大数字 / 图高亮 / 底部按钮。
//
// 颜色与浏览卡胶囊同一份 `outcomeRowPaint`（多结果 chart-1..3 / Yes-No 语义色），点按只切本地选择态。
import { Pressable, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type { OutcomeBrowseMarket, OutcomeCardRow } from "@sigla/outcome";
import { formatOutcomeCents, outcomeSideTradeTargets } from "@sigla/outcome/shell";

import { outcomeChanceText } from "../../../platform/format/outcome";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { outcomeRowPaint, type OutcomeRowPaint } from "./browse/outcomeBrowsePalette";

const DOT_SIZE = 10;
const PILL_WIDTH = 72;

function RowDot({ paint }: { readonly paint: OutcomeRowPaint }) {
  if (paint.dotColor === undefined) {
    return (
      <View
        className="rounded-full border border-border"
        style={{ width: DOT_SIZE, height: DOT_SIZE }}
      />
    );
  }
  return (
    <View
      className="rounded-full"
      style={{ width: DOT_SIZE, height: DOT_SIZE, backgroundColor: paint.dotColor }}
    />
  );
}

/** 概率胶囊只是视觉：整行已是选择控件，不再嵌第二颗 Pressable（嵌套可点件会多一份读屏节点）。 */
function ChancePill({
  row,
  paint,
}: {
  readonly row: OutcomeCardRow;
  readonly paint: OutcomeRowPaint;
}) {
  const chance = outcomeChanceText(row.chance);
  const suffix = chance.endsWith("%") ? "%" : "";
  const value = suffix === "" ? chance : chance.slice(0, -1);
  return (
    <View
      testID={`outcome-detail-pill-${row.coin}`}
      style={{ width: PILL_WIDTH, backgroundColor: paint.wash }}
      className="h-[34px] items-center justify-center rounded-full"
    >
      <Text style={{ color: paint.color }} className="font-mono-bold text-title">
        {value}
        {suffix === "" ? null : <Text className="font-mono-bold text-caption">{suffix}</Text>}
      </Text>
    </View>
  );
}

export function OutcomeDetailOutcomes({
  market,
  rows,
  selectedCoin,
  onSelect,
}: {
  readonly market: OutcomeBrowseMarket;
  readonly rows: ReadonlyArray<OutcomeCardRow>;
  readonly selectedCoin: string;
  readonly onSelect: (coin: string) => void;
}) {
  const { t } = useLingui();
  const colors = useThemeColors();
  const targets = outcomeSideTradeTargets(market);
  const theme = {
    outcomeYes: colors.outcomeYes,
    outcomeNo: colors.outcomeNo,
    foreground: colors.foreground,
    fill2: colors.fill2,
  };

  const subtitleOf = (row: OutcomeCardRow): string => {
    const slot = targets.find((target) => target.coin === row.coin)?.slot;
    if (slot === undefined) return "";
    const yes = slot.sides?.find((side) => side.binarySide === 0);
    const no = slot.sides?.find((side) => side.binarySide === 1);
    const yesLabel = yes?.label ?? t`Yes`;
    const noLabel = no?.label ?? t`No`;
    const yesCents = formatOutcomeCents(slot.yesChance?.toFixed(), 0);
    const noCents = formatOutcomeCents(slot.noChance?.toFixed(), 0);
    const yesText = `${yesLabel} ${yesCents}`;
    const noText = `${noLabel} ${noCents}`;
    // standalone 的一行就是一侧：次行改印对侧价，避免两行都重复「Yes x · No y」。
    if (market.identity.kind === "standalone") {
      return row.binarySide === 0 ? noText : yesText;
    }
    return `${yesText} · ${noText}`;
  };

  return (
    <View>
      <Text className="px-gutter pb-2 pt-[26px] text-title-lg font-extrabold text-foreground">
        {t({ message: "Outcomes", context: "outcome-list" })}
      </Text>
      <View className="gap-0.5 px-1">
        {rows.map((row) => {
          const selected = row.coin === selectedCoin;
          const paint = outcomeRowPaint(row, theme);
          return (
            <Pressable
              key={row.coin}
              testID={`outcome-detail-outcome-${row.coin}`}
              accessibilityRole="radio"
              accessibilityState={{ checked: selected }}
              accessibilityLabel={`${row.label} ${outcomeChanceText(row.chance)}`}
              onPress={() => onSelect(row.coin)}
              className={`flex-row items-center gap-3 rounded-lg px-3 py-2.5 ${
                selected ? "bg-fill-2" : ""
              }`}
            >
              <RowDot paint={paint} />
              <View className="min-w-0 flex-1 gap-0.5">
                <Text numberOfLines={1} className="text-title font-bold text-foreground">
                  {row.label}
                </Text>
                <Text numberOfLines={1} className="font-mono text-label text-muted-foreground">
                  {subtitleOf(row)}
                </Text>
              </View>
              <ChancePill row={row} paint={paint} />
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
