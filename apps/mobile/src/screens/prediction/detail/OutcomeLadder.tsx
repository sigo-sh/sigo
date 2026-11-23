// 候选梯（照稿 pred-detail.jsx 的 Outcomes 卡）——每行 = 一条二元腿：色点 + 行名 + Yes/No 只读价。
//
// 行名：`tier` 非空的行（game 三档）由**壳按档名词表拼**（档名是我们的文案，域层不持有 UI 串）；
// 其余行照印读模型给的 `label`。行序 = 读模型给的顺序（multi 已按 chance 降序）。
//
// 稿里这两格是买入按钮；本票只读，理由见 browse/PriceReadout。
import { Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type { DetailOutcomeRow, GameOddsTier } from "@sigla/prediction";
import { formatCents, formatChancePercent, priceToCents } from "@sigla/prediction/shell";
import { withThousands } from "@sigla/shared-kernel";

import { Card } from "../../../ui";
import { outcomeColor } from "../predictionPalette";
import { PriceReadout } from "../PriceReadout";

/** 档名词表——与行卡表头同一份词表的 mobile 副本（Lingui 归壳，域层只给稳定 key + 线值）。 */
function useTierLabels(): Record<GameOddsTier, string> {
  const { t } = useLingui();
  return {
    moneyline: t({ message: "Moneyline", context: "sports odds column" }),
    spread: t({ message: "Spread", context: "sports odds column" }),
    total: t({ message: "Total", context: "sports odds column" }),
  };
}

function OutcomeRow({
  row,
  tierLabels,
}: {
  row: DetailOutcomeRow;
  tierLabels: Record<GameOddsTier, string>;
}) {
  const { t } = useLingui();
  // 档行的名字 = 档名 + 线值（`Spread -1.5`）；线值缺失就只印档名。
  const rowLabel =
    row.tier === null
      ? row.label
      : row.tier.line === null
        ? tierLabels[row.tier.tier]
        : // eslint-disable-next-line quote-format-gate/no-manual-quote-rounding -- 让分线是档名的一部分（`Spread -1.5`），不是金额也不是比率
          `${tierLabels[row.tier.tier]} ${withThousands(row.tier.line.toFixed(1))}`;

  return (
    <View className="flex-row items-center gap-2.5 border-t border-hair px-4 py-3">
      <View
        className="rounded-full"
        style={{ width: 8, height: 8, backgroundColor: outcomeColor(row.paletteIndex) }}
      />
      <View className="min-w-0 flex-1">
        <Text className="text-body font-semibold text-foreground" numberOfLines={1}>
          {rowLabel}
        </Text>
        <Text className="text-label tabular-nums text-text-3">
          {formatChancePercent(row.yes.price)}
        </Text>
      </View>
      <View className="w-[136px] flex-row gap-1.5">
        {/* row.isYesNo 家族（含足球三向 ML 的 Yes/No 腿）固定不随冷暖轴翻转；game 三档行的两队盘 /
            spread / total（两侧是队名或线值，非真 Yes/No）跟随（ADR-0139 §10 / SIGLA-804）——
            不能只看 `.yes`/`.no` 字段名就假定要固定色。 */}
        <PriceReadout
          side={row.isYesNo ? "yes" : "up"}
          label={t`Yes`}
          price={formatCents(priceToCents(row.yes.price))}
        />
        <PriceReadout
          side={row.isYesNo ? "no" : "down"}
          label={t`No`}
          price={formatCents(priceToCents(row.no.price))}
        />
      </View>
    </View>
  );
}

export function OutcomeLadder({ rows }: { rows: readonly DetailOutcomeRow[] }) {
  const { t } = useLingui();
  const tierLabels = useTierLabels();
  return (
    <Card testID="prediction-outcome-ladder" pad="none" className="overflow-hidden">
      <Text className="px-4 py-3.5 text-body font-bold text-foreground">
        {t({ message: "Outcomes", context: "outcome-list" })}
      </Text>
      {rows.map((row) => (
        <OutcomeRow key={row.marketId} row={row} tierLabels={tierLabels} />
      ))}
    </Card>
  );
}
