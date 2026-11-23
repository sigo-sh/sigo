/**
 * `fieldShellVariants` —— 输入框"井"的唯一样式真相源。
 *
 * 设计稿（`https://github.com/berthlab/berth/blob/design-legacy-final/docs/design-system/Web.html`）的输入框是**描边凹井**：比面板暗一档的底 +
 * 常驻 1px 边 + 聚焦换**中性**边色（不是蓝色聚焦环）。
 *
 * 色值走 `--input-well*` 三槽（见 `styles/theme.css`），不复用 `--secondary`/`--input`/`--ring`：
 * 稿实测 dark 档底 `oklch(0.25 0.015 285)`、边 `foreground 11%`、聚焦边 `foreground 26%`，
 * 与那三个既有槽逐个都差一档且肉眼可辨。
 *
 * ⚠️ 边**不能**用 `--border`：dark 档下它与 `--accent` 同值（均 `oklch(0.33 0.014 285)`），
 * 在控件底色上画出来是隐形的。
 *
 * 错误态与聚焦态显式组合（`data-[invalid=true]:focus-within:*`），否则两条同特异性的
 * border 色规则由 Tailwind 产物顺序决定胜负，聚焦时错误边会被吃掉。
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
      /** 高度档：`sm` 行内小框（滑块旁的 % 框，稿 26px）；`md` 交易面板常规字段；`lg` 弹窗内 roomy 字段。 */
      size: {
        sm: "h-6.5 rounded-control",
        md: "h-9 rounded-container",
        lg: "h-11 rounded-container",
      },
      /** 横向节奏：`compact` 两列紧凑格；`unit` 右侧让位给单位下拉 chip。 */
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
 * 浮动标签填充井（09-19 稿 `pc/ui-pc.jsx` PCField）：**无外描边**、48 高、r10，聚焦提亮一档；
 * label 与值在井内上下两层——空且未聚焦时 label 居中，聚焦或有值时缩小上浮。
 * 与 `fieldShellVariants` 的描边井是两种形态，不互相套 variant：前者是「稿说的填充式表单控件」，
 * 后者是 09-14 稿的凹井，各自有消费面。错误态没有边可换色，用 1px 内环。
 */
export const FLOATING_FIELD_SHELL_CLASS = [
  "bg-fill-2 focus-within:bg-fill box-border flex h-12 w-full min-w-0 cursor-text items-center gap-2 overflow-hidden rounded-container px-3 transition-colors",
  "data-[invalid=true]:ring-destructive data-[invalid=true]:ring-1 data-[invalid=true]:ring-inset",
  "data-[disabled=true]:cursor-not-allowed data-[disabled=true]:opacity-50",
].join(" ");

/**
 * 浮动标签本体：常态 12/500 居中；上浮 = 缩到 11px（`text-caption` 档，稿 10.5 按舍入表落）并上移，
 * 值行贴井底（16px 行，底距 9），label 与值行留 4px——上移量 10.5px 由 48 高倒推：
 * bottom 9 + 值行 16 + gap 4 + label 半高 5.5 − 井半高 24。缓动同稿 180ms cubic-bezier(.22,.7,.24,1)。
 */
export const FLOATING_FIELD_LABEL_CLASS =
  "text-muted-foreground absolute top-1/2 left-0 origin-left -translate-y-1/2 scale-100 text-label leading-4.5 font-medium whitespace-nowrap transition-transform duration-180 ease-[cubic-bezier(0.22,0.7,0.24,1)]";
export const FLOATING_FIELD_LABEL_UP_CLASS = "translate-y-[calc(-50%-10.5px)] scale-[0.9167]";
export const FLOATING_FIELD_INPUT_CLASS =
  "absolute inset-x-0 bottom-[9px] h-4 w-full min-w-0 border-none bg-transparent font-mono text-body-lg leading-4 font-semibold outline-none";

/**
 * 井内后缀触发器（币种 / 单位下拉）的统一排版。
 *
 * 这些触发器**住在井内**，所以不带自己的底和边——井已经提供了边界，再叠一层就是双框。
 * 统一到 `text-foreground`（对齐设计稿的单位文字色）：此前 basis 下拉是 muted、TP/SL 单位是
 * foreground、Chase/Trailing 用 ghost Button，同一排三种字色三种高度。
 */
export const FIELD_SUFFIX_TRIGGER_CLASS =
  "text-foreground flex shrink-0 items-center gap-1 text-label outline-none disabled:cursor-not-allowed disabled:opacity-50";
