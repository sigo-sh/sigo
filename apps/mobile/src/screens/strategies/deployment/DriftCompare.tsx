// 仓位偏差 sheet 的对比卡（SIGLA-1884；SIGLA-2053 补开仓价与说明行，钉稿 `mobile-deployment-sheet-drift` @1794194747-c9dc）：并排
// 「Strategy」（部署记录）与「Exchange」（交易所上）的方向、数量、开仓价，交易所上和记录不同的数值标 warning 并加粗；卡下一行说明偏差怎么
// 来的。哪几项不同、偏差怎么来的都由 `positionDriftComparison` 判，这里只格式化。
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { formatOfficialQuote, withThousands } from "@sigla/shared-kernel";
import type { DriftPosition, SignedPosition } from "@sigla/strategy";
import { positionDriftComparison } from "@sigla/strategy/shell";

import { Card, toneClass } from "../../../ui";

type Side = SignedPosition;

/** 方向的配色：多 = 涨色、空 = 跌色，空仓不着色。 */
function sideTone(side: Side): "long" | "short" | undefined {
  return side.direction ?? undefined;
}

/** 开仓价；空仓或不知道为「—」。 */
function priced(position: Side, entryPrice: string | null): string {
  return position.direction === null || entryPrice === null ? "—" : formatOfficialQuote(entryPrice);
}

export function DriftCompare({
  coin,
  recorded,
  actual,
}: {
  readonly coin: string;
  readonly recorded: DriftPosition;
  readonly actual: DriftPosition;
}) {
  const { t, i18n } = useLingui();
  const compared = positionDriftComparison(recorded, actual);
  const side = (position: Side) =>
    position.direction === null
      ? t`No position`
      : position.direction === "long"
        ? t`Long`
        : t`Short`;
  const sized = (position: Side) =>
    position.direction === null ? "—" : `${withThousands(position.size)} ${coin}`;
  const rows = [
    {
      testID: "deployment-drift-side",
      label: t`Side`,
      recorded: side(compared.recorded),
      actual: side(compared.actual),
      differs: compared.differs.side,
      tones: [sideTone(compared.recorded), sideTone(compared.actual)] as const,
      mono: false,
    },
    {
      testID: "deployment-drift-size",
      label: t`Size`,
      recorded: sized(compared.recorded),
      actual: sized(compared.actual),
      differs: compared.differs.size,
      tones: [undefined, undefined] as const,
      mono: true,
    },
    {
      testID: "deployment-drift-entry",
      label: t`Entry price`,
      recorded: priced(compared.recorded, recorded.entryPrice),
      actual: priced(compared.actual, actual.entryPrice),
      differs: compared.differs.entryPrice,
      tones: [undefined, undefined] as const,
      mono: true,
    },
  ];
  const amount = `${withThousands(compared.change.size)} ${coin}`;
  const caption =
    compared.change.kind === "closed"
      ? t`Whole position closed outside the strategy`
      : compared.change.kind === "bought"
        ? i18n._(msg({ message: `${ph({ amount })} bought outside the strategy` }))
        : i18n._(msg({ message: `${ph({ amount })} sold outside the strategy` }));
  return (
    <View className="gap-[8px]">
      <Card pad="none" testID="deployment-drift-compare">
        <View className="px-[14px] py-[4px]">
          <View className="flex-row gap-[8px] border-b border-hair py-[8px]">
            <View className="w-[84px]" />
            <Text className="flex-1 text-label font-semibold text-muted-foreground">
              {t`Strategy`}
            </Text>
            <Text className="flex-1 text-label font-semibold text-muted-foreground">
              {t`Exchange`}
            </Text>
          </View>
          {rows.map((row, index) => (
            <View
              key={row.testID}
              testID={row.testID}
              className={`flex-row items-baseline gap-[8px] py-[9px] ${index < rows.length - 1 ? "border-b border-hair" : ""}`}
            >
              <Text className="w-[84px] text-body text-muted-foreground">{row.label}</Text>
              <Text
                className={`flex-1 text-body ${row.mono ? "font-mono-semibold" : "font-semibold"} ${toneClass(row.tones[0])}`}
              >
                {row.recorded}
              </Text>
              <Text
                className={`flex-1 text-body ${weightClass(row.mono, row.differs)} ${toneClass(row.differs ? "warning" : row.tones[1])}`}
              >
                {row.actual}
              </Text>
            </View>
          ))}
        </View>
      </Card>
      <Text testID="deployment-drift-caption" className="text-label text-text-3">
        {caption}
      </Text>
    </View>
  );
}

/** 交易所一列：和记录不同的加粗（稿 700），其余 600。 */
function weightClass(mono: boolean, differs: boolean): string {
  if (mono) return differs ? "font-mono-bold" : "font-mono-semibold";
  return differs ? "font-bold" : "font-semibold";
}
