import { useEffect, useState } from "react";

/**
 * Outcome 交易页 header 结算倒计时的每秒时钟。`enabled=false`（该市场没有结算时刻）时不起定时器。
 *
 * 时钟只读在 state/effect 里 ⇒ render 期是纯的；别在组件里直读 `Date.now()`，
 * impure call 会让组件掉出 React Compiler 的自动记忆化。
 */
export function useNowMs(enabled: boolean): number {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (!enabled) return undefined;
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [enabled]);
  return nowMs;
}
