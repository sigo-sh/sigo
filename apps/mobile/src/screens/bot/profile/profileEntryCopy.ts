// 画像条目的展示文案（SIGLA-2024，稿 `mobile-bot-profile` / `mobile-bot-profile-sheet-entry`）：来源标签、来源行与时间。画像页与条目 sheet 共用。
import { useState } from "react";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { ProfileEntryView } from "@sigla/bot";
import { deviceTimeZone, relativeDay } from "@sigla/routines/shell";
import { formatChartDate, formatClockTime } from "@sigla/shared-kernel";

export interface ProfileEntryCopy {
  /** 标签：`Auto`（bot 按原话自动存）/ `Confirmed`（确认卡上点过）/ `You`（手写或改写过）。 */
  readonly tag: string;
  /** 列表行的副行：「Morning Brief · Today 10:14」/「Added by you · Oct 28」/「A deleted bot · Oct 12」。 */
  readonly meta: string;
  /** 条目 sheet 来源行的标题：「Saved automatically」/「Saved after you confirmed」/「Added by you」。 */
  readonly sourceTitle: string;
  /** 条目 sheet 来源行的副行：bot 写的 =「<bot> · 时间」，你写的 = 时间。 */
  readonly sourceSub: string;
}

export function useProfileEntryCopy(): (entry: ProfileEntryView) => ProfileEntryCopy {
  const { t, i18n } = useLingui();
  // 「今天」按打开时刻判一次
  const [now] = useState(Date.now);
  const timeOf = (iso: string): string => {
    const at = Date.parse(iso);
    if (!Number.isFinite(at)) return "";
    if (relativeDay(at, now, deviceTimeZone()).kind === "today") {
      const time = formatClockTime(at, i18n.locale);
      return i18n._(msg({ message: `Today ${ph({ time })}` }));
    }
    return formatChartDate(at, i18n.locale, { withTime: false });
  };
  return (entry) => {
    const when = timeOf(entry.updatedAt);
    const botLine = `${entry.sourceBotName ?? t`A deleted bot`} · ${when}`;
    switch (entry.source) {
      case "bot_auto":
        return {
          tag: t({ message: "Auto", context: "bot-profile-source" }),
          meta: botLine,
          sourceTitle: t`Saved automatically`,
          sourceSub: botLine,
        };
      case "bot_confirmed":
        return {
          tag: t({ message: "Confirmed", context: "bot-profile-source" }),
          meta: botLine,
          sourceTitle: t`Saved after you confirmed`,
          sourceSub: botLine,
        };
      case "user":
        return {
          tag: t({ message: "You", context: "bot-profile-source" }),
          meta: i18n._(msg({ message: `Added by you · ${ph({ when })}` })),
          sourceTitle: t`Added by you`,
          sourceSub: when,
        };
    }
  };
}
