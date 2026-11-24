import { cva, type VariantProps } from "class-variance-authority";

/**
 * 浮层（popover / dropdown / context-menu / menubar / navigation-menu / hover-card / command）
 * 面与几何的统一样式源，避免每个组件各写一套圆角、内距和描边。
 *
 * 面用 `--popover`，比页面卡片更暗；“浮起”由 `shadow-overlay` 与 `--overlay-ring` 发丝承担。
 * 浮层根局部重绑 `--border`，内部行态（`bg-fill` / `border-border`）自动跟随。
 */
export const overlayContentVariants = cva(
  [
    "z-(--z-overlay) border border-overlay-ring bg-popover text-popover-foreground shadow-overlay outline-hidden",
    "[--border:var(--overlay-border)]",
  ],
  {
    variants: {
      /**
       * - `menu`（默认）：菜单，圆角 container、内距 1.5；
       * - `panel`：带 header 的面板，圆角 surface、内距 4；
       * - `bare`：浮层里装自带布局的子系统（命令面板、搜索结果），内距归子系统管。
       */
      variant: {
        menu: "rounded-container p-1.5",
        panel: "rounded-surface p-4",
        bare: "rounded-container p-0",
      },
    },
    defaultVariants: {
      variant: "menu",
    },
  },
);

export type OverlayContentVariants = VariantProps<typeof overlayContentVariants>;

/** 浮层开合动画的共用片段；各 Radix 原语的 transform-origin 变量由组件自己拼。 */
export const OVERLAY_ANIMATION_CLASS = [
  "data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95",
  "data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95",
  "data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2",
  "data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2",
].join(" ");

/** 浮层内一行的几何基座（圆角、内距、字重、图标对齐）。 */
export const OVERLAY_ITEM_BASE_CLASS = [
  "rounded-overlay-item relative flex cursor-pointer items-center gap-1.5 px-2.5 py-1.5",
  "text-muted-foreground text-body-lg font-medium outline-hidden select-none",
  "[&_svg:not([class*='text-'])]:text-muted-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0",
].join(" ");

/**
 * 可选行：hover / 键盘游标只提亮字；当前选中用 700 + `text-primary` + 行尾对勾。
 * 两种状态分开，避免相邻行连成一块。
 */
export const OVERLAY_ITEM_CLASS = [
  OVERLAY_ITEM_BASE_CLASS,
  "focus:bg-fill focus:text-foreground focus:[&_svg:not([class*='text-'])]:text-foreground",
  "data-[selected]:text-primary data-[selected]:font-bold",
  "data-[state=checked]:text-primary data-[state=checked]:font-bold",
  "data-[disabled]:text-muted-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50",
].join(" ");

/** 单选行尾对勾：绝对定位在 right-2，行右内距常驻 pr-8，切换选中时行宽不跳。 */
export const OVERLAY_CHECK_ITEM_CLASS = "pr-8";
export const OVERLAY_CHECK_SLOT_CLASS =
  "pointer-events-none absolute right-2 flex size-4 items-center justify-center";
export const OVERLAY_CHECK_ICON_CLASS = "size-4 text-current";

/** 带左侧指示器的行（checkbox）：指示器定位在 left-2，左内距让到 pl-8。 */
export const OVERLAY_INDICATOR_ITEM_CLASS = [
  OVERLAY_ITEM_CLASS,
  "pr-2.5 pl-8 [&_svg:not([class*='size-'])]:size-4",
].join(" ");

/** 子菜单触发器：展开态是路径高亮，不是当前选中，故不跳 primary / 700。 */
export const OVERLAY_SUB_TRIGGER_CLASS = [
  OVERLAY_ITEM_CLASS,
  "data-[state=open]:bg-fill data-[state=open]:text-foreground",
].join(" ");

/** 浮层内分隔线：负外边距抵消 `menu` 档内距；改内距时同步这里。 */
export const OVERLAY_SEPARATOR_CLASS = "bg-border -mx-1.5 my-1 h-px";

/** 浮层内分组标题：横内距与行对齐。 */
export const OVERLAY_LABEL_CLASS = "px-2.5 py-1.5 data-[inset]:pl-8";
