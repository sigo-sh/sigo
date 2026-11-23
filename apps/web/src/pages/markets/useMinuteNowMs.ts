import { useEffect, useState } from "react";

/**
 * Markets Outcome 网格的分钟级墙钟：结算倒计时 / 「即将到期」排序 / 到期判定只需分钟粒度，
 * 不必为整屏卡片每秒重算投影。`enabled=false`（当前没有带 `settlesAt` 的市场）时不起定时器。
 *
 * 时钟只读在 state/effect 里 ⇒ render 期是纯的；别在组件里直读 `Date.now()`，
 * impure call 会让组件掉出 React Compiler 的自动记忆化。
 */
export function useMinuteNowMs(enabled: boolean): number {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (!enabled) return undefined;
    const id = setInterval(() => setNowMs(Date.now()), 60_000);
    return () => clearInterval(id);
  }, [enabled]);
  return nowMs;
}
