/**
 * useWriteConfirmationHost —— 写动作确认框的**宿主状态**（account headless，ADR-0108 决策 6）。
 *
 * 决策（要不要确认）在 `useTradingWriteAction.run()` 里；本 hook 只持有「现在摆着哪一份待确认载荷」，
 * 并把用户的确认 / 取消回接成 `request()` 那个 Promise。渲染与文案全归壳——内核 toast-free、零 JSX。
 *
 * 壳每个 surface 挂一个：`pending` 非空即渲染自己的弹窗，按钮态读 action 的 `isPending`。
 * 提交完成后由壳按结果决定 `close()`（三态语义归各 context，不下沉到这里）。
 */
import { useCallback, useEffect, useRef, useState } from "react";

export interface WriteConfirmationHost<TPayload> {
  /** 当前待确认载荷；null = 没开窗。 */
  readonly pending: TPayload | null;
  /** 开窗并等待用户表态；resolve(true) = 确认，resolve(false) = 取消 / 被新的请求顶替。 */
  readonly request: (payload: TPayload) => Promise<boolean>;
  /** 用户确认：放行 `run()` 继续提交，窗**不关**（承载提交进度）。 */
  readonly confirm: () => void;
  /** 用户取消：作废本次写意图并关窗。 */
  readonly cancel: () => void;
  /** 提交落地后由壳按结果关窗。 */
  readonly close: () => void;
}

export function useWriteConfirmationHost<TPayload>(): WriteConfirmationHost<TPayload> {
  const [pending, setPending] = useState<TPayload | null>(null);
  const settle = useRef<((confirmed: boolean) => void) | null>(null);

  const resolve = useCallback((confirmed: boolean): void => {
    const pendingResolve = settle.current;
    settle.current = null;
    pendingResolve?.(confirmed);
  }, []);

  useEffect(() => () => resolve(false), [resolve]);

  const request = useCallback(
    (payload: TPayload): Promise<boolean> => {
      // 前一份还没表态就被顶替 ⇒ 按取消结掉，绝不让两个 run() 同时等在同一个窗上。
      resolve(false);
      setPending(payload);
      return new Promise<boolean>((done) => {
        settle.current = done;
      });
    },
    [resolve],
  );

  const confirm = useCallback(() => {
    resolve(true);
  }, [resolve]);

  const cancel = useCallback(() => {
    resolve(false);
    setPending(null);
  }, [resolve]);

  const close = useCallback(() => {
    resolve(false);
    setPending(null);
  }, [resolve]);

  return { pending, request, confirm, cancel, close };
}
