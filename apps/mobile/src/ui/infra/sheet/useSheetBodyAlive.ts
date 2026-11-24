import { useEffect, useRef, type RefObject } from "react";

/**
 * 原生 sheet body 本次呈现是否仍在场（在 body 根上调用，内层分支重挂不能被误当成 sheet 已关）。
 * 原生 sheet 懒挂载 body、关闭完成即卸载，每次呈现重新挂载——「这一份 body 卸载过」等于「这一次呈现已关」。
 * 返回 ref 本身：在异步回调里读 `.current`。
 */
export function useSheetBodyAlive(): RefObject<boolean> {
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  return alive;
}
