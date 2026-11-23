/**
 * usePathMorph — 折线 `d` 字符串的新旧逐帧插值（d3-interpolate-path + rAF + easeOutQuad）。
 *
 * 这是**刻意绕过 `@visx/shape` 的 `<LinePath>`、改用 d3-shape 生成器自渲染 `<path>` 的唯一理由**：
 * 声明式组件不把中间态 `d` 交出来，morph 无从下手。
 *
 * 从「当前正渲染的 d」morph 到新 target（而非从上一个 target），故连续切档不会跳帧。
 * 首帧不动画（初值即 target）。rAF 是外部系统同步 → useEffect 是正解（非派生进 state）。
 */
import { useEffect, useRef, useState } from "react";
import { interpolatePath } from "d3-interpolate-path";

const MORPH_MS = 600;

export function usePathMorph(target: string): string {
  const [rendered, setRendered] = useState(target);
  /** 当前实际渲染出的 d——morph 的起点，随每帧推进。 */
  const currentRef = useRef(target);

  useEffect(() => {
    const from = currentRef.current;
    if (from === target) return;

    const interpolate = interpolatePath(from, target);
    const start = performance.now();
    let raf = 0;

    const step = (now: number): void => {
      const t = Math.min(1, (now - start) / MORPH_MS);
      const eased = 1 - (1 - t) * (1 - t); // easeOutQuad
      const d = interpolate(eased);
      currentRef.current = d;
      setRendered(d);
      if (t < 1) {
        raf = requestAnimationFrame(step);
      } else {
        currentRef.current = target;
        setRendered(target);
      }
    };

    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target]);

  return rendered;
}
