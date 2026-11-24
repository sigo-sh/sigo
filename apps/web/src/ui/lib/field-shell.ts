/**
 * `fieldShellVariants` —— 输入框「井」的唯一样式真相源。
 *
 * 描边凹井：比面板暗一档的底 + 常驻 1px 边 + 聚焦换中性边色（不是蓝色聚焦环）。
 * 颜色只走 `--input-well*` 三槽，不复用 `--secondary` / `--input` / `--ring`。
 */
import { cva, type VariantProps } from "class-variance-authority";

export const fieldShellVariants = cva(
  [
    "bg-fill-2 border-input-well-edge box-border flex w-full min-w-0 items-center overflow-hidden border transition-colors",
    "focus-within:border-input-well-edge-focus",
    "data-[invalid=true]:border-destructive data-[invalid=true]:focus-within:border-destructive",
    "data-[disabled=true]:cursor-not-allowed data-[disabled=true]:opacity-50",
  ],
  {
    variants: {
      /** 高度档：`sm` 行内小框（26px）；`md` 常规字段（36px）；`lg` roomy 字段（44px）。 */
      size: {
        sm: "h-6.5 rounded-control",
        md: "h-9 rounded-container",
        lg: "h-11 rounded-container",
      },
      /** 横向节奏：`compact` 两列紧凑格；`unit` 右侧让位给单位选择。 */
      density: {
        default: "gap-2 px-3",
        compact: "gap-1 px-2",
        unit: "gap-[5px] py-0 pr-1.5 pl-3",
      },
    },
    defaultVariants: {
      size: "md",
      density: "default",
    },
  },
);

export type FieldShellVariants = VariantProps<typeof fieldShellVariants>;

/**
 * 浮动标签填充井：无外描边、48 高，聚焦提亮一档；label 与值在井内上下两层。
 */
export const FLOATING_FIELD_SHELL_CLASS = [
  "bg-fill-2 focus-within:bg-fill box-border flex h-12 w-full min-w-0 cursor-text items-center gap-2 overflow-hidden rounded-container px-3 transition-colors",
  "data-[invalid=true]:ring-destructive data-[invalid=true]:ring-1 data-[invalid=true]:ring-inset",
  "data-[disabled=true]:cursor-not-allowed data-[disabled=true]:opacity-50",
].join(" ");

export const FLOATING_FIELD_LABEL_CLASS =
  "text-muted-foreground absolute top-1/2 left-0 origin-left -translate-y-1/2 scale-100 text-label leading-4.5 font-medium whitespace-nowrap transition-transform duration-180 ease-[cubic-bezier(0.22,0.7,0.24,1)]";
export const FLOATING_FIELD_LABEL_UP_CLASS = "translate-y-[calc(-50%-10.5px)] scale-[0.9167]";
export const FLOATING_FIELD_INPUT_CLASS =
  "absolute inset-x-0 bottom-[9px] h-4 w-full min-w-0 border-none bg-transparent font-mono text-body-lg leading-4 font-semibold outline-none";

/** 井内后缀触发器（单位下拉）的统一排版。 */
export const FIELD_SUFFIX_TRIGGER_CLASS =
  "text-foreground flex shrink-0 items-center gap-1 text-label outline-none disabled:cursor-not-allowed disabled:opacity-50";
