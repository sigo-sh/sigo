/**
 * useElementSize —— 用 ResizeObserver 量元素尺寸（替代 ahooks `useSize`，保持包零外部 UI 依赖）。
 * 返回 `{ width, height }`；首次 observe 即回填，元素未挂载 / 无 ResizeObserver 时为 undefined。
 */
import { useEffect, useState, type RefObject } from "react";

export interface ElementSize {
  readonly width: number;
  readonly height: number;
}

export function useElementSize(ref: RefObject<HTMLElement | null>): ElementSize | undefined {
  const [size, setSize] = useState<ElementSize>();

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const { width, height } = entry.contentRect;
      setSize({ width, height });
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
    };
  }, [ref]);

  return size;
}
