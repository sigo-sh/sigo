// 文字气泡（统一聊天界面 ADR-0365 §4，mobile）：自己的靠右主色、对方的灰底；度量承 `mobile-bot-chat` / 私信稿，
// 与旧 `screens/bot/ChatBubble`（SIG-248 已删）同一份视觉（圆角 22、左右最大宽度 78% / 88%、字号 16）。
// 只认 `mine` 与状态，不认任何 context；卡片 / 附件排在气泡外（见 `MessageRow`）。
import type { ReactNode } from "react";
import { View } from "react-native";

// radius-exempt: chat 套件气泡圆角 22，稿 `MobileChatBubble`
const BUBBLE_RADIUS = "rounded-[22px]";

export function Bubble({
  mine,
  dimmed = false,
  italic = false,
  testID,
  children,
}: {
  readonly mine: boolean;
  /** 发送中：半透明。 */
  readonly dimmed?: boolean;
  /** 占位文案（审核中等）用斜体。 */
  readonly italic?: boolean;
  readonly testID?: string;
  readonly children: ReactNode;
}) {
  return (
    <View
      testID={testID}
      className={`gap-[8px] ${BUBBLE_RADIUS} px-gutter ${
        mine
          ? "max-w-[78%] self-end bg-primary py-[10px]"
          : "max-w-[88%] self-start bg-card py-[12px]"
      } ${dimmed ? "opacity-60" : ""} ${italic ? "italic" : ""}`}
    >
      {children}
    </View>
  );
}
