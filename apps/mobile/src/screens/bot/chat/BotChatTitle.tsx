// 对话屏导航栏的标题视图（SIGLA-1697，原 `ChatHeader` 中间那颗胶囊）：头像 + 名字，点进 bot 资料页。
// 进原生导航栏的 titleView 槽，返回键与右滑归系统。胶囊外形、可交互玻璃与旧系统退化归 `HeaderCapsuleButton`。
import type { ReactNode } from "react";
import { Text } from "react-native";

import { HeaderCapsuleButton } from "../../../ui";

export function BotChatTitle({
  name,
  avatar,
  onPress,
}: {
  readonly name: string;
  /** 32px 头像（`BotAvatar`），与胶囊同心。 */
  readonly avatar: ReactNode;
  readonly onPress: () => void;
}) {
  return (
    <HeaderCapsuleButton testID="bot-chat-header-title" accessibilityLabel={name} onPress={onPress}>
      {avatar}
      <Text numberOfLines={1} className="shrink text-title font-bold text-foreground">
        {name}
      </Text>
    </HeaderCapsuleButton>
  );
}
