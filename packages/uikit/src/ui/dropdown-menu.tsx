"use client";

import * as React from "react";
import { CheckIcon, ChevronRightIcon } from "lucide-react";
import { DropdownMenu as DropdownMenuPrimitive, Slot } from "radix-ui";

import {
  OVERLAY_ANIMATION_CLASS,
  OVERLAY_CHECK_ICON_CLASS,
  OVERLAY_CHECK_ITEM_CLASS,
  OVERLAY_CHECK_SLOT_CLASS,
  OVERLAY_INDICATOR_ITEM_CLASS,
  OVERLAY_ITEM_CLASS,
  OVERLAY_LABEL_CLASS,
  OVERLAY_SEPARATOR_CLASS,
  OVERLAY_SUB_TRIGGER_CLASS,
  overlayContentVariants,
} from "@sigla/uikit/lib/overlay-shell";
import { cn } from "@sigla/uikit/lib/utils";
import { usePortalContainer } from "@sigla/uikit/ui/portal-container";

function DropdownMenu({ ...props }: React.ComponentProps<typeof DropdownMenuPrimitive.Root>) {
  return <DropdownMenuPrimitive.Root data-slot="dropdown-menu" {...props} />;
}

function DropdownMenuPortal({
  container,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Portal>) {
  const defaultContainer = usePortalContainer();
  return (
    <DropdownMenuPrimitive.Portal
      data-slot="dropdown-menu-portal"
      container={container ?? defaultContainer}
      {...props}
    />
  );
}

function DropdownMenuTrigger({
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Trigger>) {
  return <DropdownMenuPrimitive.Trigger data-slot="dropdown-menu-trigger" {...props} />;
}

function DropdownMenuContent({
  className,
  sideOffset = 4,
  portalContainer,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Content> & {
  portalContainer?: HTMLElement | null;
}) {
  const defaultContainer = usePortalContainer();
  return (
    <DropdownMenuPrimitive.Portal container={portalContainer ?? defaultContainer}>
      <DropdownMenuPrimitive.Content
        data-slot="dropdown-menu-content"
        sideOffset={sideOffset}
        className={cn(
          overlayContentVariants(),
          OVERLAY_ANIMATION_CLASS,
          "max-h-(--radix-dropdown-menu-content-available-height) min-w-[8rem] origin-(--radix-dropdown-menu-content-transform-origin) overflow-x-hidden overflow-y-auto",
          className,
        )}
        {...props}
      />
    </DropdownMenuPrimitive.Portal>
  );
}

function DropdownMenuGroup({ ...props }: React.ComponentProps<typeof DropdownMenuPrimitive.Group>) {
  return <DropdownMenuPrimitive.Group data-slot="dropdown-menu-group" {...props} />;
}

function DropdownMenuItem({
  className,
  inset,
  variant = "default",
  selected,
  children,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Item> & {
  inset?: boolean;
  variant?: "default" | "destructive";
  /** 传了（true / false）即单选行：常驻行尾对勾槽，true 时出勾；不传 = 普通动作行，无槽。 */
  selected?: boolean;
}) {
  const selectable = selected !== undefined;
  return (
    <DropdownMenuPrimitive.Item
      data-slot="dropdown-menu-item"
      data-inset={inset}
      data-variant={variant}
      data-selected={selected || undefined}
      className={cn(
        OVERLAY_ITEM_CLASS,
        selectable && OVERLAY_CHECK_ITEM_CLASS,
        "data-[selected]:[&_svg:not([class*='text-'])]:text-foreground data-[variant=destructive]:text-destructive data-[variant=destructive]:focus:bg-destructive/10 data-[variant=destructive]:focus:text-destructive data-[variant=destructive]:*:[svg]:text-destructive! data-[inset]:pl-8 [&_svg:not([class*='size-'])]:size-5",
        className,
      )}
      {...props}
    >
      {selectable
        ? // asChild 时经 Slottable 把对勾塞进子元素内部（如 Link）；Slot 只在直接 children 数组里认
          // Slottable，外面不能再包 Fragment
          [
            <Slot.Slottable key="content">{children}</Slot.Slottable>,
            selected && (
              <span
                key="indicator"
                data-slot="dropdown-menu-item-indicator"
                className={OVERLAY_CHECK_SLOT_CLASS}
              >
                <CheckIcon className={OVERLAY_CHECK_ICON_CLASS} />
              </span>
            ),
          ]
        : children}
    </DropdownMenuPrimitive.Item>
  );
}

function DropdownMenuCheckboxItem({
  className,
  children,
  checked,
  indicator,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.CheckboxItem> & {
  /**
   * 自定义 checkbox indicator 渲染器。接收当前 checked 状态(bool | "indeterminate"),
   * 返回自定义节点替换默认的 CheckIcon。callsite 自行处理 checked/unchecked 的视觉切换。
   * 不传则走 uikit 默认(Radix ItemIndicator 包裹 CheckIcon,只在 checked 时渲染)。
   */
  indicator?: (state: { checked: boolean | "indeterminate" | undefined }) => React.ReactNode;
}) {
  return (
    <DropdownMenuPrimitive.CheckboxItem
      data-slot="dropdown-menu-checkbox-item"
      className={cn(OVERLAY_INDICATOR_ITEM_CLASS, className)}
      {...(checked !== undefined && { checked })}
      {...props}
    >
      {indicator ? (
        <span className="pointer-events-none absolute left-2 flex items-center justify-center">
          {indicator({ checked })}
        </span>
      ) : (
        <span className="pointer-events-none absolute left-2 flex size-4 items-center justify-center">
          <DropdownMenuPrimitive.ItemIndicator>
            <CheckIcon className="text-foreground size-4" />
          </DropdownMenuPrimitive.ItemIndicator>
        </span>
      )}
      {children}
    </DropdownMenuPrimitive.CheckboxItem>
  );
}

function DropdownMenuRadioGroup({
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.RadioGroup>) {
  return <DropdownMenuPrimitive.RadioGroup data-slot="dropdown-menu-radio-group" {...props} />;
}

function DropdownMenuRadioItem({
  className,
  children,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.RadioItem>) {
  return (
    <DropdownMenuPrimitive.RadioItem
      data-slot="dropdown-menu-radio-item"
      className={cn(OVERLAY_ITEM_CLASS, OVERLAY_CHECK_ITEM_CLASS, className)}
      {...props}
    >
      {children}
      <span data-slot="dropdown-menu-radio-item-indicator" className={OVERLAY_CHECK_SLOT_CLASS}>
        <DropdownMenuPrimitive.ItemIndicator>
          <CheckIcon className={OVERLAY_CHECK_ICON_CLASS} />
        </DropdownMenuPrimitive.ItemIndicator>
      </span>
    </DropdownMenuPrimitive.RadioItem>
  );
}

function DropdownMenuLabel({
  className,
  inset,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Label> & {
  inset?: boolean;
}) {
  return (
    <DropdownMenuPrimitive.Label
      data-slot="dropdown-menu-label"
      data-inset={inset}
      className={cn(OVERLAY_LABEL_CLASS, "text-muted-foreground text-body", className)}
      {...props}
    />
  );
}

function DropdownMenuSeparator({
  className,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Separator>) {
  return (
    <DropdownMenuPrimitive.Separator
      data-slot="dropdown-menu-separator"
      className={cn(OVERLAY_SEPARATOR_CLASS, className)}
      {...props}
    />
  );
}

function DropdownMenuShortcut({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="dropdown-menu-shortcut"
      className={cn("text-muted-foreground text-label ml-auto tracking-widest", className)}
      {...props}
    />
  );
}

function DropdownMenuSub({ ...props }: React.ComponentProps<typeof DropdownMenuPrimitive.Sub>) {
  return <DropdownMenuPrimitive.Sub data-slot="dropdown-menu-sub" {...props} />;
}

function DropdownMenuSubTrigger({
  className,
  inset,
  children,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.SubTrigger> & {
  inset?: boolean;
}) {
  return (
    <DropdownMenuPrimitive.SubTrigger
      data-slot="dropdown-menu-sub-trigger"
      data-inset={inset}
      className={cn(
        OVERLAY_SUB_TRIGGER_CLASS,
        "data-[state=open]:[&_svg:not([class*='text-'])]:text-foreground data-[inset]:pl-8 [&_svg:not([class*='size-'])]:size-5",
        className,
      )}
      {...props}
    >
      {children}
      <ChevronRightIcon className="ml-auto size-4" />
    </DropdownMenuPrimitive.SubTrigger>
  );
}

function DropdownMenuSubContent({
  className,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.SubContent>) {
  return (
    <DropdownMenuPrimitive.SubContent
      data-slot="dropdown-menu-sub-content"
      className={cn(
        overlayContentVariants(),
        OVERLAY_ANIMATION_CLASS,
        "min-w-[8rem] origin-(--radix-dropdown-menu-content-transform-origin) overflow-hidden",
        className,
      )}
      {...props}
    />
  );
}

export {
  DropdownMenu,
  DropdownMenuPortal,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuItem,
  DropdownMenuCheckboxItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
};
