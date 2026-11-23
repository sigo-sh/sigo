/**
 * `overlayContentVariants` —— 浮层（popover / dropdown / select / context-menu / menubar /
 * navigation-menu / hover-card / command）面与几何的**唯一样式真相源**（ADR-0128）。
 *
 * 此前这套东西在八个文件里各写各的：`popover` 是 `rounded-[16px] p-4`、`dropdown`/`select` 是
 * `rounded-xl p-1`、`context-menu`/`menubar`/`hover-card` 还停在 shadcn 原厂 `rounded-md`，
 * 外描边一半用 `border-border`、一半用 `--overlay-border`。收到这里一处改。
 *
 * ## 两件不显然的事
 *
 * **1. 浮层面比页面面板更暗，不是更亮。** `--popover` 是 `oklch(0.245)`，低于 `--card`(0.21) 之上的
 * `--secondary`(0.285) 与 `--accent`(0.33)。「浮起」的读出由 `shadow-overlay` + `--overlay-ring`
 * 发丝承担，**面色不兼任抬升信号**——它要留给行态：行(`--overlay-row` ≈ .32) 必须比面(.245) 亮，
 * hover 才读作「提上来」。ADR-0118 曾反过来（面 .40 / 行 .33），hover 是「压下去」。
 *
 * **2. 行态靠浮层根局部抬语义槽，不改 item 的 className。** 根上挂
 * `[--border:var(--overlay-border)]`，浮层**内部**的 `bg-fill` /
 * `border-border` 自动跟着抬一档，item 层因此能保持 shadcn 原厂写法不动（ADR-0004 de-fork 可升级性）。
 * 这也是为什么 `--overlay-row` 没有 `bg-fill` utility 句柄——它不该被 item 直接消费。
 * 手法出自 ADR-0056 Addendum（当时只用在 `--border` 一槽），ADR-0128 把它提升成契约。
 */
import { cva, type VariantProps } from "class-variance-authority";

export const overlayContentVariants = cva(
  [
    "bg-popover text-popover-foreground border-overlay-ring shadow-overlay z-(--z-overlay) border outline-hidden",
    // 浮层根局部抬槽（见文件头 §2）——内部 bg-fill / border-border 自动跟随
    "[--border:var(--overlay-border)]",
  ],
  {
    variants: {
      /**
       * `menu` 菜单档（默认）：稿 16 个浮层实例的圆角中位数是 10、内距 5~6。
       * `panel` 面板档：带 header、宽度 ≥320 的那批（稿走 12 / 16）。
       * `bare` 无内距档：浮层里装的是**自带布局的子系统**（cmdk 命令面板、搜索结果列表），
       *   内距归子系统管，浮层只提供面 + 发丝 + 抬升。
       *
       * 默认取 `menu` 而非 `panel`：浮层的多数用法是菜单，面板是少数。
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

/**
 * 浮层开合动画的共用片段。
 *
 * `origin-(--radix-*-content-transform-origin)` **不在这里**：每个 Radix 原语的变量名不同，
 * 由各组件自己拼。
 */
export const OVERLAY_ANIMATION_CLASS = [
  "data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95",
  "data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95",
  "data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2",
  "data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2",
].join(" ");

/**
 * 浮层内一行的统一排版。
 *
 * 稿在 21 处行实例上高度一致：圆角 7、内距 `7px 10px`、常态 `text2` + 中等字重、
 * 选中 `accentInk` + 700。三点翻译说明：
 *
 * - **字号不跟稿的 12.5px**：半像素刻度是债，且 ADR-0061 轴二明确让位仓库 type scale → `text-body-lg`。
 * - **选中色用 `text-primary`**：稿的 `accentInk` = `var(--primary)`，而稿的 accent picker 正是
 *   写入 `--primary`——选中行跟随用户强调色是设计意图，不是巧合。web 档 `--primary` 已是近白。
 * - **选中跳 `font-bold` 不会抖动**：字重绑的是 selected 而非 hover，点选即关菜单，
 *   悬停期间字重恒定。
 *
 * 图标尺寸**不在这里**：各原语的既有档不同（dropdown `size-5` / select `size-4`），
 * ADR-0128 没裁这一条，各自保留。
 *
 * ⚠️ **cmdk 不能用这一条，只能用 `OVERLAY_ITEM_BASE_CLASS`**：Radix 在未选中时**移除**
 * `data-selected`/`data-disabled` 属性，cmdk 却恒渲染 `data-selected="false"`。存在性选择器
 * `data-[selected]:` 在 cmdk 下会命中**每一行**，整个列表看起来全被选中。命令面板那侧必须写
 * 带值的 `data-[selected=true]:`。
 */
export const OVERLAY_ITEM_BASE_CLASS = [
  "rounded-overlay-item relative flex cursor-pointer items-center gap-1.5 px-2.5 py-1.5",
  "text-muted-foreground text-body-lg font-medium outline-hidden select-none",
  "[&_svg:not([class*='text-'])]:text-muted-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0",
].join(" ");

export const OVERLAY_ITEM_CLASS = [
  OVERLAY_ITEM_BASE_CLASS,
  // hover / 键盘游标：只提亮字，不变粗——变粗留给「当前选中」，两态才分得开
  "focus:bg-fill focus:text-foreground focus:[&_svg:not([class*='text-'])]:text-foreground",
  // 当前选中：700 + accentInk + 行尾对勾（OVERLAY_CHECK_*），**不铺底**——底色只归 hover / 键盘游标。
  // 两态共用 bg-fill 时，选中行与相邻 hover 行会连成一整块分不开。`data-selected` 是本仓库给
  // DropdownMenuItem 加的语义位，`data-state=checked` 是 Radix 的 select / checkbox / radio。
  "data-[selected]:text-primary data-[selected]:font-bold",
  "data-[state=checked]:text-primary data-[state=checked]:font-bold",
  "data-[disabled]:text-muted-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50",
].join(" ");

/**
 * 单选行尾对勾：Select / DropdownMenuRadioItem / 带 `selected` 的 DropdownMenuItem 统一用它标「当前选中」。
 * 对勾绝对定位在 `right-2`，行右内距让到 `pr-8`（常驻，选中切换时行宽不跳）。
 * 对勾随行字色（`text-current`）：选中行是 `text-primary`，勾与字同色。
 */
export const OVERLAY_CHECK_ITEM_CLASS = "pr-8";
export const OVERLAY_CHECK_SLOT_CLASS =
  "pointer-events-none absolute right-2 flex size-4 items-center justify-center";
export const OVERLAY_CHECK_ICON_CLASS = "size-4 text-current";

/**
 * 带左侧指示器的行（checkbox）：指示器绝对定位在 `left-2`，故左内距让到 `pl-8`。
 * 图标尺寸这里给 `size-4`——这一族的指示器在三个原语里一致，不像普通 item 那样各有各的档。
 */
export const OVERLAY_INDICATOR_ITEM_CLASS = [
  OVERLAY_ITEM_CLASS,
  "pr-2.5 pl-8 [&_svg:not([class*='size-'])]:size-4",
].join(" ");

/**
 * 子菜单触发器：展开态是**路径高亮**（「我正顺着这条路往下走」），不是「当前选中」
 * ——故只给底 + 提亮字，不跳 700/primary。两者混用会让「打开的子菜单」看着像「已选的值」。
 */
export const OVERLAY_SUB_TRIGGER_CLASS = [
  OVERLAY_ITEM_CLASS,
  "data-[state=open]:bg-fill data-[state=open]:text-foreground",
].join(" ");

/**
 * 浮层内分隔线：负外边距要跟菜单档内距（`p-1.5` = 6px）反向抵消，线才贯穿到浮层内壁。
 * 改 `menu` 档内距时**这里必须同步**——两个值是同一个数的两种写法。
 */
export const OVERLAY_SEPARATOR_CLASS = "bg-border -mx-1.5 my-1 h-px";

/** 浮层内分组标题：横内距跟行对齐（`px-2.5`），否则标题比它统领的行缩进浅一格。 */
export const OVERLAY_LABEL_CLASS = "px-2.5 py-1.5 data-[inset]:pl-8";
