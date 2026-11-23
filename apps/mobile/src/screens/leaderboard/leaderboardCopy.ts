// Leaderboard 的枚举 → 文案（时间窗口 / 排序列）。词表取自 web `LeaderboardPage` / `LeaderboardTable`：
// 窗口标签带 `leaderboard-window` context、窗口相关列写成 `PNL ({windowLabel})`，与 web 同 msgid 共用译文。
// 枚举本身归 `@sigla/leaderboard/shell`。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type {
  LeaderboardSortKey,
  LeaderboardWindow,
  LeaderboardWindowLabel,
} from "@sigla/leaderboard";
import { getLeaderboardWindowLabel } from "@sigla/leaderboard/shell";

export function useLeaderboardWindowLabels(): Record<LeaderboardWindowLabel, string> {
  const { t } = useLingui();
  return {
    "24h": t({ message: "24h", context: "leaderboard-window" }),
    "7D": t({ message: "7D", context: "leaderboard-window" }),
    "30D": t({ message: "30D", context: "leaderboard-window" }),
    "All-time": t({ message: "All-time", context: "leaderboard-window" }),
  };
}

/** 排序列文案；PNL / ROI / Volume 随当前窗口带后缀（同 web 列头），Account Value 与窗口无关。 */
export function useLeaderboardSortLabels(
  timeWindow: LeaderboardWindow,
): Record<LeaderboardSortKey, string> {
  const { t, i18n } = useLingui();
  const windowLabel = useLeaderboardWindowLabels()[getLeaderboardWindowLabel(timeWindow)];
  return {
    accountValue: t`Account Value`,
    pnl: i18n._(msg({ message: `PNL (${ph({ windowLabel })})` })),
    roi: i18n._(msg({ message: `ROI (${ph({ windowLabel })})` })),
    volume: i18n._(msg({ message: `Volume (${ph({ windowLabel })})` })),
  };
}
