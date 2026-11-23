// 群发现面的短相对时间（SIGLA-2319，kit `MobileMarketGroupCard` / 稿 `mobile-search-groups`）：`now` / `2m` / `3h` / `3d`。
// 搜索行近 24h 无消息时拼成 `Active 3d ago`。时间取参数、不在 render 期读时钟。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

/** `iso` 到 `nowMs` 的短时长；不可解析 → `now`。 */
export function useShortAge(): (iso: string, nowMs: number) => string {
  const { t, i18n } = useLingui();
  return (iso, nowMs) => {
    const at = Date.parse(iso);
    const minutes = Number.isFinite(at) ? Math.max(0, Math.trunc((nowMs - at) / 60_000)) : 0;
    if (minutes < 1) return t({ message: "now", context: "relative-time" });
    if (minutes < 60)
      return i18n._(msg({ message: `${ph({ minutes })}m`, context: "relative-time" }));
    const hours = Math.trunc(minutes / 60);
    if (hours < 24) return i18n._(msg({ message: `${ph({ hours })}h`, context: "relative-time" }));
    return i18n._(
      msg({ message: `${ph({ days: Math.trunc(hours / 24) })}d`, context: "relative-time" }),
    );
  };
}
