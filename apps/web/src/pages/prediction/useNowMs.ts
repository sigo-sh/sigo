import { useEffect, useState } from "react";

/**
 * useNowMs — 每秒一跳的客户端时钟（prediction 面**唯一**的那一份 ticker）。
 *
 * 四个消费者：`useCountdown`（倒计时字符串）、`detail/InstanceStrip`（live 红点落在哪一格，PRD B7）、
 * `browse/card/GameCard`（比赛开打/打完时 footer 从开赛时间翻成 live 标记）与 Activity 相对时间。
 * 抽出来是因为 B7 明写「壳用**既有**倒计时逐秒派生」——那条要的是「同一份 tick」，
 * 而 `useCountdown` 的返回值是格式化后的字符串，派生不出「谁是 Live instance」⇒ 共用的是这一层。
 *
 * 🔴 时钟只读在 state/effect 里 ⇒ **render 期是纯的**。别在组件里改回 `Date.now()` 直读：
 * impure call 会让整个组件掉出 React Compiler 的自动记忆化，而详情页这些组件随价格 feed 每秒重渲。
 */
export function useNowMs(): number {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  return nowMs;
}
