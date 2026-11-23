// 「即将到期」横滑（SIGLA-2166，照稿 `mobile-trade-outcome`）：只有 `settlesAt`（recurring，官方定义的
// 结算时刻）且未过期的市场才进来；倒计时用秒级墙钟自更新，只在这一条横滑里订阅（不拉整屏每秒重渲）。
import { Pressable, ScrollView, Text, View } from "react-native";

import type { OutcomeCard } from "@sigla/outcome";

import { useSecondClock } from "../../../../platform/clock/useSecondClock";
import { useScreenDemand } from "../../../../platform/navigation/screenDemandContext";
import { outcomeChanceText, outcomeCountdownText, outcomeRemainingMs } from "./outcomeBrowseFormat";
import { OutcomeBrowseIcon } from "./OutcomeBrowseIcon";

const CARD_WIDTH = 156;

function EndingSoonCard({
  card,
  now,
  onOpen,
}: {
  readonly card: OutcomeCard;
  readonly now: number;
  readonly onOpen: (slug: string) => void;
}) {
  const row = card.rows[0];
  if (row === undefined) return null;
  const remaining = outcomeRemainingMs(card.settlesAt, now);
  const countdown = remaining === null ? undefined : outcomeCountdownText(remaining);
  return (
    <Pressable
      testID={`outcome-browse-ending-${card.identityKey}`}
      accessibilityRole="button"
      accessibilityLabel={card.title}
      onPress={() => onOpen(row.slug)}
      style={{ width: CARD_WIDTH }}
      className="gap-2 rounded-card bg-card p-3 active:opacity-90"
    >
      <View className="flex-row items-center justify-between">
        <OutcomeBrowseIcon card={card} size={24} />
        {countdown === undefined ? null : (
          <Text className="font-mono-bold text-label text-warning">{countdown}</Text>
        )}
      </View>
      <Text
        style={{ height: 34 }}
        className="text-label font-semibold text-foreground"
        numberOfLines={2}
      >
        {card.title}
      </Text>
      <View className="flex-row items-baseline gap-1">
        <Text className="font-mono-bold text-headline text-foreground">
          {outcomeChanceText(row.chance)}
        </Text>
        <Text className="text-label text-muted-foreground" numberOfLines={1}>
          {row.label}
        </Text>
      </View>
    </Pressable>
  );
}

export function OutcomeBrowseEndingSoon({
  cards,
  onOpen,
}: {
  readonly cards: ReadonlyArray<OutcomeCard>;
  readonly onOpen: (slug: string) => void;
}) {
  const now = useSecondClock(useScreenDemand().display);
  if (cards.length === 0) return null;
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerClassName="gap-2.5 px-gutter"
    >
      {/* react-doctor-disable-next-line rn-no-scrollview-mapped-list -- 即将到期横滑是固定数量（屏侧截断到 10 张）的短横排，虚拟化无收益 */}
      {cards.map((card) => (
        <EndingSoonCard key={card.identityKey} card={card} now={now} onOpen={onOpen} />
      ))}
    </ScrollView>
  );
}
