import { useEffect, useState } from "react";

/**
 * 每 `intervalMs` 推进一次的"现在"。
 *
 * 存在的理由是纯度：`Date.now()` 在渲染期直接调是 impure（react-hooks/purity），
 * 而 Withdraw 的存入锁定期判定必须随时间自己失效 —— 只能靠 state 推进。
 */
export function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);

  return now;
}
