/**
 * 规则层：派生函数与非颜色刻度。两壳从这里取数，而不是各自写死。
 */
import { absent, type Absent, type ModeValues } from "./modes.ts";

/**
 * 圆角三类（对齐 iOS 27）：
 * - fixed：容器与文本输入外壳取具名档；
 * - capsule：固定高度控件一律 h/2，见 `capsuleRadius`；
 * - concentric：嵌套块与外框同心，内 = 外 − 内边距，见 `concentricRadius`。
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

export const RADIUS_USAGE: Readonly<Record<keyof typeof RADIUS, string>> = {
  xs: "Fixed: small marks, inner tiles of tight nests.",
  sm: "Fixed: small inline containers.",
  md: "Fixed: compact containers and compact input shells.",
  lg: "Fixed: containers.",
  xl: "Fixed: text input shells (Field, amount / price boxes).",
  card: "Fixed: cards, tall input shells.",
  sheet: "Fixed: bottom-sheet top corners.",
  full: "Capsule when the height is unknown (dots, avatars). Known heights use capsuleRadius(h).",
} as const satisfies Readonly<Record<keyof typeof RADIUS, string>>;

/** capsule 类：圆角 = 高 / 2（iOS 按钮、分段控件、开关实测均如此）。 */
export function capsuleRadius(height: number): number {
  return height / 2;
}

/** concentric 类：内圆角 = 外圆角 − 内边距，下限 0。 */
export function concentricRadius(outer: number, inset: number): number {
  return Math.max(0, outer - inset);
}

/**
 * web 圆角四档，生成 `rounded-control` / `rounded-container` / `rounded-surface`；
 * `full` 沿用 Tailwind 默认 `rounded-full`，只做登记不产出声明。
 */
export const WEB_RADIUS = {
  control: 6,
  container: 10,
  surface: 12,
  full: 999,
} as const;

export const WEB_RADIUS_USAGE: Readonly<Record<keyof typeof WEB_RADIUS, string>> = {
  control: "Buttons, inputs, chips, segmented tracks, tags.",
  container: "Cards, grouped cards inside a panel, menu and select overlays.",
  surface: "Dialogs, panel-sized overlays, the AppShell inset content panel.",
  full: "Capsules: avatars, status dots, pill tabs (Tailwind rounded-full).",
} as const satisfies Readonly<Record<keyof typeof WEB_RADIUS, string>>;

/** 菜单行在菜单浮层里的同心内边距（菜单行 7 = 10 − 3）。 */
export const OVERLAY_ROW_INSET = 3;

export interface WebRadiusDeclaration {
  readonly name: string;
  readonly value: string;
  readonly usage: string;
}

/** web 壳产出的圆角声明（px 字面量）：三档 + 同心派生的菜单行。 */
const px = (value: number) => `${value}px`;

export function webRadiusDeclarations(): WebRadiusDeclaration[] {
  return [
    ...(["control", "container", "surface"] as const).map((name) => ({
      name,
      value: px(WEB_RADIUS[name]),
      usage: WEB_RADIUS_USAGE[name],
    })),
    {
      name: "overlay-item",
      value: px(concentricRadius(WEB_RADIUS.container, OVERLAY_ROW_INSET)),
      usage: "Rows inside menus and selects: concentric with the container overlay.",
    },
  ];
}

/**
 * web 布局 token（px）。生成 `:root` 的 `--<name>` 与 Tailwind spacing 桥接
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

export const WEB_LAYOUT_USAGE: Readonly<Record<keyof typeof WEB_LAYOUT, string>> = {
  "shell-gap":
    "Gap between the shell inset panel and the window / sidebar; between workspace panes.",
  "page-x": "Page content inline padding.",
  "page-header-h": "Page header height.",
  "section-gap": "Gap between page sections.",
  "panel-p": "Panel and grouped-card padding.",
  "row-dense": "Minimum height of table and order-book rows.",
  row: "Minimum height of list and menu rows.",
  "row-comfy": "Minimum height of settings rows with a description.",
} as const satisfies Readonly<Record<keyof typeof WEB_LAYOUT, string>>;

/**
 * mobile 布局 token（pt）。生成 `apps/mobile` Tailwind 的 spacing 扩展（`px-gutter` …）。web 不消费。
 */
export const MOBILE_LAYOUT = {
  gutter: 16,
} as const;

export const MOBILE_LAYOUT_USAGE: Readonly<Record<keyof typeof MOBILE_LAYOUT, string>> = {
  gutter: "Screen-edge inline padding of lists and sections (Inset primitive, px-gutter).",
} as const satisfies Readonly<Record<keyof typeof MOBILE_LAYOUT, string>>;

/** 控件高度刻度（px）。 */
export const CONTROL_HEIGHTS = {
  web: { sm: 26, default: 34, lg: 40, xl: 48 },
  mobile: { small: 28, regular: 34.33, large: 50.33 },
} as const;

export const CONTROL_HEIGHTS_USAGE: {
  readonly web: {
    readonly sm: "sm button, icon-sm, sm field shell (h-6.5).";
    readonly default: "Default button (h-8.5).";
    readonly lg: "lg button (h-10).";
    readonly xl: "xl button (h-12).";
  };
  readonly mobile: {
    readonly small: "Button size small: inline text actions, compact row actions. iOS controlSize .small.";
    readonly regular: "Button size regular: in-card and secondary sheet actions. iOS controlSize .regular.";
    readonly large: "Button size large: primary CTAs. iOS controlSize .large.";
  };
} = {
  web: {
    sm: "sm button, icon-sm, sm field shell (h-6.5).",
    default: "Default button (h-8.5).",
    lg: "lg button (h-10).",
    xl: "xl button (h-12).",
  },
  mobile: {
    small: "Button size small: inline text actions, compact row actions. iOS controlSize .small.",
    regular: "Button size regular: in-card and secondary sheet actions. iOS controlSize .regular.",
    large: "Button size large: primary CTAs. iOS controlSize .large.",
  },
} as const satisfies {
  readonly [P in keyof typeof CONTROL_HEIGHTS]: Readonly<
    Record<keyof (typeof CONTROL_HEIGHTS)[P], string>
  >;
};

/**
 * mobile iOS 27 实测尺寸（px / pt）。后续 mobile 组件库按此取数，不写死数值。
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

export const IOS_METRICS_USAGE: Readonly<Record<keyof typeof IOS_METRICS, string>> = {
  "hit-target": "Minimum tappable area (HIG): visuals under 44 pad with hitSlop.",
  "bar-height": "Navigation bar height, inline title.",
  "bar-height-large": "Navigation bar height with a large title.",
  "bar-button": "Bar button glass circle, visual diameter.",
  "bar-edge": "Distance from the screen edge to a bar button's visual edge.",
  "toggle-width": "Switch track, visual width.",
  "toggle-height": "Switch track height.",
  "toggle-thumb-width": "Switch thumb width.",
  "toggle-thumb-inset": "Switch thumb inset from the track edge.",
  "toggle-layout-width": "Switch SwiftUI layout-box width.",
  "segmented-track": "Segmented control track, visual height.",
  "segmented-thumb": "Segmented control selected block, visual height.",
  "segmented-layout": "Segmented control SwiftUI layout-box height.",
  "slider-layout": "Slider SwiftUI intrinsic height.",
  "slider-track": "Slider track thickness.",
  "slider-thumb-width": "Slider thumb width.",
  "slider-thumb-height": "Slider thumb height.",
  "search-field": "Search field height, capsule.",
  "grouped-radius": "Inset grouped list section radius.",
  "sheet-radius": "Sheet top corner radius.",
  "sheet-radius-bottom": "Medium sheet bottom corner radius.",
  "sheet-inset": "Medium sheet side and bottom inset.",
  "sheet-large-top": "Large sheet top offset from the screen top.",
  "grabber-width": "Sheet grabber width.",
  "grabber-height": "Sheet grabber height.",
  "menu-width": "Pull-down menu panel width.",
  "menu-row": "Menu row height.",
  "menu-padding": "Menu panel vertical padding.",
  "menu-radius": "Menu panel radius.",
  "tab-bar-height": "Floating tab bar plate height.",
  "tab-bar-inset": "Floating tab bar side inset.",
} as const satisfies Readonly<Record<keyof typeof IOS_METRICS, string>>;

/** 间距：Tailwind 默认 4px 网格，两壳同一套。 */
export const SPACING_UNIT_PX = 4;

export const SPACING_USAGE = {
  "0.5": "Segmented toggle track padding (p-0.5).",
  "1": "Icon-to-label gap in small and default buttons.",
  "1.5": "sm button horizontal padding; segmented item padding.",
  "2": "Default button padding; compact field padding.",
  "3": "lg button padding; field shell horizontal padding.",
  "4": "xl button padding; card padding.",
  "8": "Container inline padding.",
} as const;

export interface TypeStep {
  /** px。web 产物换算成 rem（跟随浏览器字号设置）；mobile 原样写 px。 */
  readonly size: number;
  readonly lineHeight: number;
  readonly usage: string;
}

/** web 字号阶梯：按角色命名、px 档、每档带行高，正文基准 13。 */
export const WEB_TYPE_RAMP: {
  readonly caption: {
    readonly size: 11;
    readonly lineHeight: 16;
    readonly usage: "Column headers, dense table rows, footnotes, tags.";
  };
  readonly label: {
    readonly size: 12;
    readonly lineHeight: 16;
    readonly usage: "Field labels, chips, meta lines.";
  };
  readonly body: {
    readonly size: 13;
    readonly lineHeight: 18;
    readonly usage: "Default UI text: list rows, table rows, navigation, tabs, buttons.";
  };
  readonly "body-lg": {
    readonly size: 14;
    readonly lineHeight: 20;
    readonly usage: "Form and dialog body copy, paragraphs.";
  };
  readonly title: {
    readonly size: 16;
    readonly lineHeight: 22;
    readonly usage: "Card, dialog and section titles.";
  };
  readonly "title-lg": {
    readonly size: 18;
    readonly lineHeight: 24;
    readonly usage: "Page header titles.";
  };
  readonly headline: {
    readonly size: 20;
    readonly lineHeight: 28;
    readonly usage: "Secondary hero figures.";
  };
  readonly "display-sm": {
    readonly size: 24;
    readonly lineHeight: 32;
    readonly usage: "Large numeric figures.";
  };
  readonly display: {
    readonly size: 30;
    readonly lineHeight: 36;
    readonly usage: "Overview hero numbers.";
  };
  readonly "display-lg": {
    readonly size: 36;
    readonly lineHeight: 44;
    readonly usage: "The single primary figure of a screen.";
  };
} = {
  caption: {
    size: 11,
    lineHeight: 16,
    usage: "Column headers, dense table rows, footnotes, tags.",
  },
  label: {
    size: 12,
    lineHeight: 16,
    usage: "Field labels, chips, meta lines.",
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
    usage: "Page header titles.",
  },
  headline: {
    size: 20,
    lineHeight: 28,
    usage: "Secondary hero figures.",
  },
  "display-sm": {
    size: 24,
    lineHeight: 32,
    usage: "Large numeric figures.",
  },
  display: {
    size: 30,
    lineHeight: 36,
    usage: "Overview hero numbers.",
  },
  "display-lg": {
    size: 36,
    lineHeight: 44,
    usage: "The single primary figure of a screen.",
  },
} as const satisfies Readonly<Record<string, TypeStep>>;

/** web 产物的 rem 换算（root 16px）。 */
export function webRem(px: number): string {
  return `${px / 16}rem`;
}

/** mobile 字号阶梯：px 档、按角色命名、每档带行高。 */
export const MOBILE_TYPE_RAMP: {
  readonly caption: {
    readonly size: 11;
    readonly lineHeight: 14;
    readonly usage: "Footnotes, table column headers, badges and tags, chart axis ticks.";
  };
  readonly label: {
    readonly size: 12;
    readonly lineHeight: 16;
    readonly usage: "Secondary labels, chips and filter pills, meta lines, small buttons.";
  };
  readonly body: {
    readonly size: 14;
    readonly lineHeight: 18;
    readonly usage: "Default UI text: list rows, key-value values, inputs, tabs.";
  };
  readonly title: {
    readonly size: 16;
    readonly lineHeight: 21;
    readonly usage: "Sheet, dialog, card and section titles.";
  };
  readonly "title-lg": {
    readonly size: 18;
    readonly lineHeight: 23;
    readonly usage: "Screen-header titles and prominent in-card figures.";
  };
  readonly headline: {
    readonly size: 20;
    readonly lineHeight: 26;
    readonly usage: "Page headlines and secondary hero figures.";
  };
  readonly "display-sm": {
    readonly size: 24;
    readonly lineHeight: 30;
    readonly usage: "Large numeric figures.";
  };
  readonly display: {
    readonly size: 30;
    readonly lineHeight: 36;
    readonly usage: "Overview hero numbers.";
  };
  readonly "display-lg": {
    readonly size: 36;
    readonly lineHeight: 44;
    readonly usage: "The single primary figure of a screen.";
  };
} = {
  caption: {
    size: 11,
    lineHeight: 14,
    usage: "Footnotes, table column headers, badges and tags, chart axis ticks.",
  },
  label: {
    size: 12,
    lineHeight: 16,
    usage: "Secondary labels, chips and filter pills, meta lines, small buttons.",
  },
  body: {
    size: 14,
    lineHeight: 18,
    usage: "Default UI text: list rows, key-value values, inputs, tabs.",
  },
  title: {
    size: 16,
    lineHeight: 21,
    usage: "Sheet, dialog, card and section titles.",
  },
  "title-lg": {
    size: 18,
    lineHeight: 23,
    usage: "Screen-header titles and prominent in-card figures.",
  },
  headline: {
    size: 20,
    lineHeight: 26,
    usage: "Page headlines and secondary hero figures.",
  },
  "display-sm": {
    size: 24,
    lineHeight: 30,
    usage: "Large numeric figures.",
  },
  display: {
    size: 30,
    lineHeight: 36,
    usage: "Overview hero numbers.",
  },
  "display-lg": {
    size: 36,
    lineHeight: 44,
    usage: "The single primary figure of a screen.",
  },
} as const satisfies Readonly<Record<string, TypeStep>>;

/**
 * 层级刻度：浮层恒高于模态——浮层由已可见的东西触发，弹窗不可能由浮层触发。
 * toast 不在这条刻度里（sonner 自带层级）。
 */
export const Z_INDEX = { modal: 60, overlay: 70, tooltip: 80 } as const;

export const Z_INDEX_USAGE: Readonly<Record<keyof typeof Z_INDEX, string>> = {
  modal: "Dialog, alert-dialog, sheet, drawer.",
  overlay: "Popover, dropdown, select, context menu. Overlays always sit above modals.",
  tooltip: "Tooltips, above overlays. Toasts are outside this scale.",
} as const satisfies Readonly<Record<keyof typeof Z_INDEX, string>>;

/**
 * 抬升阴影（按 mode）。web 生成 `--elevation-*`，经 `@theme inline` 桥成 `shadow-*`；
 * mobile 是 RN `boxShadow` 串。dark 的层级主要靠 elevated 面色，阴影只收边。
 */
export const ELEVATION: {
  readonly overlay: {
    readonly "web-dark": "0 10px 30px -6px rgba(0, 0, 0, 0.6), 0 4px 10px -2px rgba(0, 0, 0, 0.45)";
    readonly "web-light": "0 8px 24px -6px rgba(0, 0, 0, 0.14), 0 2px 6px -2px rgba(0, 0, 0, 0.1)";
    readonly "mobile-dark": "0px 4px 16px rgba(0,0,0,0.4)";
    readonly "mobile-light": "0px 4px 16px rgba(0,0,0,0.1)";
  };
  readonly modal: {
    readonly "web-dark": "0 24px 70px -12px rgba(0, 0, 0, 0.55), 0 8px 22px -8px rgba(0, 0, 0, 0.4)";
    readonly "web-light": "0 24px 70px -18px rgba(0, 0, 0, 0.22)";
    readonly "mobile-dark": "none";
    readonly "mobile-light": "0px -2px 24px rgba(0,0,0,0.12)";
  };
  readonly "card-hover": {
    readonly "web-dark": "none";
    readonly "web-light": "0 6px 18px rgba(20, 40, 35, 0.1)";
    readonly "mobile-dark": Absent;
    readonly "mobile-light": Absent;
  };
} = {
  overlay: {
    "web-dark": "0 10px 30px -6px rgba(0, 0, 0, 0.6), 0 4px 10px -2px rgba(0, 0, 0, 0.45)",
    "web-light": "0 8px 24px -6px rgba(0, 0, 0, 0.14), 0 2px 6px -2px rgba(0, 0, 0, 0.1)",
    "mobile-dark": "0px 4px 16px rgba(0,0,0,0.4)",
    "mobile-light": "0px 4px 16px rgba(0,0,0,0.1)",
  },
  modal: {
    "web-dark": "0 24px 70px -12px rgba(0, 0, 0, 0.55), 0 8px 22px -8px rgba(0, 0, 0, 0.4)",
    "web-light": "0 24px 70px -18px rgba(0, 0, 0, 0.22)",
    "mobile-dark": "none",
    "mobile-light": "0px -2px 24px rgba(0,0,0,0.12)",
  },
  "card-hover": {
    "web-dark": "none",
    "web-light": "0 6px 18px rgba(20, 40, 35, 0.1)",
    "mobile-dark": absent("mobile 无 hover"),
    "mobile-light": absent("mobile 无 hover"),
  },
} as const satisfies Readonly<Record<string, ModeValues>>;

export const ELEVATION_USAGE: Readonly<Record<keyof typeof ELEVATION, string>> = {
  overlay: "Popover, dropdown, tooltip, toast.",
  modal: "Dialog, sheet. One step above overlay.",
  "card-hover": "Card hover. Web dark relies on the card-hover surface lift instead.",
} as const satisfies Readonly<Record<keyof typeof ELEVATION, string>>;
