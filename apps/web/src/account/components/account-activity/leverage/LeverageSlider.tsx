import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";

import { leverageSliderPercent } from "@sigla/perps/shell";
import { cn } from "@sigla/uikit/lib/utils";
import { Slider } from "@sigla/uikit/ui/slider";

interface LeverageSliderProps {
  value: number;
  maxLeverage: number;
  isDisabled: boolean;
  onChange: (value: number) => void;
}

interface LeverageMark {
  value: number;
  /** 刻度在轨道上的位置，0–100。 */
  position: number;
}

/**
 * 刻度四等分（0 / 25 / 50 / 75 / 100%），两端恒为 1x 与最大杠杆，中间刻度取该位置对应杠杆的整数
 * （.5 向下取整：50x 得 25x 不得 26x）。步数不足四段的小杠杆市场退化为逐档刻度。
 */
function createLeverageMarks(maxLeverage: number): LeverageMark[] {
  const span = maxLeverage - 1;
  if (span <= 0) return [{ value: 1, position: 0 }];
  if (span < 4) {
    return Array.from({ length: maxLeverage }, (_, index) => ({
      value: index + 1,
      position: leverageSliderPercent(index + 1, maxLeverage),
    }));
  }
  return [0, 1, 2, 3, 4].map((quarter) => ({
    value: Math.ceil(1 + (span * quarter) / 4 - 0.5),
    position: quarter * 25,
  }));
}

export function LeverageSlider({ value, maxLeverage, isDisabled, onChange }: LeverageSliderProps) {
  const { i18n } = useLingui();
  const marks = createLeverageMarks(maxLeverage);

  // 刻度点与标签容器两侧各缩进半个拇指（8px）：Radix 把拇指钳在轨道内，拇指圆心 = 8px + p% × (轨宽 − 16px)，
  // 缩进后 `left: p%` 恰好落在拇指圆心正下方，两端 1x / 最大杠杆的点与字才与拇指对齐。
  return (
    <Slider
      min={1}
      max={maxLeverage}
      step={1}
      value={[value]}
      disabled={isDisabled}
      aria-label={i18n._(msg`Adjust Leverage`)}
      valueSuffix="x"
      // h-6：root 高度即命中带（同 RatioSlider），轨道线仍居中
      className="h-6"
      trackExtraClassName="pointer-events-none inset-x-2 overflow-visible"
      trackExtra={
        <div className="relative size-full" aria-hidden="true">
          {marks.map((mark) => (
            <span
              key={mark.value}
              className={cn(
                "absolute top-1/2 size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full",
                mark.value <= value ? "bg-foreground" : "bg-fill",
              )}
              style={{ left: `${mark.position}%` }}
            />
          ))}
        </div>
      }
      // 稿:777：刻度标签行顶在滑杆 root（24px）顶下 28px，即轨道中线下 16px
      rootExtraClassName="pointer-events-none inset-x-2 top-7 overflow-visible"
      rootExtra={
        <div className="relative size-full" data-testid="leverage-marks">
          {marks.map((mark) => (
            // eslint-disable-next-line no-restricted-syntax -- 刻度标签绝对定位、宽度随文字。Button 最小档固定 h-6.5 和内距，命中盒会盖住滑杆；不新造尺寸
            <button
              key={mark.value}
              type="button"
              disabled={isDisabled}
              aria-pressed={mark.value === value}
              className={cn(
                "text-label pointer-events-auto absolute top-0 -translate-x-1/2 font-normal whitespace-nowrap transition-colors",
                mark.value <= value ? "text-foreground" : "text-muted-foreground",
                isDisabled ? "cursor-not-allowed" : "hover:text-foreground cursor-pointer",
              )}
              style={{ left: `${mark.position}%` }}
              onPointerDown={(event) => event.stopPropagation()}
              onPointerMove={(event) => event.stopPropagation()}
              onPointerUp={(event) => event.stopPropagation()}
              onClick={() => onChange(mark.value)}
            >
              {mark.value}
              {"x"}
            </button>
          ))}
        </div>
      }
      onValueChange={([nextValue]) => {
        if (nextValue !== undefined) onChange(nextValue);
      }}
    />
  );
}
