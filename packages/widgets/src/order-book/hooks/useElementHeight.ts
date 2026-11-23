import { useEffect, useState } from "react";

interface UseElementHeightResult {
  /**
   * callback ref——**不能换回 `useRef`**：调用方在 Tab / Stacked / Large 之间切换时不会重挂
   * 组件，只是把 ref 挂到另一棵子树上。`useRef` + `[]` 依赖的 effect 只在挂载那一帧读一次
   * `current`，于是「首帧是 Tab」的会话永远建不出 observer（档数恒回落 fallback），
   * 「Tab 往返过一次」的会话则把 observer 留在已卸载的旧节点上，高度就此冻住。
   */
  readonly elementRef: (element: HTMLDivElement | null) => void;
  readonly height: number | undefined;
}

/** 订阅面板实际高度；SSR 与不支持 ResizeObserver 的环境保留调用方 fallback。 */
export function useElementHeight(): UseElementHeightResult {
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  const [height, setHeight] = useState<number>();

  useEffect(() => {
    if (element === null || typeof ResizeObserver === "undefined") return;

    const observer = new ResizeObserver(([entry]) => {
      if (entry === undefined) return;
      const nextHeight = entry.contentRect.height;
      setHeight((currentHeight) => (currentHeight === nextHeight ? currentHeight : nextHeight));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);

  return { elementRef: setElement, height };
}
