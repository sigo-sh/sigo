/**
 * 语义层：语义 token × mode。token 名 = web 的 CSS 变量名 `--<name>`，
 * mobile 同名的 camelCase 键由生成器机械投影。
 *
 * 语义名只讲用途，不带平台名；平台差异只写在 mode 值里（web / ios / android × dark / light）。
 * 值来自 `docs/design` 三族画板，见 `primitives.ts`。
 */
import type { ContrastRequirement } from "./contrast.ts";
import { absent, type Absent, type ModeValues, type TokenValue } from "./modes.ts";
import {
  ANDROID,
  CARD_SCHEME,
  type FamilyPalette,
  foregroundWash,
  IOS,
  IOS_NEEDS_RING,
  mix,
  MOBILE_FILLS,
  ref,
  TERMINAL,
  TILES,
  WEB,
  WEB_FILLS,
} from "./primitives.ts";

export interface ColorToken {
  /** 用途说明（英文），随生成产物进入设计系统清单。 */
  readonly usage: string;
  readonly values: ModeValues;
  /** web 有值时默认桥接成 Tailwind `--color-<name>`；只做局部槽覆写的写 `false`。 */
  readonly bridge?: false;
  /** 文字 / 图标类槽声明自己画在哪些面上，通用对比度闸逐 mode 断言。 */
  readonly contrast?: ContrastRequirement;
}

type Pair = readonly [dark: TokenValue, light: TokenValue];

const NOT_ON_WEB = absent("Desk / Web 画板没有这个面");
const NOT_ON_ANDROID = absent("Android 画板没有这个面；M3 用 surface-container / state layer");
const NOT_ON_MOBILE: Pair = [
  absent("mobile 没有这个 UI 面（桌面专用）"),
  absent("mobile 没有这个 UI 面（桌面专用）"),
];

/** 六档并排：web / ios / android 各一对 [dark, light]。 */
function modes(web: Pair, ios: Pair, android: Pair): ModeValues {
  return {
    "web-dark": web[0],
    "web-light": web[1],
    "ios-dark": ios[0],
    "ios-light": ios[1],
    "android-dark": android[0],
    "android-light": android[1],
  };
}

/** 三端同值。 */
function same(dark: string, light: string = dark): ModeValues {
  return modes([dark, light], [dark, light], [dark, light]);
}

/** 三族画板里同一个键。 */
function family(key: keyof FamilyPalette): ModeValues {
  return modes(
    [WEB.dark[key], WEB.light[key]],
    [IOS.dark[key], IOS.light[key]],
    [ANDROID.dark[key], ANDROID.light[key]],
  );
}

/** web 独有槽：mobile 不产出。 */
function webOnly(dark: string, light: string = dark): ModeValues {
  return modes([dark, light], NOT_ON_MOBILE, NOT_ON_MOBILE);
}

/** iOS 独有槽。 */
function iosOnly(dark: string, light: string, android: Absent = NOT_ON_ANDROID): ModeValues {
  return modes([NOT_ON_WEB, NOT_ON_WEB], [dark, light], [android, android]);
}

function tile(index: 0 | 1 | 2 | 3, part: "fill" | "foreground"): ModeValues {
  return modes(
    [TILES.web.dark[index][part], TILES.web.light[index][part]],
    [TILES.ios.dark[index][part], TILES.ios.light[index][part]],
    [TILES.android.dark[index][part], TILES.android.light[index][part]],
  );
}

const TILE_NAMES = ["green", "cyan", "pink", "amber"] as const;

function tileFill(index: 0 | 1 | 2 | 3): ColorToken {
  return {
    usage: `Space initial square fill, ${TILE_NAMES[index]}.`,
    values: tile(index, "fill"),
  };
}

function tileForeground(index: 0 | 1 | 2 | 3): ColorToken {
  const fill = `tile-${index + 1}`;
  return {
    usage: `Space initial letter on ${fill}.`,
    values: tile(index, "foreground"),
    contrast: {
      on: [
        { tint: fill, over: "background" },
        { tint: fill, over: "card" },
      ],
      role: "text",
    },
  };
}

/** 状态色（等你处理 / 进行中 / 已完成）：圆点、图标与短标签，3:1。 */
const STATUS_CONTRAST: ContrastRequirement = {
  on: ["background", "card", "ground", "card-dim"],
  role: "icon",
};

/** 语义色 token 名，也是 web 的 CSS 变量名 `--<name>`。 */
export type ColorTokenName =
  | "background"
  | "grouped-background"
  | "ground"
  | "foreground"
  | "card"
  | "card-dim"
  | "card-plain"
  | "card-foreground"
  | "popover"
  | "popover-foreground"
  | "modal"
  | "sidebar"
  | "primary"
  | "primary-foreground"
  | "primary-dim"
  | "muted-foreground"
  | "text-3"
  | "request-text"
  | "hair"
  | "border"
  | "input"
  | "selected"
  | "hover"
  | "accent"
  | "accent-foreground"
  | "accent-dim"
  | "accent-dim-foreground"
  | "ring"
  | "pane-focus-ring"
  | "pane-focus-head"
  | "status-attention"
  | "status-attention-dim"
  | "status-active"
  | "status-active-dim"
  | "status-done"
  | "status-done-dim"
  | "status-idle"
  | "needs-ring"
  | "destructive"
  | "destructive-foreground"
  | "badge"
  | "scrim"
  | "glass"
  | "glass-edge"
  | "glass-highlight"
  | "key"
  | "key-active"
  | "terminal-background"
  | "terminal-foreground"
  | "terminal-dim"
  | "tile-1"
  | "tile-1-foreground"
  | "tile-2"
  | "tile-2-foreground"
  | "tile-3"
  | "tile-3-foreground"
  | "tile-4"
  | "tile-4-foreground"
  | "input-well-edge"
  | "input-well-edge-focus"
  | "control-edge"
  | "scrollbar-thumb"
  | "scrollbar-thumb-hover"
  | "tooltip"
  | "tooltip-foreground"
  | "card-edge"
  | "overlay-ring"
  | "overlay-border"
  | "fill"
  | "fill-2"
  | "fill-3"
  | "seg-bg"
  | "seg-on"
  | "chip"
  | "float"
  | "disabled-text"
  | "switch-track-off"
  | "switch-track-on"
  | "switch-thumb-off";

export const COLOR_TOKENS: Readonly<Record<ColorTokenName, ColorToken>> = {
  // —— 面 ——
  background: {
    usage:
      "Page canvas, the lowest surface. Web is near-black / white; iOS is pure black / white; Android is the M3 surface.",
    values: family("background"),
  },
  "grouped-background": {
    usage:
      "Canvas behind inset grouped lists (iOS settings-style screens). Android falls back to background.",
    values: modes(
      [NOT_ON_WEB, NOT_ON_WEB],
      [IOS.dark.groupedBackground, IOS.light.groupedBackground],
      [ref("background"), ref("background")],
    ),
  },
  ground: {
    usage:
      "Window ground of the pane-card layout: sidebar, tab bar, status bar and the gaps between cards sit directly on it.",
    values: same(CARD_SCHEME.dark.ground, CARD_SCHEME.light.ground),
  },
  foreground: {
    usage: "Primary text and icons on background, card, popover and modal.",
    values: family("foreground"),
    contrast: { on: ["background", "card", "modal", "ground", "card-dim", "seg-on"], role: "text" },
  },
  card: {
    usage:
      "Raised panels and grouped sections (web --surface, iOS card, Android surface-container).",
    values: family("card"),
  },
  "card-dim": {
    usage:
      "Unfocused pane card surface. Focus is the brighter card surface plus the lift shadow; content never dims.",
    values: same(CARD_SCHEME.dark.cardDim, CARD_SCHEME.light.cardDim),
  },
  "card-plain": {
    usage:
      "Card on a plain (non-grouped) mobile page, e.g. the iOS Inbox handoff card (iOS secondarySystemBackground). Android falls back to card.",
    values: modes(
      [NOT_ON_WEB, NOT_ON_WEB],
      [IOS.dark.card, IOS.light.groupedBackground],
      [ref("card"), ref("card")],
    ),
  },
  "card-foreground": {
    usage: "Text on card.",
    values: same(ref("foreground")),
  },
  popover: {
    usage: "Overlay surface: dropdown, select, popover, context menu, command palette.",
    values: webOnly(WEB.dark.popover, WEB.light.popover),
  },
  "popover-foreground": {
    usage: "Text on popover.",
    values: webOnly(ref("foreground")),
  },
  modal: {
    usage:
      "Raised surface for dialogs and sheets (web --raised, iOS sheet, Android surface-container-high).",
    values: family("modal"),
  },
  sidebar: {
    usage: "Sidebar surface (desktop panel, iPad sidebar).",
    values: modes(
      [WEB.dark.sidebar, WEB.light.sidebar],
      [IOS.dark.sidebar, IOS.light.sidebar],
      [NOT_ON_ANDROID, NOT_ON_ANDROID],
    ),
  },

  // —— 文字与线 ——
  "muted-foreground": {
    usage: "Secondary text: labels, column headers, timestamps.",
    values: family("muted"),
    // ground 不进通用闸：iOS 浅色次要文字在 MainCards 的 ground 上只有 4.36:1，mobile 还没有画在 ground 上的界面；
    // web 的 ground 配对由「web 卡片方案」单测断言。
    contrast: { on: ["background", "card", "card-dim", "seg-on"], role: "text" },
  },
  "text-3": {
    usage: "Tertiary text and idle status. Never for essential information.",
    values: family("text3"),
    contrast: { on: ["background", "card", "ground", "card-dim"], role: "icon" },
  },
  "request-text": {
    usage:
      "Excerpt of a pending request in an Inbox row: primary text on iOS (IOSInbox), secondary on Android (AndroidInbox on-surface-variant).",
    values: modes(
      [NOT_ON_WEB, NOT_ON_WEB],
      [ref("foreground"), ref("foreground")],
      [ref("muted-foreground"), ref("muted-foreground")],
    ),
    contrast: { on: ["background", "card"], role: "text" },
  },
  hair: {
    usage: "Hairline divider that reads on any surface (iOS separator, Android outline-variant).",
    values: family("hair"),
  },
  border: {
    usage: "Control and container borders.",
    values: family("border"),
  },
  input: {
    usage: "Generic input border.",
    values: same(ref("border")),
  },
  selected: {
    usage:
      "Neutral selected-row fill (desktop, iPhone). The iPad sidebar selection uses accent-dim instead.",
    values: modes(
      [WEB.dark.selected, WEB.light.selected],
      [IOS.dark.selected, IOS.light.selected],
      [NOT_ON_ANDROID, NOT_ON_ANDROID],
    ),
  },
  hover: {
    usage: "Pointer hover fill on rows and ghost controls.",
    values: webOnly(WEB.dark.hover, WEB.light.hover),
  },

  // —— 动作与强调 ——
  primary: {
    usage:
      "Primary button fill. Web is the neutral high-contrast --btn; iOS and Android use the accent.",
    values: modes(
      [WEB.dark.primary, WEB.light.primary],
      [ref("accent"), ref("accent")],
      [ref("accent"), ref("accent")],
    ),
  },
  "primary-foreground": {
    usage: "Text on primary fills.",
    values: modes(
      [WEB.dark.primaryForeground, WEB.light.primaryForeground],
      [ref("accent-foreground"), ref("accent-foreground")],
      [ref("accent-foreground"), ref("accent-foreground")],
    ),
    contrast: { on: ["primary"], role: "text" },
  },
  "primary-dim": {
    usage: "Primary at low alpha for tinted fills.",
    values: modes(
      [mix("transparent", ref("primary"), 14), mix("transparent", ref("primary"), 12)],
      [ref("accent-dim"), ref("accent-dim")],
      [ref("accent-dim"), ref("accent-dim")],
    ),
  },
  accent: {
    usage:
      "Brand indigo: links, focus, the selected tab, toggles, the iPad sidebar selection. Never a status.",
    values: family("accent"),
    contrast: { on: ["background", "card", "ground", "card-dim"], role: "icon" },
  },
  "accent-foreground": {
    usage: "Text and icons on an accent fill.",
    values: family("accentForeground"),
    contrast: { on: ["accent"], role: "text" },
  },
  "accent-dim": {
    usage: "Accent tinted fill: selected chip, iPad sidebar selection, Android primary-container.",
    values: family("accentDim"),
  },
  "accent-dim-foreground": {
    usage:
      "Icons and text on an accent-dim fill: the selected Android navigation icon (M3 on-secondary-container). Web and iOS follow the accent.",
    values: modes(
      [ref("accent"), ref("accent")],
      [ref("accent"), ref("accent")],
      [ANDROID.dark.onAccentDim, ANDROID.light.onAccentDim],
    ),
    contrast: { on: ["accent-dim"], role: "icon" },
  },
  ring: {
    usage: "Focus ring. Follows the accent.",
    values: same(ref("accent")),
  },
  "pane-focus-ring": {
    usage: "Inner stroke of the focused workspace pane (60% accent).",
    values: webOnly(WEB.dark.paneFocusRing, WEB.light.paneFocusRing),
  },
  "pane-focus-head": {
    usage: "Tinted header bar of the focused workspace pane.",
    values: webOnly(WEB.dark.paneFocusHead, WEB.light.paneFocusHead),
  },

  // —— 状态（四态，平台原生色） ——
  "status-attention": {
    usage: "Needs you (等你处理): approvals, questions, errors waiting for input.",
    values: family("attention"),
    contrast: STATUS_CONTRAST,
  },
  "status-attention-dim": {
    usage: "Tinted fill behind needs-you rows and badges.",
    values: family("attentionDim"),
  },
  "status-active": {
    usage: "Agent in progress (进行中). The only blue in the UI; never for links or focus.",
    values: family("active"),
    contrast: STATUS_CONTRAST,
  },
  "status-active-dim": {
    usage: "Tinted fill behind in-progress badges.",
    values: family("activeDim"),
  },
  "status-done": {
    usage: "Finished (已完成).",
    values: family("done"),
    contrast: STATUS_CONTRAST,
  },
  "status-done-dim": {
    usage: "Tinted fill behind finished badges.",
    values: family("doneDim"),
  },
  "status-idle": {
    usage: "Idle (空闲): the tertiary text colour.",
    values: same(ref("text-3")),
  },
  "needs-ring": {
    usage:
      "Low-saturation ring around a pane card that needs you, focused or not. iOS follows the system orange.",
    values: modes(
      [CARD_SCHEME.dark.needsRing, CARD_SCHEME.light.needsRing],
      [IOS_NEEDS_RING.dark, IOS_NEEDS_RING.light],
      [CARD_SCHEME.dark.needsRing, CARD_SCHEME.light.needsRing],
    ),
  },
  destructive: {
    usage: "Destructive actions and error states.",
    values: family("destructive"),
    contrast: { on: ["background", "card", "ground", "card-dim"], role: "icon" },
  },
  "destructive-foreground": {
    usage: "Text on destructive fills.",
    values: family("destructiveForeground"),
  },
  badge: {
    usage: "iOS unread / count badge fill (system red).",
    values: iosOnly(IOS.dark.badge, IOS.light.badge),
  },
  scrim: {
    usage: "Modal and sheet scrim.",
    values: family("scrim"),
  },

  // —— iOS 材质与键帽 ——
  glass: {
    usage:
      "Translucent fallback for floating bars below iOS 26 (iOS 26+ uses the native glassEffect).",
    values: iosOnly(IOS.dark.glass, IOS.light.glass),
  },
  "glass-edge": {
    usage: "Outer hairline of a glass surface.",
    values: iosOnly(IOS.dark.glassEdge, IOS.light.glassEdge),
  },
  "glass-highlight": {
    usage: "Top inner highlight of a glass surface.",
    values: iosOnly(IOS.dark.glassHighlight, IOS.light.glassHighlight),
  },
  key: {
    usage: "Quick-reply and accessory keycap fill.",
    values: modes(
      [NOT_ON_WEB, NOT_ON_WEB],
      [IOS.dark.key, IOS.light.key],
      [IOS.dark.key, IOS.light.key],
    ),
  },
  "key-active": {
    usage: "Keycap fill while pressed.",
    values: modes(
      [NOT_ON_WEB, NOT_ON_WEB],
      [IOS.dark.keyActive, IOS.light.keyActive],
      [IOS.dark.keyActive, IOS.light.keyActive],
    ),
  },

  // —— 终端画布 ——
  "terminal-background": {
    usage: "Terminal canvas. Follows the theme.",
    values: same(TERMINAL.dark.background, TERMINAL.light.background),
  },
  "terminal-foreground": {
    usage: "Terminal default text.",
    values: same(TERMINAL.dark.foreground, TERMINAL.light.foreground),
    contrast: { on: ["terminal-background"], role: "text" },
  },
  "terminal-dim": {
    usage: "Terminal dim text (prompts, faint output).",
    values: same(TERMINAL.dark.dim, TERMINAL.light.dim),
    contrast: { on: ["terminal-background"], role: "text" },
  },

  // —— Space 首字母方块 ——
  "tile-1": tileFill(0),
  "tile-1-foreground": tileForeground(0),
  "tile-2": tileFill(1),
  "tile-2-foreground": tileForeground(1),
  "tile-3": tileFill(2),
  "tile-3-foreground": tileForeground(2),
  "tile-4": tileFill(3),
  "tile-4-foreground": tileForeground(3),

  // —— 控件 ——
  "input-well-edge": {
    usage: "Input-well border at rest: foreground at 11% alpha.",
    values: same(foregroundWash(11)),
  },
  "input-well-edge-focus": {
    usage: "Input-well border while focused: foreground at 26% alpha.",
    values: same(foregroundWash(26)),
  },
  "control-edge": {
    usage: "Unchecked checkbox and radio ring drawn on a transparent fill.",
    values: same(foregroundWash(32), foregroundWash(30)),
  },
  "scrollbar-thumb": {
    usage: "Scrollbar thumb on a transparent track.",
    values: same(foregroundWash(13), foregroundWash(16)),
    bridge: false,
  },
  "scrollbar-thumb-hover": {
    usage: "Scrollbar thumb on hover.",
    values: same(foregroundWash(24), foregroundWash(28)),
    bridge: false,
  },
  tooltip: {
    usage: "Tooltip fill: web dark follows popover, web light is an inverted dark chip.",
    values: modes(
      [ref("popover"), "#18181B"],
      [ref("modal"), ref("modal")],
      [ref("modal"), ref("modal")],
    ),
  },
  "tooltip-foreground": {
    usage: "Text on tooltip.",
    values: modes(
      [ref("popover-foreground"), "#FAFAFA"],
      [ref("foreground"), ref("foreground")],
      [ref("foreground"), ref("foreground")],
    ),
    contrast: { on: ["tooltip"], role: "text" },
  },
  "card-edge": {
    usage:
      "Outer 1px edge of a page-level card (ring, not border, so it takes no layout). Transparent on web dark.",
    values: modes(
      ["rgba(0,0,0,0)", ref("border")],
      ["rgba(255,255,255,0.08)", ref("border")],
      [ref("border"), ref("border")],
    ),
  },
  "overlay-ring": {
    usage: "Outer hairline of a floating surface, translucent over any backdrop.",
    values: modes(
      [foregroundWash(9), ref("border")],
      [foregroundWash(9), foregroundWash(9)],
      [foregroundWash(9), foregroundWash(9)],
    ),
  },
  "overlay-border": {
    usage: "Dividers inside an overlay.",
    values: modes(
      [mix(ref("popover"), ref("foreground"), 18), ref("border")],
      [foregroundWash(14), foregroundWash(14)],
      [foregroundWash(14), foregroundWash(14)],
    ),
    bridge: false,
  },
  fill: {
    usage:
      "Strongest translucent fill, reads the same on any surface: active icon button, selected chip.",
    values: modes(
      [foregroundWash(WEB_FILLS.dark.fill), foregroundWash(WEB_FILLS.light.fill)],
      [MOBILE_FILLS.dark.fill, MOBILE_FILLS.light.fill],
      [MOBILE_FILLS.dark.fill, MOBILE_FILLS.light.fill],
    ),
  },
  "fill-2": {
    usage: "Regular translucent control fill: inputs, segmented tracks, secondary buttons.",
    values: modes(
      [foregroundWash(WEB_FILLS.dark.fill2), foregroundWash(WEB_FILLS.light.fill2)],
      [MOBILE_FILLS.dark.fill2, MOBILE_FILLS.light.fill2],
      [MOBILE_FILLS.dark.fill2, MOBILE_FILLS.light.fill2],
    ),
  },
  "fill-3": {
    usage: "Faintest translucent fill: skeletons and icon bases.",
    values: modes(
      [foregroundWash(WEB_FILLS.dark.fill3), foregroundWash(WEB_FILLS.light.fill3)],
      [MOBILE_FILLS.dark.fill3, MOBILE_FILLS.light.fill3],
      [MOBILE_FILLS.dark.fill3, MOBILE_FILLS.light.fill3],
    ),
  },
  "seg-bg": {
    usage:
      "Neutral track of a segmented control and neutral notice strips on cards (pane-card layout).",
    values: same(CARD_SCHEME.dark.segBg, CARD_SCHEME.light.segBg),
  },
  "seg-on": {
    usage: "Selected segment inside a seg-bg track (pane-card header 终端 | 对话 toggle).",
    values: same(CARD_SCHEME.dark.segOn, CARD_SCHEME.light.segOn),
  },
  chip: {
    usage: "Solid key inside a filled track: selected segment.",
    values: modes([ref("card"), ref("card")], ["#2C2C2E", "#FFFFFF"], [ref("modal"), ref("modal")]),
  },
  float: {
    usage: "Opaque surface for controls floating above content. Web aliases popover.",
    values: modes(
      [ref("popover"), ref("popover")],
      [ref("modal"), ref("modal")],
      [ref("modal"), ref("modal")],
    ),
    bridge: false,
  },
  "disabled-text": {
    usage: "Label of a disabled control whose fill is fill-2: only the fill dims, never the text.",
    values: same(ref("muted-foreground")),
  },
  "switch-track-off": {
    usage: "Switch track when off.",
    values: modes(
      ["rgba(255,255,255,0.16)", "rgba(0,0,0,0.14)"],
      [IOS.dark.switchTrackOff, IOS.light.switchTrackOff],
      ["#34353B", "#E3E1EA"],
    ),
  },
  "switch-track-on": {
    usage: "Switch track when on. Follows the accent.",
    values: same(ref("accent")),
  },
  "switch-thumb-off": {
    usage: "White thumb of system controls, white in every scheme.",
    values: same("#FFFFFF"),
  },
};
