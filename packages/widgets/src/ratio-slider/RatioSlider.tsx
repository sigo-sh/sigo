/**
 * `RatioSlider` —— 下单数量百分比滑块。连续拖动（step=1），轨道上按 trackStep(25%) 打节点圆点
 * （已越过的高亮）；拖动时 thumb 顶部气泡显示百分比。
 */
import type { JSX } from "react";

import { cn } from "@sigla/uikit/lib/utils";
import { Slider } from "@sigla/uikit/ui/slider";

const MIN = 0;
const MAX = 100;

export function RatioSlider({
  value,
  onChange,
  trackStep = 25,
  disabled = false,
}: {
  value: number;
  onChange: (v: number) => void;
  trackStep?: number;
  /** 依赖数据非 fresh（ADR-0324 决定 7）时置灰并停交互；视觉走 `ui/slider` 现有 disabled 态。 */
  disabled?: boolean;
}): JSX.Element {
  const adj = Math.min(MAX, Math.max(MIN, value));
  const marks = Array.from({ length: (MAX - MIN) / trackStep + 1 }, (_, i) => i * trackStep + MIN);

  return (
    <Slider
      // h-6：Radix root 的高度就是命中带——不设时它只有轨道线的 2px（thumb 是绝对定位溢出的），
      // 实测偏离轨道 ±5px 点击即落空。24px 与同行的 % 小框（26px）齐高，轨道线仍居中。
      className="h-6"
      min={MIN}
      max={MAX}
      step={1}
      value={[adj]}
      valueSuffix="%"
      disabled={disabled}
      onValueChange={(arr) => {
        onChange(arr[0] ?? MIN);
      }}
      rangeClassName=""
      trackExtraClassName="h-0.5 flex items-center justify-between"
      trackExtra={marks.map((m) => (
        <span
          key={m}
          className={cn("h-1.5 w-1.5 rounded-full", adj >= m ? "bg-foreground" : "bg-fill")}
        />
      ))}
      thumbClassName=""
    />
  );
}
