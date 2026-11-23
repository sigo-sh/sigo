// 日期分隔（ADR-0365 §8：两壳都显示）：居中一行小字，插在 `chatTimeMarksOf` 标出的那条消息之前。
import { useLingui } from "@lingui/react/macro";

import { chatTimeMarkLabel, type ChatTimeMark } from "@sigla/chat-kernel";

export function DateDivider({ mark, now }: { readonly mark: ChatTimeMark; readonly now: number }) {
  const { t, i18n } = useLingui();
  return (
    <div className="text-text-3 text-label pt-1 pb-4 text-center" data-testid="chat-date-divider">
      {chatTimeMarkLabel({
        iso: mark.iso,
        withDay: mark.withDay,
        now,
        locale: i18n.locale,
        todayLabel: t`Today`,
        yesterdayLabel: t`Yesterday`,
      })}
    </div>
  );
}
