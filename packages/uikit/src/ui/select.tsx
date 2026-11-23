"use client";

import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { CheckIcon, ChevronDownIcon, ChevronUpIcon } from "lucide-react";
import { Select as SelectPrimitive } from "radix-ui";

import { useIsMobile } from "@sigla/uikit/hooks/use-mobile";
import {
  OVERLAY_ANIMATION_CLASS,
  OVERLAY_CHECK_ICON_CLASS,
  OVERLAY_CHECK_ITEM_CLASS,
  OVERLAY_CHECK_SLOT_CLASS,
  OVERLAY_ITEM_CLASS,
  OVERLAY_LABEL_CLASS,
  OVERLAY_SEPARATOR_CLASS,
  overlayContentVariants,
} from "@sigla/uikit/lib/overlay-shell";
import { cn } from "@sigla/uikit/lib/utils";
import { usePortalContainer } from "@sigla/uikit/ui/portal-container";

type SelectOption = {
  value: string;
  label: React.ReactNode;
  displayLabel?: React.ReactNode;
  disabled?: boolean;
};

type SelectChangeEvent = {
  target: {
    value: string;
  };
};

type SelectContentProps = React.ComponentProps<typeof SelectPrimitive.Content> & {
  viewportClassName?: string;
  disableMobileSheet?: boolean;
  disableScroll?: boolean;
};

type SelectProps = Omit<React.ComponentProps<typeof SelectPrimitive.Root>, "onValueChange"> & {
  onValueChange?: React.ComponentProps<typeof SelectPrimitive.Root>["onValueChange"];
  options?: SelectOption[];
  onChange?: (event: SelectChangeEvent) => void;
  hasError?: boolean;
  className?: string;
  selectContentClassName?: string;
  selectItemClassName?: string;
  contentProps?: SelectContentProps;
  triggerEvent?: string;
  placeholder?: string;
  label?: React.ReactNode;
};

function Select({
  children,
  options,
  onValueChange,
  onChange,
  open,
  onOpenChange,
  value,
  hasError,
  className,
  selectContentClassName,
  selectItemClassName,
  contentProps,
  triggerEvent,
  placeholder,
  label: _label,
  ...props
}: SelectProps) {
  const [internalOpen, setInternalOpen] = React.useState(false);
  const closeTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasOptions = Array.isArray(options);
  const openControlled = open !== undefined;
  const hoverTrigger = triggerEvent === "mouseenter";

  const clearCloseTimer = React.useCallback(() => {
    if (!closeTimerRef.current) {
      return;
    }
    clearTimeout(closeTimerRef.current);
    closeTimerRef.current = null;
  }, []);

  React.useEffect(() => {
    return () => {
      clearCloseTimer();
    };
  }, [clearCloseTimer]);

  const handleOpenChange = React.useCallback(
    (nextOpen: boolean) => {
      if (!openControlled) {
        setInternalOpen(nextOpen);
      }
      onOpenChange?.(nextOpen);
    },
    [openControlled, onOpenChange],
  );

  const handleValueChange = React.useCallback(
    (nextValue: string) => {
      onValueChange?.(nextValue);
      onChange?.({
        target: {
          value: nextValue,
        },
      });
    },
    [onChange, onValueChange],
  );

  if (!hasOptions) {
    return (
      <SelectPrimitive.Root
        data-slot="select"
        {...(open !== undefined && { open })}
        {...(onOpenChange !== undefined && { onOpenChange })}
        {...(value !== undefined && { value })}
        onValueChange={handleValueChange}
        {...props}
      >
        {children}
      </SelectPrimitive.Root>
    );
  }

  let resolvedOpen = open;
  if (!openControlled) {
    resolvedOpen = internalOpen;
  }

  const triggerHoverProps: React.ComponentProps<typeof SelectPrimitive.Trigger> = {};
  const contentHoverProps: React.ComponentProps<typeof SelectPrimitive.Content> = {};

  if (hoverTrigger) {
    triggerHoverProps.onMouseEnter = () => {
      clearCloseTimer();
      if (resolvedOpen) {
        return;
      }
      handleOpenChange(true);
    };
    triggerHoverProps.onMouseMove = () => {
      clearCloseTimer();
    };
    triggerHoverProps.onMouseLeave = () => {
      clearCloseTimer();
      closeTimerRef.current = setTimeout(() => {
        handleOpenChange(false);
      }, 1000);
    };
    contentHoverProps.onMouseEnter = () => {
      clearCloseTimer();
    };
    contentHoverProps.onMouseMove = () => {
      clearCloseTimer();
    };
    contentHoverProps.onMouseLeave = () => {
      clearCloseTimer();
      closeTimerRef.current = setTimeout(() => {
        handleOpenChange(false);
      }, 200);
    };
  }

  const selectedOption = options?.find((option) => option.value === value);
  let selectedLabel: React.ReactNode;
  if (selectedOption) {
    selectedLabel = selectedOption.label;
    if (selectedOption.displayLabel !== undefined) {
      selectedLabel = selectedOption.displayLabel;
    }
  }

  let errorState = "";
  if (hasError) {
    errorState = "on";
  }

  let resolvedContentProps: SelectContentProps = {
    disableMobileSheet: true,
  };
  if (contentProps) {
    resolvedContentProps = {
      ...resolvedContentProps,
      ...contentProps,
    };
  }
  const {
    className: contentPropsClassName,
    viewportClassName,
    ...restContentProps
  } = resolvedContentProps;

  return (
    <SelectPrimitive.Root
      data-slot="select"
      {...(resolvedOpen !== undefined && { open: resolvedOpen })}
      onOpenChange={handleOpenChange}
      {...(value !== undefined && { value })}
      onValueChange={handleValueChange}
      {...props}
    >
      <SelectTrigger data-error={errorState} className={className} {...triggerHoverProps}>
        <SelectValue placeholder={placeholder}>{selectedLabel}</SelectValue>
      </SelectTrigger>
      <SelectContent
        className={cn(selectContentClassName, contentPropsClassName)}
        {...(viewportClassName !== undefined && { viewportClassName })}
        {...contentHoverProps}
        {...restContentProps}
      >
        {options?.map((option) => (
          <SelectItem
            key={option.value}
            value={option.value}
            {...(option.disabled !== undefined && { disabled: option.disabled })}
            {...(selectItemClassName !== undefined && { className: selectItemClassName })}
          >
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </SelectPrimitive.Root>
  );
}

function SelectGroup({ className, ...props }: React.ComponentProps<typeof SelectPrimitive.Group>) {
  return (
    <SelectPrimitive.Group
      data-slot="select-group"
      /* 内距归 Content（overlayContentVariants 的 p-1.5），group 不再各自补一层 */
      className={cn("scroll-my-1", className)}
      {...props}
    />
  );
}

function SelectValue({ ...props }: React.ComponentProps<typeof SelectPrimitive.Value>) {
  return <SelectPrimitive.Value data-slot="select-value" {...props} />;
}

const selectTriggerVariants = cva(
  "data-[placeholder]:text-muted-foreground text-foreground focus-visible:ring-4 focus-visible:ring-ring/50 gap-1.5 py-2 px-2 text-body transition-colors select-none outline-none cursor-pointer data-[size=default]:h-10 data-[size=sm]:h-7 data-[size=sm]:rounded-control *:data-[slot=select-value]:gap-1.5 [&_svg:not([class*='size-'])]:size-4 flex w-full items-center justify-between whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-50 *:data-[slot=select-value]:line-clamp-1 *:data-[slot=select-value]:flex *:data-[slot=select-value]:items-center [&_svg]:pointer-events-none [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        unstyled: ["bg-transparent rounded-container", "hover:bg-fill"],
        bordered: [
          "bg-transparent border border-input rounded-container px-3 py-[9px]",
          "hover:bg-card",
        ],
        filled: ["bg-fill-2 rounded-container px-3", "hover:bg-fill"],
      },
    },
    defaultVariants: {
      variant: "unstyled",
    },
  },
);

function SelectTrigger({
  className,
  variant,
  size = "none",
  hideIcon = false,
  children,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Trigger> &
  VariantProps<typeof selectTriggerVariants> & {
    // "none"(默认)禁用所有 size 相关基类(h-10/h-7/rounded),由调用方的 className 控制尺寸
    // "default" / "sm" 走 uikit 开箱即用的 40px / 28px 高度
    size?: "sm" | "default" | "none";
    hideIcon?: boolean;
  }) {
  return (
    <SelectPrimitive.Trigger
      data-slot="select-trigger"
      data-size={size}
      className={cn(selectTriggerVariants({ variant }), className)}
      {...props}
    >
      {children}
      {!hideIcon && (
        <SelectPrimitive.Icon asChild>
          <ChevronDownIcon className="text-muted-foreground pointer-events-none size-4" />
        </SelectPrimitive.Icon>
      )}
    </SelectPrimitive.Trigger>
  );
}

function SelectContent({
  className,
  children,
  position: positionProp = "popper",
  align = "center",
  sideOffset = 4,
  viewportClassName,
  disableMobileSheet = false,
  disableScroll = false,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Content> & {
  viewportClassName?: string;
  disableMobileSheet?: boolean;
  disableScroll?: boolean;
}) {
  const isMobile = useIsMobile();
  // 移动端默认切换 item-aligned 模式用 CSS 控制定位;disableMobileSheet=true 时保留桌面端 popper 行为
  const useMobileSheet = isMobile && !disableMobileSheet;
  const position = useMobileSheet ? "item-aligned" : positionProp;

  const defaultContainer = usePortalContainer();
  return (
    <SelectPrimitive.Portal container={defaultContainer}>
      <SelectPrimitive.Content
        data-slot="select-content"
        className={cn(
          overlayContentVariants(),
          // Select 行高亮贴边直角（不同于 dropdown 等浮层的内缩圆角块）：横向内距归零，纵向保留 p-1.5
          "relative overflow-x-hidden overflow-y-auto px-0 duration-100",
          // 移动端：底部弹出，从下到上动画（贴底 → 只留上圆角）
          useMobileSheet &&
            "data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:slide-out-to-bottom data-[state=open]:slide-in-from-bottom rounded-t-surface fixed inset-x-0 top-auto bottom-0 max-h-[70vh] w-full rounded-b-none",
          // 桌面端 / 禁用移动端 sheet：保持原有 popper 行为
          !useMobileSheet &&
            cn(
              OVERLAY_ANIMATION_CLASS,
              "max-h-(--radix-select-content-available-height) min-w-32 origin-(--radix-select-content-transform-origin)",
              // 最小宽度卡在 Content（border-box）而非 Viewport：Viewport 在内距与边框之内，卡它会横向溢出被裁
              position === "popper" && "min-w-(--radix-select-trigger-width)",
            ),
          className,
        )}
        position={position}
        align={align}
        sideOffset={sideOffset}
        {...props}
      >
        {!useMobileSheet && !disableScroll && <SelectScrollUpButton />}
        <SelectPrimitive.Viewport
          data-position={position}
          className={cn(
            // 内距归 Content（overlayContentVariants 的 p-1.5），viewport 再给一层就是双重内距
            position === "popper" && "h-(--radix-select-trigger-height) w-full scroll-my-1",
            viewportClassName,
          )}
        >
          {children}
        </SelectPrimitive.Viewport>
        {!useMobileSheet && !disableScroll && <SelectScrollDownButton />}
      </SelectPrimitive.Content>
    </SelectPrimitive.Portal>
  );
}

function SelectLabel({ className, ...props }: React.ComponentProps<typeof SelectPrimitive.Label>) {
  return (
    <SelectPrimitive.Label
      data-slot="select-label"
      className={cn(OVERLAY_LABEL_CLASS, "text-muted-foreground text-label", className)}
      {...props}
    />
  );
}

function SelectItem({
  className,
  children,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Item>) {
  return (
    <SelectPrimitive.Item
      data-slot="select-item"
      className={cn(
        OVERLAY_ITEM_CLASS,
        OVERLAY_CHECK_ITEM_CLASS,
        // 直角：行贴 Content 内壁，圆角会在两侧露出面色缺口
        "w-full rounded-none [&_svg:not([class*='size-'])]:size-4 *:[span]:last:flex *:[span]:last:w-full *:[span]:last:items-center *:[span]:last:gap-2",
        className,
      )}
      {...props}
    >
      <span data-slot="select-indicator" className={OVERLAY_CHECK_SLOT_CLASS}>
        <SelectPrimitive.ItemIndicator>
          <CheckIcon className={OVERLAY_CHECK_ICON_CLASS} />
        </SelectPrimitive.ItemIndicator>
      </span>
      <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
    </SelectPrimitive.Item>
  );
}

function SelectSeparator({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Separator>) {
  return (
    <SelectPrimitive.Separator
      data-slot="select-separator"
      // Content 横向内距已归零，抵消用的 -mx-1.5 反而会顶出内壁
      className={cn(OVERLAY_SEPARATOR_CLASS, "pointer-events-none mx-0", className)}
      {...props}
    />
  );
}

function SelectScrollUpButton({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.ScrollUpButton>) {
  return (
    <SelectPrimitive.ScrollUpButton
      data-slot="select-scroll-up-button"
      className={cn(
        "bg-popover z-10 flex cursor-default items-center justify-center py-1 [&_svg:not([class*='size-'])]:size-4",
        className,
      )}
      {...props}
    >
      <ChevronUpIcon />
    </SelectPrimitive.ScrollUpButton>
  );
}

function SelectScrollDownButton({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.ScrollDownButton>) {
  return (
    <SelectPrimitive.ScrollDownButton
      data-slot="select-scroll-down-button"
      className={cn(
        "bg-popover z-10 flex cursor-default items-center justify-center py-1 [&_svg:not([class*='size-'])]:size-4",
        className,
      )}
      {...props}
    >
      <ChevronDownIcon />
    </SelectPrimitive.ScrollDownButton>
  );
}

export {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectScrollDownButton,
  SelectScrollUpButton,
  SelectSeparator,
  SelectTrigger,
  selectTriggerVariants,
  SelectValue,
};
