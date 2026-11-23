import type { JSX } from "react";

import { cn } from "@sigla/uikit/lib/utils";
import { Slider } from "@sigla/uikit/ui/slider";

const MIN_PERCENT = 0;

function clampPercent(value: number, max: number): number {
  if (!Number.isFinite(value)) return MIN_PERCENT;
  return Math.min(max, Math.max(MIN_PERCENT, value));
}

export function PositionTpslPercentSlider({
  value,
  max,
  trackStep,
  ariaLabel,
  testid,
  onChange,
}: {
  readonly value: number;
  readonly max: number;
  readonly trackStep: number;
  readonly ariaLabel: string;
  readonly testid: string;
  readonly onChange: (value: number) => void;
}): JSX.Element {
  const adjusted = clampPercent(value, max);
  const marks = Array.from({ length: max / trackStep + 1 }, (_, index) => index * trackStep);

  return (
    <Slider
      // h-6：Radix root 的高度就是命中带（同 RatioSlider），24px 行、轨道线居中（稿 slider h-6）。
      className="h-6"
      aria-label={ariaLabel}
      data-testid={testid}
      min={MIN_PERCENT}
      max={max}
      step={1}
      value={[adjusted]}
      valueSuffix="%"
      trackClassName="mx-2"
      rangeClassName=""
      trackExtraClassName="h-0.5 flex items-center justify-between"
      trackExtra={marks.map((mark) => (
        <span
          key={mark}
          aria-hidden="true"
          data-position-tpsl-slider-mark={mark}
          className={cn("h-1.5 w-1.5 rounded-full", adjusted >= mark ? "bg-foreground" : "bg-fill")}
        />
      ))}
      thumbClassName=""
      onValueChange={(values) => {
        onChange(values[0] ?? MIN_PERCENT);
      }}
    />
  );
}
