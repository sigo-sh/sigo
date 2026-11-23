// 群发现面的短相对时间（SIGLA-2319，稿 `web-market-chat` / `web-command-groups`）：`now` / `8m` / `3h` / `4d`。
// ⌘K 群行近 24h 无消息时拼成 `Active 3d ago`。时间取参数、不在 render 期读时钟（React Compiler 纯渲染）。
import { useEffect, useState } from "react";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

/** 分钟级时钟：每 60 秒刷新一次 `nowMs`。 */
export function useMinuteNow(): number {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);
  return nowMs;
}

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
