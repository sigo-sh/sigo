import { cn } from "./lib/utils.ts";
import { Slider } from "./slider.tsx";

const MIN = 0;
const MAX = 100;

export interface RatioSliderProps {
  value: number;
  onChange: (value: number) => void;
  /** 轨道节点间隔，默认 25%。 */
  trackStep?: number;
  disabled?: boolean;
  /** 滑块读屏名；缺省 "Percentage"。 */
  ariaLabel?: string;
}

/**
 * 百分比滑块：连续拖动（step=1），轨道上按 `trackStep` 打节点圆点，已越过的高亮。
 * 不含下单 / 比例业务规则，`onChange` 只回传 0–100 的整数。
 */
function RatioSlider({
  value,
  onChange,
  trackStep = 25,
  disabled = false,
  ariaLabel = "Percentage",
}: RatioSliderProps) {
  const adjusted = Math.min(MAX, Math.max(MIN, value));
  const step = trackStep > 0 ? trackStep : 25;
  const marks = Array.from(
    { length: Math.floor((MAX - MIN) / step) + 1 },
    (_, i) => i * step + MIN,
  );

  return (
    <Slider
      // Radix root 的高度就是命中带；不设时只有轨道线的 2px，偏离轨道点击会落空。
      className="h-6"
      min={MIN}
      max={MAX}
      step={1}
      value={[adjusted]}
      valueSuffix="%"
      disabled={disabled}
      thumbAriaLabel={ariaLabel}
      onValueChange={(next) => {
        onChange(next[0] ?? MIN);
      }}
      trackExtraClassName="h-0.5 flex items-center justify-between"
      trackExtra={marks.map((mark) => (
        <span
          key={mark}
          className={cn(
            "h-1.5 w-1.5 rounded-capsule",
            adjusted >= mark ? "bg-fg" : "bg-fill-strong",
          )}
        />
      ))}
    />
  );
}

export { RatioSlider };
