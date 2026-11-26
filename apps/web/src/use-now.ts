import { useEffect, useState } from "react";

/** 每 30 秒走一次的当前时间：Inbox 行和等你回复条里的「N 分钟」随它刷新。 */
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}
