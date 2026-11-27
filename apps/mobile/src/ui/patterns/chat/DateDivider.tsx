// 日期分隔：居中一行小字，插在线程分隔标出的那条消息之前。
import { Text } from "react-native";

import type { ChatTimeMark } from "./chatTypes.ts";
import { dateDividerLabel } from "./dateDividerLabel.ts";

export function DateDivider({ mark, now }: { readonly mark: ChatTimeMark; readonly now: number }) {
  return (
    <Text testID="chat-date-divider" className="text-center text-label text-fg-subtle">
      {dateDividerLabel({ iso: mark.iso, withDay: mark.withDay, now })}
    </Text>
  );
}
