// 日期分隔（统一聊天界面 ADR-0365 §8，mobile）：居中一行小字，插在 `chatTimeMarksOf` / 线程分隔标出的那条消息之前。
import { Text } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { chatTimeMarkLabel } from "../../../platform/chat/chatKernelBridge";
import type { ChatTimeMark } from "./chatTypes";

export function DateDivider({ mark, now }: { readonly mark: ChatTimeMark; readonly now: number }) {
  const { t, i18n } = useLingui();
  return (
    <Text testID="chat-date-divider" className="text-center text-label text-text-3">
      {chatTimeMarkLabel({
        iso: mark.iso,
        withDay: mark.withDay,
        now,
        locale: i18n.locale,
        todayLabel: t`Today`,
        yesterdayLabel: t`Yesterday`,
      })}
    </Text>
  );
}
