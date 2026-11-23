/**
 * 规则层：派生函数与非颜色刻度（ADR-0184 决策 1 / 5）。两壳从这里取数，而不是各自写死。
 */
import { absent, type ModeValues } from "./modes";

/**
 * 圆角三类（ADR-0203 决策 5，对齐 iOS 27）：
 * - **fixed**：容器与文本输入外壳取下面的具名档；
 * - **capsule**：固定高度的控件（按钮 / pill / 分段 / 搜索框）一律 h/2，见 `capsuleRadius`；
 * - **concentric**：嵌套块与外框同心，内 = 外 − 内边距，见 `concentricRadius`。
 */
export const RADIUS = {
  xs: 4,
  sm: 6,
  md: 8,
  lg: 10,
  xl: 12,
  card: 14,
  sheet: 20,
  full: 999,
} as const;

/**
 * 各刻度的用途说明（英文），原样进设计系统 artifact 的 tokens.json（ADR-0184 决策 6）。
 * 与取值并排定义，`satisfies` 强制每一档都写——加档忘写用途 tsc 报错。
 */
export const RADIUS_USAGE = {
  xs: "Fixed: small marks, inner tiles of tight nests.",
  sm: "Fixed: small inline containers.",
  md: "Fixed: compact containers and compact input shells.",
  lg: "Fixed: containers.",
  xl: "Fixed: text input shells (Field, amount / price boxes).",
  card: "Fixed: cards, tall input shells.",
  sheet: "Fixed: bottom-sheet top corners.",
  full: "Capsule when the height is unknown (dots, avatars). Known heights use capsuleRadius(h).",
} as const satisfies Readonly<Record<keyof typeof RADIUS, string>>;

/** capsule 类：圆角 = 高 / 2（iOS 按钮、分段控件、开关实测均如此，FINDINGS §7）。 */
export function capsuleRadius(height: number): number {
  return height / 2;
}

/** concentric 类：嵌在外框里的块与外框同心，内圆角 = 外圆角 − 内边距，下限 0。 */
export function concentricRadius(outer: number, inset: number): number {
  return Math.max(0, outer - inset);
}

/**
 * web 圆角四档（ADR-0223 决策 4），生成 `rounded-control` / `rounded-container` / `rounded-surface`；
 * `full` 沿用 Tailwind 默认 `rounded-full`，只做登记不产出声明。与 mobile `RADIUS` 两壳不共档。
 * 嵌套块走同心：内 = 外 − 内边距（`concentricRadius`）。
 */
export const WEB_RADIUS = {
  control: 6,
  container: 10,
  surface: 12,
  full: 999,
} as const;

export const WEB_RADIUS_USAGE = {
  control: "Buttons, inputs, chips, segmented tracks, tags.",
  container: "Cards, grouped cards inside a panel, menu and select overlays.",
  surface: "Dialogs, panel-sized overlays, the AppShell inset content panel.",
  full: "Capsules: avatars, status dots, pill tabs (Tailwind rounded-full).",
} as const satisfies Readonly<Record<keyof typeof WEB_RADIUS, string>>;

/** 菜单行在菜单浮层里的同心内边距（ADR-0223 决策 4：菜单行 7 = 10 − 3）。 */
export const OVERLAY_ROW_INSET = 3;

const WEB_RADIUS_DERIVED_USAGE = {
  "overlay-item": "Rows inside menus and selects: concentric with the container overlay.",
} as const satisfies Readonly<Record<"overlay-item", string>>;

export interface WebRadiusDeclaration {
  /** Tailwind `--radius-<name>` 的 name。 */
  readonly name: string;
  /** px 字面量。 */
  readonly value: string;
  readonly usage: string;
}

/**
 * web 壳产出的圆角声明（px 字面量）：三档 + 同心派生的菜单行。`full` 沿用 Tailwind 默认，不产出。
 * 派生在这里求值成字面量，生成器与 artifact 共用同一份。
 */
export function webRadiusDeclarations(): WebRadiusDeclaration[] {
  const px = (value: number) => `${value}px`;
  return [
    ...(["control", "container", "surface"] as const).map((name) => ({
      name,
      value: px(WEB_RADIUS[name]),
      usage: WEB_RADIUS_USAGE[name],
    })),
    {
      name: "overlay-item",
      value: px(concentricRadius(WEB_RADIUS.container, OVERLAY_ROW_INSET)),
      usage: WEB_RADIUS_DERIVED_USAGE["overlay-item"],
    },
  ];
}

/**
 * web 布局 token（ADR-0223 决策 5，px）。生成 `:root` 的 `--<name>` 与 Tailwind spacing 桥接
 * （`p-panel-p`、`px-page-x`、`h-page-header-h`、`min-h-row` …）。mobile 不消费。
 */
export const WEB_LAYOUT = {
  "shell-gap": 8,
  "page-x": 24,
  "page-header-h": 48,
  "section-gap": 24,
  "panel-p": 16,
  "row-dense": 28,
  row: 36,
  "row-comfy": 44,
} as const;

export const WEB_LAYOUT_USAGE = {
  "shell-gap":
    "Gap between the AppShell inset panel and the window / sidebar; between Workspace panes.",
  "page-x": "Page content inline padding (all templates except Workspace).",
  "page-header-h": "Page header height.",
  "section-gap": "Gap between page sections.",
  "panel-p": "Panel and grouped-card padding.",
  "row-dense": "Minimum height of table and order-book rows.",
  row: "Minimum height of list and menu rows.",
  "row-comfy": "Minimum height of settings rows with a description.",
} as const satisfies Readonly<Record<keyof typeof WEB_LAYOUT, string>>;

/**
 * 控件高度刻度（px）。web = uikit Button 的 h-6.5 / h-8.5 / h-10 / h-12；
 * mobile = iOS `controlSize` small / regular / large 实测值（ADR-0203 决策 5，FINDINGS §7 / §7.1，26.5 与 27.0 一致）。
 */
export const CONTROL_HEIGHTS = {
  web: { sm: 26, default: 34, lg: 40, xl: 48 },
  mobile: { small: 28, regular: 34.33, large: 50.33 },
} as const;

export const CONTROL_HEIGHTS_USAGE = {
  web: {
    sm: "sm button, icon-sm, sm field shell (h-6.5).",
    default: "Default button (h-8.5).",
    lg: "lg button, Buy / Sell buttons (h-10).",
    xl: "xl button (h-12).",
  },
  mobile: {
    small: "Button size small: inline text actions, compact row actions. iOS controlSize .small.",
    regular: "Button size regular: in-card and secondary sheet actions. iOS controlSize .regular.",
    large:
      "Button / HoldButton size large: primary CTAs, order ticket Buy / Sell. iOS controlSize .large.",
  },
} as const satisfies {
  readonly [P in keyof typeof CONTROL_HEIGHTS]: Readonly<
    Record<keyof (typeof CONTROL_HEIGHTS)[P], string>
  >;
};

/**
 * mobile iOS 27 实测尺寸（px / pt，ADR-0203 决策 5、ADR-0228 决策 5；FINDINGS §7 / §7.1 / §8.1）。
 * 取值口径：视觉边界（像素量）与 SwiftUI 布局框是两回事，布局框值单列（`*-layout-*`）。
 * 生成 canvas `--ios-<name>` 与 mobile `iosMetrics`；Mobile kit 与 `apps/mobile/src/ui` 同读，不写数值。
 * 谁读：`src/ui` 读的是壳里自绘或要预留布局框的那几项（命中区 / 栏按钮 / 开关布局框 / 滑杆 / 搜索框 / 分组圆角）；
 * 导航栏、分段、sheet、菜单、tab bar 由系统控件自己画，App 没有对应字面量，这几项只供 Mobile kit 读（canvas 里是 `--ios-*`）。
 */
export const IOS_METRICS = {
  "hit-target": 44,
  "bar-height": 54,
  "bar-height-large": 106,
  "bar-button": 44,
  "bar-edge": 16,
  "toggle-width": 63,
  "toggle-height": 28,
  "toggle-thumb-width": 37,
  "toggle-thumb-inset": 2,
  "toggle-layout-width": 61,
  "segmented-track": 32,
  "segmented-thumb": 28,
  "segmented-layout": 31,
  "slider-layout": 31,
  "slider-track": 6,
  "slider-thumb-width": 37,
  "slider-thumb-height": 24,
  "search-field": 44,
  "grouped-radius": 26,
  "sheet-radius": 38,
  "sheet-radius-bottom": 54,
  "sheet-inset": 8,
  "sheet-large-top": 62,
  "grabber-width": 60,
  "grabber-height": 4,
  "menu-width": 250,
  "menu-row": 42,
  "menu-padding": 10,
  "menu-radius": 34,
  "tab-bar-height": 62,
  "tab-bar-inset": 21,
} as const;

export const IOS_METRICS_USAGE = {
  "hit-target": "Minimum tappable area (HIG): visuals under 44 pad with hitSlop, never grow.",
  "bar-height": "Navigation bar height, inline title (iOS 27 full-width glass bar).",
  "bar-height-large": "Navigation bar height with a large title.",
  "bar-button": "Bar button glass circle, visual diameter (host frame is 36; glass paints 44).",
  "bar-edge": "Distance from the screen edge to a bar button's visual edge.",
  "toggle-width": "Switch track, visual width (UISwitch paints 63).",
  "toggle-height": "Switch track height.",
  "toggle-thumb-width": "Switch thumb width (thumb height = track height - 2 x inset).",
  "toggle-thumb-inset": "Switch thumb inset from the track edge.",
  "toggle-layout-width":
    "Switch SwiftUI layout-box width; reserve it so the host does not resize on first measure.",
  "segmented-track": "Segmented control track, visual height (regular / small / mini share it).",
  "segmented-thumb": "Segmented control selected block, visual height.",
  "segmented-layout": "Segmented control SwiftUI layout-box height.",
  "slider-layout": "Slider SwiftUI intrinsic height.",
  "slider-track": "Slider track thickness (radius = half).",
  "slider-thumb-width": "Slider thumb width.",
  "slider-thumb-height": "Slider thumb height.",
  "search-field": "Search field height, capsule.",
  "grouped-radius": "Inset grouped list section radius; also grouped Card radius on iOS.",
  "sheet-radius": "Sheet top corner radius.",
  "sheet-radius-bottom": "Medium sheet bottom corner radius, concentric with the screen.",
  "sheet-inset": "Medium sheet side and bottom inset.",
  "sheet-large-top": "Large sheet top offset from the screen top.",
  "grabber-width": "Sheet grabber width.",
  "grabber-height": "Sheet grabber height, capsule.",
  "menu-width": "Pull-down menu panel width (short labels).",
  "menu-row": "Menu row height.",
  "menu-padding": "Menu panel vertical padding.",
  "menu-radius": "Menu panel radius.",
  "tab-bar-height": "Floating tab bar plate height, capsule.",
  "tab-bar-inset": "Floating tab bar side inset from the screen edge.",
} as const satisfies Readonly<Record<keyof typeof IOS_METRICS, string>>;

/**
 * 间距：Tailwind 默认 4px 网格（`p-2` = 2 × 4px），两壳同一套（NativeWind 同 Tailwind 刻度）。
 * 只做登记——不产出壳内声明，列出的是组件实际用到、值得写用途的档。
 */
export const SPACING_UNIT_PX = 4;

export const SPACING_USAGE = {
  "0.5": "Segmented toggle track padding (p-0.5).",
  "1": "Icon-to-label gap in sm and default buttons.",
  "1.5": "sm button horizontal padding; segmented item padding.",
  "2": "Default button padding; compact field padding; gap in field shells.",
  "3": "lg button padding; field shell horizontal padding.",
  "4": "xl button padding; card padding.",
  "8": "Container inline padding.",
} as const;

export interface TypeStep {
  /** px。web 产物换算成 rem（跟随浏览器字号设置）；mobile 原样写 px（NativeWind 在 `inlineRem = 14` 下不碰 px）。 */
  readonly size: number;
  readonly lineHeight: number;
  /** 用途说明（英文），原样进设计系统 artifact 的 tokens.json。 */
  readonly usage: string;
}

/**
 * web 字号阶梯（ADR-0223 决策 1）：与 mobile `MOBILE_TYPE_RAMP` 同构——按角色命名、px 档、每档带行高，
 * 字号只区分信息密度层，层内层级靠字重与颜色。两条梯子不共值，同名角色语义一致；web 多一档 `body-lg`，
 * 正文基准 13。生成器产出 web tailwind 的 `fontSize` 扩展，类名即 `text-<档名>`。
 */
export const WEB_TYPE_RAMP = {
  caption: {
    size: 11,
    lineHeight: 16,
    usage: "Column headers, order book, dense table rows, footnotes, leverage tags.",
  },
  label: {
    size: 12,
    lineHeight: 16,
    usage: "Field labels, chips, meta lines, trade-form labels.",
  },
  body: {
    size: 13,
    lineHeight: 18,
    usage: "Default UI text: list rows, table rows, navigation, tabs, buttons.",
  },
  "body-lg": {
    size: 14,
    lineHeight: 20,
    usage: "Form and dialog body copy, paragraphs.",
  },
  title: {
    size: 16,
    lineHeight: 22,
    usage: "Card, dialog and section titles.",
  },
  "title-lg": {
    size: 18,
    lineHeight: 24,
    usage: "Page header titles (with weight 600).",
  },
  headline: {
    size: 20,
    lineHeight: 28,
    usage: "Market header price, secondary hero figures.",
  },
  "display-sm": {
    size: 24,
    lineHeight: 32,
    usage: "Amount inputs, Dashboard stat figures.",
  },
  display: {
    size: 30,
    lineHeight: 36,
    usage: "Overview hero numbers.",
  },
  "display-lg": {
    size: 36,
    lineHeight: 44,
    usage: "The single primary figure of a screen: account value.",
  },
} as const satisfies Readonly<Record<string, TypeStep>>;

/** web 产物的 rem 换算（root 16px）：web 字号源是 px，产物写 rem 跟随浏览器字号设置。 */
export function webRem(px: number): string {
  return `${px / 16}rem`;
}

/**
 * mobile 字号阶梯（ADR-0186）：px 档、按角色命名、每档带行高，与 web `WEB_TYPE_RAMP` 两条梯子不共档。
 * 字号只区分信息密度层，层内层级由字重与颜色承担；数值与同密度层文字同档（等宽走 `font-mono*`）。
 * 生成器产出 mobile tailwind 的 `fontSize` 扩展，类名即 `text-<档名>`。档位与旧值映射见 ADR-0186「档位」。
 */
export const MOBILE_TYPE_RAMP = {
  caption: {
    size: 11,
    lineHeight: 14,
    usage: "Footnotes, table column headers, badges and tags, chart axis ticks, order book rows.",
  },
  label: {
    size: 12,
    lineHeight: 16,
    usage:
      "Secondary labels: field and key-value labels, chips and filter pills, meta lines, xs buttons.",
  },
  body: {
    size: 14,
    lineHeight: 18,
    usage:
      "Default UI text: list rows, key-value values, inputs, tabs, sm / md buttons, paragraphs.",
  },
  title: {
    size: 16,
    lineHeight: 21,
    usage: "Sheet, dialog, card and section titles; lg / xl buttons; emphasized list primaries.",
  },
  "title-lg": {
    size: 18,
    lineHeight: 23,
    usage: "Screen-header titles and prominent in-card figures.",
  },
  headline: {
    size: 20,
    lineHeight: 26,
    usage: "Page headlines (wallet / backup flows, account identity), secondary hero figures.",
  },
  "display-sm": {
    size: 24,
    lineHeight: 30,
    usage: "Amount inputs, leverage stepper, chart and vault header price.",
  },
  display: {
    size: 30,
    lineHeight: 36,
    usage: "Overview hero numbers: total equity, earn / staking / vault overview.",
  },
  "display-lg": {
    size: 36,
    lineHeight: 44,
    usage: "The single primary figure of a screen: account value, outcome price.",
  },
} as const satisfies Readonly<Record<string, TypeStep>>;

/**
 * 层级刻度（ADR-0128 决策 5）：浮层恒高于模态——浮层由已可见的东西触发，弹窗不可能由浮层触发。
 * toast 不在这条刻度里（sonner 自带层级）。
 */
export const Z_INDEX = { modal: 60, overlay: 70, tooltip: 80 } as const;

export const Z_INDEX_USAGE = {
  modal: "Dialog, alert-dialog, sheet, drawer.",
  overlay: "Popover, dropdown, select, context menu. Overlays always sit above modals.",
  tooltip: "Tooltips, above overlays. Toasts are outside this scale.",
} as const satisfies Readonly<Record<keyof typeof Z_INDEX, string>>;

/**
 * 实心涨跌按钮禁用态：填充降到这个不透明度、字仍走 `on-fill`（「填充面降透明度、文字单独控」，
 * ADR-0184 决策 5）。web 消费点 uikit `buy-sell-button.tsx` 的 `disabled:bg-(--long|short)/75`，
 * 对比度闸反查两边一致。
 */
export const DISABLED_FILL_ALPHA = 0.75;

/**
 * 抬升阴影（按 mode）。web 生成 `--elevation-*`，经 `@theme inline` 桥成 `shadow-*`；
 * mobile 是 RN `boxShadow` 串（New Architecture，RN ≥ 0.76），组件 style 直接吃（ADR-0195 决策 5）。
 * mobile dark 的层级主要靠 elevated 面色，阴影只收边。
 */
export const ELEVATION = {
  // 填充轨上的实心键（segmented 选中块、Android JS 开关滑块；iOS 系统开关滑块无阴影）：web 控件不用阴影
  control: {
    "web-dark": absent("web 控件靠面色与描边，不用阴影"),
    "web-light": absent("web 控件靠面色与描边，不用阴影"),
    "mobile-dark": "0px 1px 2px rgba(0,0,0,0.5)",
    "mobile-light": "0px 1px 2px rgba(0,0,0,0.2)",
  },
  // 系统滑杆 thumb（iOS SwiftUI Slider）：取模拟器 layer 实测 shadowOpacity 0.14 / shadowRadius 5 / offset (0,1)，
  // CSS blur = 2 × shadowRadius；iOS 26.5 / 27.0、浅深两色同值（SIGLA-1723，FINDINGS §9）。系统开关 thumb 无阴影，不用它
  "slider-thumb": {
    "web-dark": absent("web 滑杆不用阴影"),
    "web-light": absent("web 滑杆不用阴影"),
    "mobile-dark": "0px 1px 10px rgba(0,0,0,0.14)",
    "mobile-light": "0px 1px 10px rgba(0,0,0,0.14)",
  },
  // 浮层：近黑面上靠高不透明度 + 大 blur 才看得见；light 只做轻收边
  overlay: {
    "web-dark": "0 10px 30px -6px rgba(0, 0, 0, 0.6), 0 4px 10px -2px rgba(0, 0, 0, 0.45)",
    "web-light": "0 8px 24px -6px rgba(0, 0, 0, 0.14), 0 2px 6px -2px rgba(0, 0, 0, 0.1)",
    "mobile-dark": "0px 4px 16px rgba(0,0,0,0.4)",
    "mobile-light": "0px 4px 16px rgba(0,0,0,0.1)",
  },
  // 模态：比浮层再高一档（ADR-0061）。mobile 是自下而上的 sheet，阴影朝上投
  modal: {
    "web-dark": "0 24px 70px -12px rgba(0, 0, 0, 0.55), 0 8px 22px -8px rgba(0, 0, 0, 0.4)",
    "web-light": "0 24px 70px -18px rgba(0, 0, 0, 0.22)",
    "mobile-dark": "none",
    "mobile-light": "0px -2px 24px rgba(0,0,0,0.12)",
  },
  // 卡片 hover：dark 面色抬升已够读，阴影反而糊；mobile 无 hover
  "card-hover": {
    "web-dark": "none",
    "web-light": "0 6px 18px rgba(20, 40, 35, 0.1)",
    "mobile-dark": absent("mobile 无 hover"),
    "mobile-light": absent("mobile 无 hover"),
  },
} as const satisfies Readonly<Record<string, ModeValues>>;

export const ELEVATION_USAGE = {
  control:
    "Solid key lifted off its filled track: selected segment, Android JS toggle thumb. Mobile only.",
  "slider-thumb":
    "Slider thumb floating over a bare track (iOS system Slider, measured). Mobile only. The iOS system toggle thumb has no shadow.",
  overlay: "Popover, dropdown, tooltip, toast.",
  modal: "Dialog, sheet. One step above overlay.",
  "card-hover": "Card hover. Web dark relies on the card-hover surface lift instead.",
} as const satisfies Readonly<Record<keyof typeof ELEVATION, string>>;
