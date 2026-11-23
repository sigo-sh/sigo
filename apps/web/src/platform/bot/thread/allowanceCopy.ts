// 额度耗尽卡与锁住的输入框共用的文案（ADR-0239 §9）：重置时刻按本地 HH:mm 显示。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

/** 重置时刻 → 本地 HH:mm；不知道时刻时 null。传入确定的时刻（`string`）时返回值也确定。 */
export function useResetTime(): {
  (resetsAt: string): string;
  (resetsAt: string | null): string | null;
} {
  const { i18n } = useLingui();
  function resetTime(resetsAt: string): string;
  function resetTime(resetsAt: string | null): string | null;
  function resetTime(resetsAt: string | null): string | null {
    return resetsAt === null
      ? null
      : i18n.date(new Date(resetsAt), { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  }
  return resetTime;
}

/** 锁住的输入框占位：「Chat resumes at 08:00」。 */
export function useChatResumesPlaceholder(): (resetsAt: string | null) => string {
  const { t, i18n } = useLingui();
  const resetTime = useResetTime();
  return (resetsAt) => {
    const time = resetTime(resetsAt);
    return time === null
      ? t`Chat resumes after your usage resets`
      : i18n._(msg({ message: `Chat resumes at ${ph({ time })}` }));
  };
}
