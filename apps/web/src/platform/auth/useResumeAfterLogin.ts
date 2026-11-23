import { useEffect, useRef } from "react";

/**
 * 登录门拦下的动作「登录后补执行」：点击时先 `arm()`（登录成功回调里调），等外部异步状态（用户会话 / 资料 /
 * 列表）到齐 `ready` 再执行 `run` 一次。登录成功那一刻这些状态还没到，补执行只能等它们——这是 effect 的正当用途。
 * 意图放 ref（记号，不驱动渲染）；取走即清，不会补执行两次。
 */
export function useResumeAfterLogin(ready: boolean, run: () => void): { readonly arm: () => void } {
  const armed = useRef(false);
  useEffect(() => {
    if (!armed.current || !ready) return;
    armed.current = false;
    run();
  }, [ready, run]);
  return {
    arm: () => {
      armed.current = true;
    },
  };
}
