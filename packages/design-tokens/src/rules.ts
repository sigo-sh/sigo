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
  banner: 18,
  sheet: 20,
  grouped: 22,
  full: 999,
} as const;

export const RADIUS_USAGE: Readonly<Record<keyof typeof RADIUS, string>> = {
  xs: "Fixed: small marks, inner tiles of tight nests.",
  sm: "Fixed: small inline containers.",
  md: "Fixed: compact containers and compact input shells.",
  lg: "Fixed: containers.",
  xl: "Fixed: text input shells (Field, amount / price boxes).",
  card: "Fixed: cards, tall input shells.",
  banner: "Fixed: inline status banners above the terminal (connection lost).",
  sheet: "Fixed: bottom-sheet top corners.",
  grouped:
    "Fixed: iOS inset grouped radius (IOS_METRICS grouped-radius) for state cards and glass banners.",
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
 * web 圆角档（决策 0056）。同心规则：外层 → 内层一律减 `CONCENTRIC_INSET`，
 * 同一层的兄弟表面取同一档；固定高度控件一律胶囊。
 *
 * 生成 `--radius-<name>` 与 Tailwind `rounded-<name>`。主题里清空 Tailwind 默认档
 * （`--radius-*: initial`），`rounded-lg` / `rounded` / `rounded-full` 一类不再可用，只认这里的名字。
 */
export const CONCENTRIC_INSET = 6;

export const WEB_RADIUS = {
  panel: 16,
  card: 12,
  // row = panel − inset，inner = card − inset；isolatedDeclarations 不允许在这里调函数，tokens.test.ts 断言。
  row: 10,
  inner: 6,
  bubble: 24,
} as const;

export const WEB_RADIUS_USAGE: Readonly<
  Record<keyof typeof WEB_RADIUS | "tile" | "capsule", string>
> = {
  panel:
    "Floating surfaces in the window: sidebar, home panel, terminal pane cards, dialogs, sheets, command palette.",
  card: "Cards and groups inside a surface: content cards, inset grouped lists, menus, selects, popovers, toasts.",
  row: "Rows inside a panel (panel − 6): sidebar and list rows, selected fills.",
  inner:
    "Blocks nested inside a card (card − 6): menu rows, code and preview blocks, thumbnails, kbd, inline code.",
  bubble:
    "Message bubbles and the message composer: capsule at one line (CSS clamps to h/2), fixed corners once text wraps.",
  tile: "Square marks: Space tiles, icon tiles, checkboxes. 22.5% of the side, Apple app-icon proportion.",
  capsule:
    "Fixed-height controls and round marks: buttons, segmented controls, inputs, selects, badges, chips, avatars, dots.",
} as const;

/** 方形标记的比例圆角：边长 × 22.5%。百分比圆角在正方形上等于圆形角。 */
export const TILE_RADIUS = "22.5%";

/** 胶囊：大于任何控件高度的一半，浏览器按 h/2 收敛。 */
export const CAPSULE_RADIUS = "9999px";

export interface WebRadiusDeclaration {
  readonly name: string;
  readonly value: string;
  readonly usage: string;
}

const px = (value: number) => `${value}px`;

/** web 壳与画板样式表产出的圆角声明，顺序从外到内。 */
export function webRadiusDeclarations(): WebRadiusDeclaration[] {
  return [
    ...(["panel", "card", "row", "inner", "bubble"] as const).map((name) => ({
      name,
      value: px(WEB_RADIUS[name]),
      usage: WEB_RADIUS_USAGE[name],
    })),
    { name: "tile", value: TILE_RADIUS, usage: WEB_RADIUS_USAGE.tile },
    { name: "capsule", value: CAPSULE_RADIUS, usage: WEB_RADIUS_USAGE.capsule },
  ];
}

/**
 * web 布局 token（px）。生成 `:root` 的 `--<name>` 与 Tailwind spacing 桥接
 * （`p-panel-p`、`px-page-x`、`h-page-header-h`、`min-h-row` …）。mobile 不消费。
 */
export const WEB_LAYOUT = {
  "shell-gap": 8,
  "pane-gap": 6,
  "pane-gap-dense": 4,
  "page-x": 24,
  "page-header-h": 48,
  "section-gap": 24,
  "panel-p": 16,
  "row-dense": 28,
  row: 36,
  "row-comfy": 44,
  "qr-code": 212,
} as const;

export const WEB_LAYOUT_USAGE: Readonly<Record<keyof typeof WEB_LAYOUT, string>> = {
  "shell-gap": "Gap between the shell inset panel and the window / sidebar.",
  "pane-gap": "Gap between workspace pane cards and around them (decision 0022).",
  "pane-gap-dense":
    "Pane card gap when a tab has more than 4 panes, to keep terminal columns (decision 0022).",
  "page-x": "Page content inline padding.",
  "page-header-h": "Page header height.",
  "section-gap": "Gap between page sections.",
  "panel-p": "Panel and grouped-card padding.",
  "row-dense": "Minimum height of table and order-book rows.",
  row: "Minimum height of list and menu rows.",
  "row-comfy": "Minimum height of settings rows with a description.",
  "qr-code": "Side of the add-phone QR code tile and its status placeholders (DeskAddPhone).",
} as const satisfies Readonly<Record<keyof typeof WEB_LAYOUT, string>>;

/**
 * web 密度作用域：DeskAppearance「舒适 / 紧凑」。舒适 = `WEB_LAYOUT` 默认值；
 * 紧凑在 `[data-density="compact"]` 作用域里覆写这些布局 token（侧栏与标签行高）。
 * 画板只给了文案，紧凑值按 4px 网格各降一档。
 */
export const WEB_DENSITY = {
  compact: { row: 32, "row-dense": 24 },
} as const;

/**
 * mobile 布局 token（pt）。生成 `apps/mobile` Tailwind 的 spacing 扩展（`px-gutter` …）。web 不消费。
 */
export const MOBILE_LAYOUT = {
  gutter: 16,
  "banner-pad": 14,
  "line-gap": 3,
  "dot-offset": 5,
} as const;

export const MOBILE_LAYOUT_USAGE: Readonly<Record<keyof typeof MOBILE_LAYOUT, string>> = {
  gutter: "Screen-edge inline padding of lists and sections (Inset primitive, px-gutter).",
  "banner-pad":
    "Padding of state cards and banners (py on IOSStateOffline / LostControl, px on Reconnect).",
  "line-gap": "Gap between a card's title line and its secondary line.",
  "dot-offset": "Top offset that centres a 10pt status dot on the first body line of a state card.",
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
  // 与 RADIUS.grouped 同值（isolatedDeclarations 不允许引用常量），tokens.test.ts 断言两者一致。
  "grouped-radius": 22,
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

/**
 * mobile Android（Material 3）实测尺寸（dp），与 `IOS_METRICS` 对称。
 */
export const ANDROID_METRICS = {
  "navigation-bar-height": 80,
  "navigation-bar-bottom": 12,
  "top-app-bar-height": 64,
  "list-item-height": 72,
} as const;

export const ANDROID_METRICS_USAGE: Readonly<Record<keyof typeof ANDROID_METRICS, string>> = {
  "navigation-bar-height": "M3 NavigationBar height, without the system navigation inset.",
  "navigation-bar-bottom":
    "M3 NavigationBar label-area bottom padding; replaced by a larger system inset when present.",
  "top-app-bar-height": "M3 small top app bar height.",
  "list-item-height":
    "M3 three-line list item minimum height (leading avatar, title, supporting text).",
} as const satisfies Readonly<Record<keyof typeof ANDROID_METRICS, string>>;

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

/** web 字号阶梯：按角色命名、px 档、每档带行高，正文基准 13（Desk / Web 画板）。 */
export const WEB_TYPE_RAMP = {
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
  "body-sm": {
    size: 12,
    lineHeight: 18,
    usage: "Sidebar rows, tabs, secondary descriptions (the most common desk text size).",
  },
  body: {
    size: 13,
    lineHeight: 18,
    usage: "Default UI text: list rows, table rows, navigation, buttons.",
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
    size: 22,
    lineHeight: 28,
    usage: "Page headlines (settings and pairing pages).",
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
} as const;

/** web 产物的 rem 换算（root 16px）。 */
export function webRem(px: number): string {
  return `${px / 16}rem`;
}

/**
 * mobile 字号阶梯：语义名两端相同，值按 OS 投影。
 * - ios：Apple text styles（caption1 12/16、footnote 13/18、subheadline 15/20、headline 17/22、
 *   title3 20/25、title2 22/28、title1 28/34、largeTitle 34/41）。caption2 11/13 与 callout 16/21
 *   没有对应语义名，画板里只零星出现。`caption-sm` 是标签栏条目字（UITabBarItem 10pt），
 *   `keycap` 是终端按键栏的等宽键面字（不叫 key，免得和颜色槽 fill-key 混读）（IOSTerminal 画板 14px），两者都不是 Apple text style。
 * - android：Material 3 type scale（labelSmall 11/16、bodySmall 12/16、bodyMedium 14/20、
 *   titleMedium 16/24、titleLarge 22/28、headlineSmall 24/32、headlineMedium 28/36、
 *   headlineLarge 32/40、displaySmall 36/44）。
 */
export const MOBILE_TYPE_RAMP = {
  ios: {
    "caption-sm": {
      size: 10,
      lineHeight: 12,
      usage: "Tab bar item labels (UITabBarItem 10pt, IOSInbox floating tab bar).",
    },
    caption: {
      size: 12,
      lineHeight: 16,
      usage: "caption1: footnotes, table column headers, badges and tags.",
    },
    label: {
      size: 13,
      lineHeight: 18,
      usage: "footnote: secondary labels, meta lines, section headers, small buttons.",
    },
    keycap: {
      size: 14,
      lineHeight: 18,
      usage: "Terminal key-bar glyphs, monospace (IOSTerminal key caps).",
    },
    body: {
      size: 15,
      lineHeight: 20,
      usage: "subheadline: default UI text, list row subtitles, inputs.",
    },
    callout: {
      size: 16,
      lineHeight: 21,
      usage: "callout: emphasized single-line card text (IOSInbox handoff card).",
    },
    title: {
      size: 17,
      lineHeight: 22,
      usage: "headline / body: list row titles, sheet and card titles.",
    },
    "title-lg": {
      size: 20,
      lineHeight: 25,
      usage: "title3: screen-header titles and prominent in-card figures.",
    },
    headline: {
      size: 22,
      lineHeight: 28,
      usage: "title2: page headlines.",
    },
    "display-sm": {
      size: 28,
      lineHeight: 34,
      usage: "title1: large figures.",
    },
    display: {
      size: 34,
      lineHeight: 41,
      usage: "largeTitle: navigation large titles.",
    },
    "display-lg": {
      size: 34,
      lineHeight: 41,
      usage: "largeTitle: the single primary figure of a screen (no larger Apple style).",
    },
  },
  android: {
    "caption-sm": {
      size: 11,
      lineHeight: 16,
      usage: "labelSmall: the smallest M3 step; Android has no 10sp tab label.",
    },
    caption: {
      size: 11,
      lineHeight: 16,
      usage: "labelSmall: footnotes, badges and tags.",
    },
    label: {
      size: 12,
      lineHeight: 16,
      usage: "bodySmall: secondary labels, meta lines, small buttons.",
    },
    keycap: {
      size: 14,
      lineHeight: 20,
      usage: "bodyMedium: terminal key-bar glyphs, monospace.",
    },
    body: {
      size: 14,
      lineHeight: 20,
      usage: "bodyMedium: default UI text, list row supporting text, inputs.",
    },
    callout: {
      size: 16,
      lineHeight: 24,
      usage: "bodyLarge: emphasized single-line card text.",
    },
    title: {
      size: 16,
      lineHeight: 24,
      usage: "titleMedium: list row titles, sheet and card titles.",
    },
    "title-lg": {
      size: 22,
      lineHeight: 28,
      usage: "titleLarge: top app bar titles.",
    },
    headline: {
      size: 24,
      lineHeight: 32,
      usage: "headlineSmall: page headlines.",
    },
    "display-sm": {
      size: 28,
      lineHeight: 36,
      usage: "headlineMedium: large figures.",
    },
    display: {
      size: 32,
      lineHeight: 40,
      usage: "headlineLarge: hero numbers.",
    },
    "display-lg": {
      size: 36,
      lineHeight: 44,
      usage: "displaySmall: the single primary figure of a screen.",
    },
  },
} as const;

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

const ELEVATION_PREFIX = "elevation-";

/** 阴影档的 CSS token 名：`lift` → `elevation-lift`。 */
export function elevationTokenName(level: string): string {
  return `${ELEVATION_PREFIX}${level}`;
}

/** CSS token 名里的阴影档：`elevation-lift` → `lift`。 */
export function elevationLevel(tokenName: string): string {
  return tokenName.startsWith(ELEVATION_PREFIX)
    ? tokenName.slice(ELEVATION_PREFIX.length)
    : tokenName;
}

/**
 * 抬升阴影（按 mode）。web 生成 `--elevation-*`，经 `@theme inline` 桥成 `shadow-*`；
 * mobile 是 RN `boxShadow` 串。dark 的层级主要靠 elevated 面色，阴影只收边。
 */
export const ELEVATION: {
  readonly overlay: {
    readonly "web-dark": "0 10px 30px -6px rgba(0, 0, 0, 0.6), 0 4px 10px -2px rgba(0, 0, 0, 0.45)";
    readonly "web-light": "0 8px 24px -6px rgba(0, 0, 0, 0.14), 0 2px 6px -2px rgba(0, 0, 0, 0.1)";
    readonly "ios-dark": "0px 4px 16px rgba(0,0,0,0.4)";
    readonly "ios-light": "0px 4px 16px rgba(0,0,0,0.1)";
    readonly "android-dark": "0px 4px 16px rgba(0,0,0,0.4)";
    readonly "android-light": "0px 4px 16px rgba(0,0,0,0.1)";
  };
  readonly modal: {
    readonly "web-dark": "0 24px 70px -12px rgba(0, 0, 0, 0.55), 0 8px 22px -8px rgba(0, 0, 0, 0.4)";
    readonly "web-light": "0 24px 70px -18px rgba(0, 0, 0, 0.22)";
    readonly "ios-dark": "none";
    readonly "ios-light": "0px -2px 24px rgba(0,0,0,0.12)";
    readonly "android-dark": "none";
    readonly "android-light": "0px -2px 24px rgba(0,0,0,0.12)";
  };
  readonly "card-hover": {
    readonly "web-dark": "none";
    readonly "web-light": "0 6px 18px rgba(20, 40, 35, 0.1)";
    readonly "ios-dark": Absent;
    readonly "ios-light": Absent;
    readonly "android-dark": Absent;
    readonly "android-light": Absent;
  };
  readonly lift: {
    readonly "web-dark": "inset 0 1px 0 rgba(255, 255, 255, 0.05), 0 0 0 1px rgba(255, 255, 255, 0.1), 0 10px 28px rgba(0, 0, 0, 0.55)";
    readonly "web-light": "0 0 0 1px rgba(0, 0, 0, 0.06), 0 1px 2px rgba(0, 0, 0, 0.05), 0 8px 24px rgba(0, 0, 0, 0.08)";
    readonly "ios-dark": "inset 0 1px 0 rgba(255, 255, 255, 0.05), 0 0 0 1px rgba(255, 255, 255, 0.1), 0 10px 28px rgba(0, 0, 0, 0.55)";
    readonly "ios-light": "0 0 0 1px rgba(0, 0, 0, 0.06), 0 1px 2px rgba(0, 0, 0, 0.05), 0 8px 24px rgba(0, 0, 0, 0.08)";
    readonly "android-dark": "inset 0 1px 0 rgba(255, 255, 255, 0.05), 0 0 0 1px rgba(255, 255, 255, 0.1), 0 10px 28px rgba(0, 0, 0, 0.55)";
    readonly "android-light": "0 0 0 1px rgba(0, 0, 0, 0.06), 0 1px 2px rgba(0, 0, 0, 0.05), 0 8px 24px rgba(0, 0, 0, 0.08)";
  };
  readonly rest: {
    readonly "web-dark": "0 0 0 1px rgba(255, 255, 255, 0.06)";
    readonly "web-light": "0 0 0 1px rgba(0, 0, 0, 0.06)";
    readonly "ios-dark": "0 0 0 1px rgba(255, 255, 255, 0.06)";
    readonly "ios-light": "0 0 0 1px rgba(0, 0, 0, 0.06)";
    readonly "android-dark": "0 0 0 1px rgba(255, 255, 255, 0.06)";
    readonly "android-light": "0 0 0 1px rgba(0, 0, 0, 0.06)";
  };
  readonly sidebar: {
    readonly "web-dark": "inset 0 1px 0 rgba(255, 255, 255, 0.05), 0 0 0 0.5px rgba(255, 255, 255, 0.07), 0 0 0 1px rgba(255, 255, 255, 0.1), 0 10px 28px rgba(0, 0, 0, 0.55)";
    readonly "web-light": "0 0 0 0.5px rgba(0, 0, 0, 0.07), 0 0 0 1px rgba(0, 0, 0, 0.06), 0 1px 2px rgba(0, 0, 0, 0.05), 0 8px 24px rgba(0, 0, 0, 0.08)";
    readonly "ios-dark": Absent;
    readonly "ios-light": Absent;
    readonly "android-dark": Absent;
    readonly "android-light": Absent;
  };
  readonly floating: {
    readonly "web-dark": Absent;
    readonly "web-light": Absent;
    readonly "ios-dark": "0px 8px 30px rgba(0,0,0,0.25)";
    readonly "ios-light": "0px 8px 30px rgba(0,0,0,0.25)";
    readonly "android-dark": Absent;
    readonly "android-light": Absent;
  };
} = {
  overlay: {
    "web-dark": "0 10px 30px -6px rgba(0, 0, 0, 0.6), 0 4px 10px -2px rgba(0, 0, 0, 0.45)",
    "web-light": "0 8px 24px -6px rgba(0, 0, 0, 0.14), 0 2px 6px -2px rgba(0, 0, 0, 0.1)",
    "ios-dark": "0px 4px 16px rgba(0,0,0,0.4)",
    "ios-light": "0px 4px 16px rgba(0,0,0,0.1)",
    "android-dark": "0px 4px 16px rgba(0,0,0,0.4)",
    "android-light": "0px 4px 16px rgba(0,0,0,0.1)",
  },
  modal: {
    "web-dark": "0 24px 70px -12px rgba(0, 0, 0, 0.55), 0 8px 22px -8px rgba(0, 0, 0, 0.4)",
    "web-light": "0 24px 70px -18px rgba(0, 0, 0, 0.22)",
    "ios-dark": "none",
    "ios-light": "0px -2px 24px rgba(0,0,0,0.12)",
    "android-dark": "none",
    "android-light": "0px -2px 24px rgba(0,0,0,0.12)",
  },
  "card-hover": {
    "web-dark": "none",
    "web-light": "0 6px 18px rgba(20, 40, 35, 0.1)",
    "ios-dark": absent("No pointer hover on mobile"),
    "ios-light": absent("No pointer hover on mobile"),
    "android-dark": absent("No pointer hover on mobile"),
    "android-light": absent("No pointer hover on mobile"),
  },
  lift: {
    "web-dark":
      "inset 0 1px 0 rgba(255, 255, 255, 0.05), 0 0 0 1px rgba(255, 255, 255, 0.1), 0 10px 28px rgba(0, 0, 0, 0.55)",
    "web-light":
      "0 0 0 1px rgba(0, 0, 0, 0.06), 0 1px 2px rgba(0, 0, 0, 0.05), 0 8px 24px rgba(0, 0, 0, 0.08)",
    "ios-dark":
      "inset 0 1px 0 rgba(255, 255, 255, 0.05), 0 0 0 1px rgba(255, 255, 255, 0.1), 0 10px 28px rgba(0, 0, 0, 0.55)",
    "ios-light":
      "0 0 0 1px rgba(0, 0, 0, 0.06), 0 1px 2px rgba(0, 0, 0, 0.05), 0 8px 24px rgba(0, 0, 0, 0.08)",
    "android-dark":
      "inset 0 1px 0 rgba(255, 255, 255, 0.05), 0 0 0 1px rgba(255, 255, 255, 0.1), 0 10px 28px rgba(0, 0, 0, 0.55)",
    "android-light":
      "0 0 0 1px rgba(0, 0, 0, 0.06), 0 1px 2px rgba(0, 0, 0, 0.05), 0 8px 24px rgba(0, 0, 0, 0.08)",
  },
  rest: {
    "web-dark": "0 0 0 1px rgba(255, 255, 255, 0.06)",
    "web-light": "0 0 0 1px rgba(0, 0, 0, 0.06)",
    "ios-dark": "0 0 0 1px rgba(255, 255, 255, 0.06)",
    "ios-light": "0 0 0 1px rgba(0, 0, 0, 0.06)",
    "android-dark": "0 0 0 1px rgba(255, 255, 255, 0.06)",
    "android-light": "0 0 0 1px rgba(0, 0, 0, 0.06)",
  },
  sidebar: {
    "web-dark":
      "inset 0 1px 0 rgba(255, 255, 255, 0.05), 0 0 0 0.5px rgba(255, 255, 255, 0.07), 0 0 0 1px rgba(255, 255, 255, 0.1), 0 10px 28px rgba(0, 0, 0, 0.55)",
    "web-light":
      "0 0 0 0.5px rgba(0, 0, 0, 0.07), 0 0 0 1px rgba(0, 0, 0, 0.06), 0 1px 2px rgba(0, 0, 0, 0.05), 0 8px 24px rgba(0, 0, 0, 0.08)",
    "ios-dark": absent("iPad sidebar sits flush against the edge and does not float"),
    "ios-light": absent("iPad sidebar sits flush against the edge and does not float"),
    "android-dark": absent("Android has no floating sidebar"),
    "android-light": absent("Android has no floating sidebar"),
  },
  floating: {
    "web-dark": absent("Web has no floating glass controls"),
    "web-light": absent("Web has no floating glass controls"),
    "ios-dark": "0px 8px 30px rgba(0,0,0,0.25)",
    "ios-light": "0px 8px 30px rgba(0,0,0,0.25)",
    "android-dark": absent(
      "Android tab bar is docked to the bottom (M3 NavigationBar), not floating",
    ),
    "android-light": absent(
      "Android tab bar is docked to the bottom (M3 NavigationBar), not floating",
    ),
  },
} as const satisfies Readonly<Record<string, ModeValues>>;

export const ELEVATION_USAGE: Readonly<Record<keyof typeof ELEVATION, string>> = {
  overlay: "Popover, dropdown, tooltip, toast.",
  modal: "Dialog, sheet. One step above overlay.",
  "card-hover": "Card hover. Web dark relies on the card-hover surface lift instead.",
  lift: "Focused pane card: brighter card surface lifted above the others (dark adds a top inner highlight).",
  rest: "Unfocused pane card and grouped settings cards: a neutral 1px ring, no drop shadow.",
  sidebar:
    "Floating panel inside the window (desktop sidebar, home panel): a line-hair 0.5px edge plus the lift shadow (decision 0055).",
  floating: "Floating glass that hovers over content: the iOS floating tab bar (IOSInbox).",
} as const satisfies Readonly<Record<keyof typeof ELEVATION, string>>;
