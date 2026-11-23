// 消息下的表情聚合条（统一聊天界面 ADR-0365 §8，mobile）：点一个 = 加 / 取消同款；不能回应时只展示。
import { Pressable, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { ChatReaction } from "./chatTypes";

export function ReactionBar({
  reactions,
  readOnly,
  onReact,
}: {
  readonly reactions: readonly ChatReaction[];
  readonly readOnly: boolean;
  readonly onReact: (emoji: string) => void;
}) {
  const { i18n } = useLingui();
  if (reactions.length === 0) return null;
  return (
    <View className="flex-row flex-wrap gap-1.5">
      {reactions.map((reaction) => (
        <Pressable
          key={reaction.emoji}
          testID={`chat-reaction-${reaction.emoji}`}
          accessibilityRole="button"
          accessibilityLabel={i18n._(
            msg({ message: `React with ${ph({ emoji: reaction.emoji })}` }),
          )}
          accessibilityState={{ selected: reaction.mine }}
          disabled={readOnly}
          onPress={() => onReact(reaction.emoji)}
          className={`rounded-full border px-2 py-0.5 ${
            reaction.mine ? "border-info/40 bg-info/10" : "border-hair bg-fill-2"
          }`}
        >
          <Text className="text-caption text-foreground">
            {reaction.emoji} {reaction.count}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}
