/**
 * SeriesLine — 一条概率折线（morph 补间 + hover 时右半边褪色）。
 *
 * 褪色做法：整条线以 `DIMMED_OPACITY` 打底，再把**同一条 morph 后的 path** 用 clip 裁到十字线左侧
 * 叠一层全亮——官方 hover 时正是「左侧保色、右侧变灰」。非 hover 时只渲一层。
 */
import type { ReactElement } from "react";

import { DIMMED_OPACITY, LINE_WIDTH } from "./chartTheme";
import { usePathMorph } from "./usePathMorph";

interface SeriesLineProps {
  readonly d: string;
  readonly color: string;
  /** hover 中：右侧褪色、左侧经 clip 保色。null = 不 hover。 */
  readonly clipId: string | null;
}

export function SeriesLine({ d, color, clipId }: SeriesLineProps): ReactElement {
  const morphed = usePathMorph(d);

  return (
    <>
      <path
        d={morphed}
        fill="none"
        stroke={color}
        strokeWidth={LINE_WIDTH}
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity={clipId === null ? 1 : DIMMED_OPACITY}
        // e2e 靠它断言**曲线本身**存在（而非容器）——泛选择器会抓到装饰性 path，
        // 那正是「图静默画空而测试全绿」的温床。
        data-testid="probability-series-line"
      />
      {clipId !== null && (
        <path
          d={morphed}
          fill="none"
          stroke={color}
          strokeWidth={LINE_WIDTH}
          strokeLinecap="round"
          strokeLinejoin="round"
          clipPath={`url(#${clipId})`}
        />
      )}
    </>
  );
}
