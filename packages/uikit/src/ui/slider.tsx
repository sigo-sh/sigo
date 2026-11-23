"use client";

import * as React from "react";
import { Slider as SliderPrimitive } from "radix-ui";

import { cn } from "@sigla/uikit/lib/utils";

export interface SliderProps extends React.ComponentPropsWithoutRef<typeof SliderPrimitive.Root> {
  trackClassName?: string;
  trackExtra?: React.ReactNode;
  trackExtraClassName?: string;
  rootExtra?: React.ReactNode;
  rootExtraClassName?: string;
  rangeClassName?: string;
  thumbAriaLabel?: string;
  thumbAriaValueMin?: number;
  thumbAriaValueNow?: number;
  thumbAriaValueText?: string;
  thumbClassName?: string;
  valueSuffix?: string;
  thumbValueLabel?: string;
}

const Slider = React.forwardRef<React.ElementRef<typeof SliderPrimitive.Root>, SliderProps>(
  (
    {
      className,
      trackClassName,
      trackExtra,
      trackExtraClassName,
      rootExtra,
      rootExtraClassName,
      rangeClassName,
      thumbAriaLabel,
      thumbAriaValueMin,
      thumbAriaValueNow,
      thumbAriaValueText,
      thumbClassName,
      valueSuffix,
      thumbValueLabel,
      ...props
    },
    ref,
  ) => {
    return (
      <SliderPrimitive.Root
        ref={ref}
        data-slot="slider"
        className={cn(
          "group relative flex w-full touch-none items-center select-none data-disabled:cursor-not-allowed data-disabled:opacity-50",
          className,
        )}
        {...props}
      >
        {/* 轨道线只有 2px，拇指是绝对定位、不撑高 root——不补命中区的话 root 的可点击带就是那 2px
            （实测偏离轨道 ±5px 点击即落空）。用 Track 上的透明伪元素向上下各扩 7px（合计 16px = 拇指高）：
            Radix 的 pointerdown 监听在 root 上、按冒泡收事件，伪元素溢出 root 盒也算命中，且取值只用
            clientX，不改任何布局几何——两个杠杆滑块的容器内距 / 刻度标签位置都是按 2px root 调的。 */}
        <SliderPrimitive.Track
          data-slot="slider-track"
          className={cn(
            "bg-fill-2 relative h-0.5 w-full grow rounded-full before:absolute before:inset-x-0 before:-inset-y-[7px] before:content-['']",
            trackClassName,
          )}
        >
          <SliderPrimitive.Range
            data-slot="slider-range"
            className={cn("bg-primary absolute h-full rounded-full", rangeClassName)}
          />
          {trackExtra && (
            <div className={cn("absolute inset-0 overflow-visible", trackExtraClassName)}>
              {trackExtra}
            </div>
          )}
        </SliderPrimitive.Track>
        <SliderPrimitive.Thumb
          {...(thumbAriaLabel === undefined ? {} : { "aria-label": thumbAriaLabel })}
          {...(thumbAriaValueMin === undefined ? {} : { "aria-valuemin": thumbAriaValueMin })}
          {...(thumbAriaValueNow === undefined ? {} : { "aria-valuenow": thumbAriaValueNow })}
          {...(thumbAriaValueText === undefined ? {} : { "aria-valuetext": thumbAriaValueText })}
          data-slot="slider-thumb"
          data-slider-value={thumbValueLabel ?? `${props.value?.[0] ?? ""}${valueSuffix ?? ""}`}
          className={cn(
            // 基础样式: 16x16px，深色背景，2px 白色边框（中性色，不用品牌 primary）
            "border-foreground bg-background block size-4 cursor-pointer rounded-full border-2 -indent-96 transition-colors focus-visible:outline-hidden",
            // hover tooltip 样式: px-2 py-1, leading-[18px], text-xs
            "before:bg-tooltip before:text-tooltip-foreground before:rounded-control before:text-label relative before:absolute before:bottom-full before:left-1/2 before:hidden before:-translate-x-1/2 before:-translate-y-2 before:px-2 before:py-1 before:indent-0 before:leading-4.5 before:whitespace-nowrap before:content-[attr(data-slider-value)]",
            // 小三角箭头: border-8
            "after:border-t-tooltip after:absolute after:bottom-full after:left-1/2 after:hidden after:size-0 after:-translate-x-1/2 after:translate-y-1 after:border-8 after:border-solid after:border-transparent after:content-['']",
            // hover 显示 tooltip（disabled 时不显示）
            "group-data-disabled:pointer-events-none group-data-disabled:cursor-not-allowed",
            "group-not-data-disabled:hover:before:block group-not-data-disabled:hover:after:block",
            thumbClassName,
          )}
        />
        {rootExtra && <div className={cn("absolute inset-0", rootExtraClassName)}>{rootExtra}</div>}
      </SliderPrimitive.Root>
    );
  },
);
Slider.displayName = "Slider";

export { Slider };
