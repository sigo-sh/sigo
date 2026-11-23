import { useEffect, useRef, type RefObject } from "react";

/**
 * 原生 sheet body 本次呈现是否仍在场（在 body 根上调用，内层分支重挂不能被误当成 sheet 已关）。
 * 用例：签名 / 确认这类长请求的结果回来时分流。签名 / 确认期间用户可以下拉关掉 sheet，结果回来时据此分流：
 * 仍在场 ⇒ 内联呈现 + 请持有者关闭；已离场 ⇒ 只剩 toast 能告诉用户，且绝不能再去关「随后打开的那一只」。
 *
 * 依据：原生 sheet 懒挂载 body、关闭完成即卸载，每次呈现重新挂载（ADR-0233）——「这一份 body 卸载过」
 * 恰好等于「这一次呈现已关」，比读全局 sheet idle 信号更准（别的 sheet 还开着时 idle 不会来）。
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
