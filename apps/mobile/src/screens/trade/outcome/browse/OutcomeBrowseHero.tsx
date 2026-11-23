// Browse 顶部 Hero 轮播（SIGLA-2166，照稿 `mobile-trade-outcome`）：即将到期 / 24h 成交量最高两张卡，
// 单张 = 大标题 + 领先概率 + 迷你阶梯线。线只用真实概率历史（`useOutcomeProbabilityHistory`），
// 没有历史就不画——不编曲线（同详情页概率图的口径）。
import { useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import {
  useOutcomeProbabilityHistory,
  type OutcomeCard,
  type OutcomeCardRow,
} from "@sigla/outcome";
import type { MarketDataDemand } from "@sigla/shared-kernel";

import { useThemeColors } from "../../../../platform/theme/useThemeColors";
import {
  buildOutcomeStepPath,
  outcomeChanceText,
  outcomeVolumeText,
  useOutcomeBrowseLabels,
} from "./outcomeBrowseFormat";
import { outcomeRowPaint } from "./outcomeBrowsePalette";

/** 稿：卡宽 342、高 176、间距 10。 */
export const HERO_CARD_WIDTH = 342;
const HERO_CARD_HEIGHT = 176;
const HERO_GAP = 10;
const HERO_LINE_HEIGHT = 64;

type HeroSlideKind = "endingSoon" | "trending";

export interface OutcomeHeroSlide {
  readonly card: OutcomeCard;
  readonly kind: HeroSlideKind;
}

/** 领先行：二元取 yes 侧、问题卡取概率最高的一行（投影已排好序，取首行）。 */
function leadingRow(card: OutcomeCard): OutcomeCardRow | undefined {
  return card.rows[0];
}

function HeroLine({
  card,
  demand,
}: {
  readonly card: OutcomeCard;
  readonly demand: MarketDataDemand;
}) {
  const { i18n } = useLingui();
  const colors = useThemeColors();
  const row = leadingRow(card);
  const history = useOutcomeProbabilityHistory(
    row === undefined ? [] : [{ coin: row.coin, label: row.label }],
    "1D",
    demand,
  );
  const points = history.data?.[0]?.points ?? [];
  const path = buildOutcomeStepPath(points, HERO_CARD_WIDTH, HERO_LINE_HEIGHT);
  if (row === undefined || path === "") return null;
  const paint = outcomeRowPaint(row, {
    outcomeYes: colors.outcomeYes,
    outcomeNo: colors.outcomeNo,
    foreground: colors.foreground,
    fill2: colors.fill2,
  });
  return (
    <View
      pointerEvents="none"
      style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: HERO_LINE_HEIGHT }}
    >
      <Svg
        width={HERO_CARD_WIDTH}
        height={HERO_LINE_HEIGHT}
        accessibilityLabel={i18n._(msg({ message: "Probability history" }))}
      >
        <Path d={path} fill="none" stroke={paint.color} strokeWidth={2.5} strokeLinejoin="round" />
      </Svg>
    </View>
  );
}

function HeroCard({
  slide,
  demand,
  onOpen,
}: {
  readonly slide: OutcomeHeroSlide;
  readonly demand: MarketDataDemand;
  readonly onOpen: (slug: string) => void;
}) {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  const labels = useOutcomeBrowseLabels();
  const { card } = slide;
  const row = leadingRow(card);
  if (row === undefined) return null;
  const paint = outcomeRowPaint(row, {
    outcomeYes: colors.outcomeYes,
    outcomeNo: colors.outcomeNo,
    foreground: colors.foreground,
    fill2: colors.fill2,
  });
  const category = labels.category[card.categoryKey];
  const eyebrow =
    slide.kind === "endingSoon"
      ? i18n._(msg({ message: `Ending soon · ${ph({ category })}` }))
      : i18n._(msg({ message: `Trending · ${ph({ category })}` }));
  const volume = outcomeVolumeText(card.feedVolume24h);

  return (
    <Pressable
      testID={`outcome-browse-hero-${card.identityKey}`}
      accessibilityRole="button"
      accessibilityLabel={card.title}
      onPress={() => onOpen(row.slug)}
      style={{ width: HERO_CARD_WIDTH, height: HERO_CARD_HEIGHT }}
      className="overflow-hidden rounded-card bg-card p-4 active:opacity-90"
    >
      <View className="flex-row gap-3">
        <View className="min-w-0 flex-1 gap-1.5">
          <Text className="uppercase text-caption font-bold tracking-wide text-text-3">
            {eyebrow}
          </Text>
          <Text className="text-title-lg font-extrabold text-foreground" numberOfLines={2}>
            {card.title}
          </Text>
          <Text className="text-label text-muted-foreground" numberOfLines={1}>
            {i18n._(
              msg({
                message: `${ph({ outcome: row.label })} · ${ph({ volume: volume })} 24h`,
              }),
            )}
          </Text>
        </View>
        <View className="items-end">
          <Text
            style={{ color: paint.color }}
            className="font-mono-bold text-display-lg tracking-tight"
          >
            {outcomeChanceText(row.chance)}
          </Text>
          <Text className="text-label font-semibold text-muted-foreground">{t`chance`}</Text>
        </View>
      </View>
      <HeroLine card={card} demand={demand} />
    </Pressable>
  );
}

export function OutcomeBrowseHero({
  slides,
  demand,
  onOpen,
}: {
  readonly slides: ReadonlyArray<OutcomeHeroSlide>;
  readonly demand: MarketDataDemand;
  readonly onOpen: (slug: string) => void;
}) {
  const [index, setIndex] = useState(0);
  if (slides.length === 0) return null;

  return (
    <View className="pt-3.5">
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        snapToInterval={HERO_CARD_WIDTH + HERO_GAP}
        decelerationRate="fast"
        onMomentumScrollEnd={(event) =>
          setIndex(Math.round(event.nativeEvent.contentOffset.x / (HERO_CARD_WIDTH + HERO_GAP)))
        }
        contentContainerClassName="gap-2.5 px-gutter"
      >
        {/* react-doctor-disable-next-line rn-no-scrollview-mapped-list -- Hero 最多两张（即将到期 / 成交量最高），虚拟化无收益 */}
        {slides.map((slide) => (
          <HeroCard key={slide.card.identityKey} slide={slide} demand={demand} onOpen={onOpen} />
        ))}
      </ScrollView>
      {slides.length > 1 && (
        <View className="flex-row justify-center gap-1.5 pt-2.5">
          {slides.map((slide, slideIndex) => (
            <View
              key={slide.card.identityKey}
              className={`h-[5px] rounded-full ${
                slideIndex === index ? "w-4 bg-foreground" : "w-[5px] bg-fill"
              }`}
            />
          ))}
        </View>
      )}
    </View>
  );
}
