/**
 * stackLabels — 标签防重叠的纯像素布局（末端标签 / hover chip 共用）。
 *
 * 官方形态：多个读数挤在同一概率时（如 Ethiopia 三条腿都 <1%），标签逐个下压错开而非叠在一起。
 * 纯几何、无 JSX ⇒ 落 `.ts`（也避开 eslint-plugin-react `jsx-no-literals` 对 .tsx 里 for-of 的
 * null-deref 崩溃，同 eslint.config.mjs 已记录的上游 bug）。
 */
import { LABEL_MIN_GAP } from "./chartTheme";

/** 按 y 升序，逐个下压到至少相隔 `LABEL_MIN_GAP` 像素。 */
export function stackToAvoidOverlap<T extends { readonly y: number }>(
  entries: readonly T[],
): (T & { readonly placedY: number })[] {
  const sorted = [...entries].sort((a, b) => a.y - b.y);
  const placed: (T & { readonly placedY: number })[] = [];
  let previousY = Number.NEGATIVE_INFINITY;
  for (const entry of sorted) {
    const placedY = Math.max(entry.y, previousY + LABEL_MIN_GAP);
    placed.push({ ...entry, placedY });
    previousY = placedY;
  }
  return placed;
}
