import * as React from "react";
import { Switch as SwitchPrimitive } from "radix-ui";

import { cn } from "@sigla/uikit/lib/utils";

const sizeMap = {
  sm: {
    track: "h-[18px] w-8",
    thumb: "size-3.5 data-[state=checked]:translate-x-3.5",
  },
  md: {
    track: "h-5 w-9",
    thumb: "size-4 data-[state=checked]:translate-x-4",
  },
} as const;

type SwitchBaseProps = Omit<
  React.ComponentPropsWithoutRef<typeof SwitchPrimitive.Root>,
  "children"
>;

type DefaultSwitchProps = SwitchBaseProps & {
  variant?: "default";
  size?: "sm" | "md";
  label?: string;
  description?: string;
  options?: never;
};

type SegmentedSwitchProps = SwitchBaseProps & {
  variant: "segmented";
  options: [string, string];
  size?: never;
  label?: never;
  description?: never;
};

type SwitchProps = DefaultSwitchProps | SegmentedSwitchProps;

const Switch = React.forwardRef<React.ElementRef<typeof SwitchPrimitive.Root>, SwitchProps>(
  (props, ref) => {
    const { variant = "default", className, id, ...rest } = props;
    // Hook 必须在所有 early return 之前调用（Rules of Hooks）；
    // segmented variant 不会使用该 id，多分配一个未用字符串无副作用
    const generatedId = React.useId();

    if (variant === "segmented") {
      const { options, ...switchProps } = rest as Omit<
        SegmentedSwitchProps,
        "variant" | "className" | "id"
      >;
      return (
        <SwitchPrimitive.Root
          ref={ref}
          id={id}
          data-slot="switch"
          data-variant="segmented"
          className={cn(
            "group bg-fill rounded-control inline-flex h-5 w-10 shrink-0 cursor-pointer items-center p-0.5 transition-colors outline-none",
            "disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50",
            className,
          )}
          {...switchProps}
        >
          {/* 左侧选项：unchecked 时高亮 */}
          <span
            className="group-data-[state=checked]:text-foreground group-data-[state=unchecked]:bg-primary group-data-[state=unchecked]:text-primary-foreground rounded-control text-label flex h-4 w-[18px] items-center justify-center transition-colors duration-200"
            aria-hidden
          >
            {options[0]}
          </span>
          {/* 右侧选项：checked 时高亮 */}
          <span
            className="group-data-[state=checked]:bg-primary group-data-[state=checked]:text-primary-foreground group-data-[state=unchecked]:text-foreground rounded-control text-caption flex h-4 w-[18px] items-center justify-center transition-colors duration-200"
            aria-hidden
          >
            {options[1]}
          </span>
          {/* Radix 需要 Thumb 子元素 */}
          <SwitchPrimitive.Thumb className="hidden" />
        </SwitchPrimitive.Root>
      );
    }

    // variant="default"
    const {
      size = "sm",
      label,
      description,
      ...switchProps
    } = rest as Omit<DefaultSwitchProps, "variant" | "className" | "id">;
    const switchId = id || generatedId;
    const { track, thumb } = sizeMap[size];

    const switchEl = (
      <SwitchPrimitive.Root
        ref={ref}
        id={switchId}
        data-slot="switch"
        className={cn(
          "peer inline-flex shrink-0 cursor-pointer items-center rounded-full p-0.5 transition-colors duration-200 outline-none",
          // 开 = --primary（经 --switch-track-on），关 = 半透明轨。滑块在开态改 primary-foreground，暗色近白轨上才看得见。
          "bg-switch-track-off",
          "focus-visible:ring-ring focus-visible:ring-4",
          "data-[state=checked]:bg-switch-track-on",
          "disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50",
          track,
          !label && className,
        )}
        {...switchProps}
      >
        <SwitchPrimitive.Thumb
          data-slot="switch-thumb"
          className={cn(
            "bg-switch-thumb-off data-[state=checked]:bg-primary-foreground pointer-events-none block rounded-full transition-transform duration-200 data-[state=unchecked]:translate-x-0",
            thumb,
          )}
        />
      </SwitchPrimitive.Root>
    );

    if (!label) return switchEl;

    return (
      <div className={cn("inline-flex items-start gap-2", className)}>
        {switchEl}
        <div className="flex flex-col">
          <label
            htmlFor={switchId}
            className={cn(
              "text-foreground cursor-pointer font-medium",
              size === "sm" ? "text-label leading-[18px]" : "text-body leading-[22px]",
            )}
          >
            {label}
          </label>
          {description && (
            <span
              className={cn(
                "text-muted-foreground",
                size === "sm" ? "text-label leading-[18px]" : "text-body leading-[22px]",
              )}
            >
              {description}
            </span>
          )}
        </div>
      </div>
    );
  },
);
Switch.displayName = "Switch";

export { Switch };
export type { SwitchProps };
