// 操作时限的低频时钟（SIG-256）：`actionsOf` 在渲染期调用，编辑窗口不能在那里读 `Date.now()`（React 规则），
// 由壳挂这只钟、每 30 秒走一次；窗口边界最多晚 30 秒收起编辑入口。
import { useEffect, useState } from "react";

const ACTION_CLOCK_MS = 30_000;

export function useChatActionClock(): number {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), ACTION_CLOCK_MS);
    return () => clearInterval(timer);
  }, []);
  return nowMs;
}
