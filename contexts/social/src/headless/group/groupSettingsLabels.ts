// 群设置的本地化标签（SIGLA-2333 / 2334；SIG-159 两壳合一）：处置原因、时长档（禁言 / 慢速）、角色、相对时刻。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { GroupRole } from "../../domain/social.types";

/** 处置 / 举报原因（照稿 6 个，首字母大写）。 */
export function useReasonLabel(): (reason: string) => string {
  const { t } = useLingui();
  return (reason) => {
    switch (reason) {
      case "spam":
        return t`Spam`;
      case "harassment":
        return t`Harassment`;
      case "scam":
        return t`Scam or fraud`;
      case "illegal":
        return t`Illegal content`;
      case "impersonation":
        return t`Impersonation or fake account`;
      case "automod":
        return t`Automated moderation`;
      default:
        return t`Something else`;
    }
  };
}

/** 秒数 → `10 minutes` / `1 hour` / `7 days`；0 = Off（禁言档与慢速档共用）。 */
export function useDurationLabel(): (seconds: number) => string {
  const { t, i18n } = useLingui();
  return (seconds) => {
    if (seconds <= 0) return t({ message: "Off", context: "toggle-state" });
    if (seconds % 86_400 === 0) {
      const days = seconds / 86_400;
      return days === 1
        ? t`1 day`
        : i18n._(msg({ message: `${ph({ days: i18n.number(days) })} days` }));
    }
    if (seconds % 3_600 === 0) {
      const hours = seconds / 3_600;
      return hours === 1
        ? t`1 hour`
        : i18n._(msg({ message: `${ph({ hours: i18n.number(hours) })} hours` }));
    }
    if (seconds % 60 === 0) {
      const minutes = seconds / 60;
      return minutes === 1
        ? t`1 minute`
        : i18n._(msg({ message: `${ph({ minutes: i18n.number(minutes) })} minutes` }));
    }
    return i18n._(msg({ message: `${ph({ seconds: i18n.number(seconds) })} seconds` }));
  };
}

export function useRoleLabel(): (role: GroupRole) => string {
  const { t } = useLingui();
  return (role) =>
    role === "owner"
      ? t`Owner`
      : role === "admin"
        ? t`Admin`
        : role === "moderator"
          ? t`Moderator`
          : t`Member`;
}

/** 相对时刻（`3m ago` / `2h ago` / 超过一天写日期 `Nov 10`）：举报卡、入群申请、Handled 行。 */
export function useAgoLabel(nowMs: number): (iso: string) => string {
  const { t, i18n } = useLingui();
  return (iso) => {
    const at = Date.parse(iso);
    if (!Number.isFinite(at)) return "";
    const minutes = Math.max(0, Math.trunc((nowMs - at) / 60_000));
    if (minutes < 1) return t`just now`;
    if (minutes < 60) return i18n._(msg({ message: `${ph({ minutes })}m ago` }));
    if (minutes < 1_440)
      return i18n._(msg({ message: `${ph({ hours: Math.trunc(minutes / 60) })}h ago` }));
    return i18n.date(new Date(at), { month: "short", day: "numeric" });
  };
}
