import { absent, type ModeValues } from "./modes.ts";
/**
 * 语义层：语义 token × mode。token 名 = web 的 CSS 变量名 `--<name>`，
 * mobile 同名的 camelCase 键由生成器机械投影。
 *
 * 取值沿用 Berth 视觉体系（ADR-0118 / 0195 / 0223），但去掉交易涨跌、预测结果、
 * 分享卡等 Berth 业务槽。Sigo 只保留通用界面语义。
 */
import {
  CHART_RAMP,
  foregroundWash,
  mix,
  MOBILE_DARK_SURFACES as MD,
  MOBILE_FILLS,
  MOBILE_LIGHT_SURFACES as ML,
  neutral,
  ref,
  STATUS,
  tinted,
  WEB_DARK_SURFACES as WD,
  WEB_FILLS,
} from "./primitives.ts";

export interface ColorToken {
  /** 用途说明（英文），随生成产物进入设计系统清单。 */
  readonly usage: string;
  readonly values: ModeValues;
  /** web 有值时默认桥接成 Tailwind `--color-<name>`；只做局部槽覆写的写 `false`。 */
  readonly bridge?: false;
}

const NOT_ON_MOBILE = absent("mobile 没有这个 UI 面；后续 mobile 组件需要时按 mobile 梯子补值");

/** 四档并排：web dark / web light / mobile dark / mobile light。 */
function all(
  webDark: string,
  webLight: string,
  mobileDark: string,
  mobileLight: string,
): ModeValues {
  return {
    "web-dark": webDark,
    "web-light": webLight,
    "mobile-dark": mobileDark,
    "mobile-light": mobileLight,
  };
}

/** web 独有槽：mobile 暂不产出。 */
function webOnly(dark: string, light: string): ModeValues {
  return {
    "web-dark": dark,
    "web-light": light,
    "mobile-dark": NOT_ON_MOBILE,
    "mobile-light": NOT_ON_MOBILE,
  };
}

/** web 独有、两档同值的槽。 */
function webConstant(value: string): ModeValues {
  return webOnly(value, value);
}

/** 不在面梯子上的散值。 */
function oklchLiteral(components: string): string {
  return `oklch(${components})`;
}

function chart(index: 0 | 1 | 2 | 3 | 4, usage: string): ColorToken {
  return {
    usage,
    values: all(
      CHART_RAMP.dark[index],
      CHART_RAMP.light[index],
      CHART_RAMP.dark[index],
      CHART_RAMP.light[index],
    ),
  };
}

/** 语义色 token 名，也是 web 的 CSS 变量名 `--<name>`。 */
export type ColorTokenName =
  | "background"
  | "foreground"
  | "card"
  | "card-foreground"
  | "popover"
  | "popover-foreground"
  | "primary"
  | "primary-foreground"
  | "primary-dim"
  | "muted-foreground"
  | "destructive"
  | "destructive-foreground"
  | "border"
  | "input"
  | "ring"
  | "input-well-edge"
  | "input-well-edge-focus"
  | "control-edge"
  | "modal"
  | "scrollbar-thumb"
  | "scrollbar-thumb-hover"
  | "chart-1"
  | "chart-2"
  | "chart-3"
  | "chart-4"
  | "chart-5"
  | "sidebar"
  | "sidebar-foreground"
  | "sidebar-primary"
  | "sidebar-primary-foreground"
  | "sidebar-accent"
  | "sidebar-accent-foreground"
  | "sidebar-border"
  | "sidebar-ring"
  | "tooltip"
  | "tooltip-foreground"
  | "success"
  | "warning"
  | "info"
  | "working"
  | "chart-cursor-fill"
  | "card-edge"
  | "overlay-ring"
  | "overlay-border"
  | "fill"
  | "fill-2"
  | "fill-3"
  | "chip"
  | "float"
  | "hair"
  | "text-3"
  | "disabled-text"
  | "scrim"
  | "switch-track-off"
  | "switch-track-on"
  | "switch-thumb-off"
  | "chart-grid"
  | "chart-axis-text";

export const COLOR_TOKENS: Readonly<Record<ColorTokenName, ColorToken>> = {
  background: {
    usage:
      "Page canvas, the lowest surface. Web dark is a violet-tinted near-black; web light is a grey ground under white cards. Mobile follows the screen type.",
    values: all(WD.background, neutral(0.97), MD.n0, ML.canvas),
  },
  foreground: {
    usage: "Primary text and icons on background, card, popover and modal.",
    values: all(neutral(1), neutral(0.2), "#ffffff", "#1f1f1f"),
  },
  card: {
    usage: "Raised panels and grouped sections.",
    values: all(WD.card, neutral(1), MD.n1, ML.panel),
  },
  "card-foreground": {
    usage: "Text on card.",
    values: all(neutral(0.985), neutral(0.2), "#ffffff", "#1f1f1f"),
  },
  popover: {
    usage:
      "Overlay surface, the highest of the four web levels: dropdown, select, popover, context menu.",
    values: webOnly(WD.popover, neutral(1)),
  },
  "popover-foreground": {
    usage: "Text on popover.",
    values: webOnly(neutral(0.985), neutral(0.2)),
  },
  primary: {
    usage:
      "Highest-contrast neutral for primary actions, tab underlines, and selection fills. Sigo has no brand primary; never use the info cyan here.",
    values: all(neutral(0.96), neutral(0.2), "#f2f2f2", "#1f1f1f"),
  },
  "primary-foreground": {
    usage: "Text on primary fills.",
    values: all(neutral(0.18), neutral(1), "#0f0f14", "#ffffff"),
  },
  "primary-dim": {
    usage: "Primary at low alpha for tinted fills.",
    values: all(
      mix("transparent", ref("primary"), 14),
      mix("transparent", ref("primary"), 12),
      "rgba(242,242,242,0.14)",
      "rgba(31,31,31,0.12)",
    ),
  },
  "muted-foreground": {
    usage: "Secondary text: labels, column headers, timestamps.",
    values: all(tinted(0.74, 0.01), neutral(0.5), "#a4a4ab", "#636363"),
  },
  destructive: {
    usage: "Destructive actions and error states.",
    values: all(STATUS.destructive.dark, STATUS.destructive.light, "#ff6369", "#c62a2f"),
  },
  "destructive-foreground": {
    usage: "Text on destructive fills.",
    values: all(oklchLiteral("0.198 0.01 285.46"), neutral(1), "#0f0f14", "#ffffff"),
  },
  border: {
    usage: "Standard hairline borders and dividers.",
    values: all(WD.border, neutral(0.92), MD.border, ML.border),
  },
  input: {
    usage: "Generic input border; web dark is translucent so it reads on any surface.",
    values: all(oklchLiteral("1 0 0 / 15%"), neutral(0.92), "rgba(255,255,255,0.15)", "#d2d2d2"),
  },
  ring: {
    usage: "Focus ring. Follows info cyan.",
    values: all(STATUS.info.dark, STATUS.info.light, "#51c7f1", "#00779d"),
  },
  "input-well-edge": {
    usage: "Input-well border at rest: foreground at 11% alpha.",
    values: all(
      foregroundWash(11),
      foregroundWash(11),
      "rgba(255,255,255,0.11)",
      "rgba(31,31,31,0.11)",
    ),
  },
  "input-well-edge-focus": {
    usage: "Input-well border while focused: foreground at 26% alpha.",
    values: all(
      foregroundWash(26),
      foregroundWash(26),
      "rgba(255,255,255,0.26)",
      "rgba(31,31,31,0.26)",
    ),
  },
  "control-edge": {
    usage: "Unchecked checkbox and radio ring drawn on a transparent fill.",
    values: all(
      foregroundWash(32),
      foregroundWash(30),
      "rgba(255,255,255,0.32)",
      "rgba(31,31,31,0.30)",
    ),
  },
  modal: {
    usage: "Raised surface for dialog bodies.",
    values: all(WD.modal, ref("card"), MD.n2, ML.panel),
  },
  "scrollbar-thumb": {
    usage: "Scrollbar thumb on a transparent track.",
    values: all(
      foregroundWash(13),
      foregroundWash(16),
      "rgba(255,255,255,0.13)",
      "rgba(31,31,31,0.16)",
    ),
    bridge: false,
  },
  "scrollbar-thumb-hover": {
    usage: "Scrollbar thumb on hover.",
    values: all(
      foregroundWash(24),
      foregroundWash(28),
      "rgba(255,255,255,0.24)",
      "rgba(31,31,31,0.28)",
    ),
    bridge: false,
  },

  "chart-1": chart(0, "Categorical series 1, blue."),
  "chart-2": chart(1, "Categorical series 2, orange."),
  "chart-3": chart(2, "Categorical series 3, yellow."),
  "chart-4": chart(3, "Categorical series 4, red."),
  "chart-5": chart(4, "Categorical series 5, green."),

  sidebar: {
    usage: "Sidebar surface.",
    values: webOnly(oklchLiteral("0.2103 0.0059 285.88"), neutral(0.9848)),
  },
  "sidebar-foreground": {
    usage: "Text on sidebar.",
    values: webOnly(neutral(0.9676), oklchLiteral("0.3705 0.012 285.8")),
  },
  "sidebar-primary": {
    usage: "Active sidebar item fill.",
    values: webOnly(oklchLiteral("0.4878 0.217 264.39"), oklchLiteral("0.2103 0.0059 285.88")),
  },
  "sidebar-primary-foreground": {
    usage: "Text on sidebar-primary.",
    values: webOnly(neutral(1), neutral(0.9848)),
  },
  "sidebar-accent": {
    usage: "Sidebar hover.",
    values: webOnly(oklchLiteral("0.2741 0.0055 286.03"), neutral(0.9676)),
  },
  "sidebar-accent-foreground": {
    usage: "Text on sidebar-accent.",
    values: webOnly(neutral(0.9676), oklchLiteral("0.2103 0.0059 285.88")),
  },
  "sidebar-border": {
    usage: "Sidebar dividers.",
    values: webOnly(oklchLiteral("0.2741 0.0055 286.03"), oklchLiteral("0.9278 0.0058 264.53")),
  },
  "sidebar-ring": {
    usage: "Sidebar focus ring.",
    values: webConstant(oklchLiteral("0.6232 0.1879 259.8")),
  },

  tooltip: {
    usage: "Tooltip fill: web dark follows popover, web light is an inverted dark chip.",
    values: all(ref("popover"), neutral(0.2), MD.n2, ML.card),
  },
  "tooltip-foreground": {
    usage: "Text on tooltip.",
    values: all(ref("popover-foreground"), neutral(0.98), "#ffffff", "#1f1f1f"),
  },

  success: {
    usage: "Non-trading success status text and tints.",
    values: all(STATUS.success.dark, STATUS.success.light, "#3ddc97", "#127a4b"),
  },
  warning: {
    usage: "Warning status text and tints.",
    values: all(STATUS.warning.dark, STATUS.warning.light, "#ff8f34", "#b54f00"),
  },
  info: {
    usage: "Info cyan: focus ring, links, status.",
    values: all(STATUS.info.dark, STATUS.info.light, "#51c7f1", "#00779d"),
  },
  working: {
    usage:
      "Agent in progress (Inbox 进行中). The only blue in the UI; never for links, focus or other status.",
    values: all(STATUS.working.dark, STATUS.working.light, "#6ea0ff", "#2563eb"),
  },

  "chart-cursor-fill": {
    usage: "Crosshair band on charts.",
    values: all(
      "rgba(255, 255, 255, 0.06)",
      "rgba(0, 0, 0, 0.06)",
      "rgba(255, 255, 255, 0.06)",
      "rgba(0, 0, 0, 0.06)",
    ),
    bridge: false,
  },
  "card-edge": {
    usage:
      "Outer 1px edge of a page-level card (ring, not border, so it takes no layout). Transparent on web dark; border on web light.",
    values: all("rgba(0, 0, 0, 0)", ref("border"), "rgba(255,255,255,0.08)", ref("border")),
  },
  "overlay-ring": {
    usage: "Outer hairline of a floating surface, translucent over any backdrop.",
    values: all(foregroundWash(9), ref("border"), "rgba(255,255,255,0.09)", "rgba(31,31,31,0.09)"),
  },
  "overlay-border": {
    usage: "Dividers inside an overlay.",
    values: all(
      mix(ref("popover"), ref("foreground"), 18),
      ref("border"),
      "rgba(255,255,255,0.14)",
      "rgba(31,31,31,0.14)",
    ),
    bridge: false,
  },

  fill: {
    usage:
      "Strongest translucent fill, reads the same on any surface: selected row, active icon button, selected chip.",
    values: all(
      foregroundWash(WEB_FILLS.dark.fill),
      foregroundWash(WEB_FILLS.light.fill),
      MOBILE_FILLS.dark.fill,
      MOBILE_FILLS.light.fill,
    ),
  },
  "fill-2": {
    usage: "Regular translucent control fill: inputs, segmented tracks, secondary buttons.",
    values: all(
      foregroundWash(WEB_FILLS.dark.fill2),
      foregroundWash(WEB_FILLS.light.fill2),
      MOBILE_FILLS.dark.fill2,
      MOBILE_FILLS.light.fill2,
    ),
  },
  "fill-3": {
    usage: "Faintest translucent fill: hover, skeletons and icon bases.",
    values: all(
      foregroundWash(WEB_FILLS.dark.fill3),
      foregroundWash(WEB_FILLS.light.fill3),
      MOBILE_FILLS.dark.fill3,
      MOBILE_FILLS.light.fill3,
    ),
  },
  chip: {
    usage: "Solid key inside a filled track: selected segment.",
    values: all(ref("card"), ref("card"), MD.n4, ML.card),
  },
  float: {
    usage: "Opaque surface for controls floating above content. Web aliases popover.",
    values: all(ref("popover"), ref("popover"), MD.n2, ML.card),
    bridge: false,
  },
  hair: {
    usage: "Translucent hairline divider that reads on any surface.",
    values: all(foregroundWash(5), foregroundWash(8), "rgba(255,255,255,0.05)", "rgba(0,0,0,0.08)"),
  },
  "text-3": {
    usage: "Tertiary text, derived from muted-foreground. Never for essential information.",
    values: all(
      mix(ref("muted-foreground"), ref("background"), 35),
      mix(ref("muted-foreground"), ref("background"), 35),
      "#66666d",
      "#808080",
    ),
  },
  "disabled-text": {
    usage: "Label of a disabled control whose fill is fill-2: only the fill dims, never the text.",
    values: all(ref("muted-foreground"), ref("muted-foreground"), "#97979e", "#5c5c5c"),
  },
  scrim: {
    usage: "Modal and sheet scrim.",
    values: all(
      oklchLiteral("0 0 0 / 50%"),
      oklchLiteral("0 0 0 / 50%"),
      "rgba(0,0,0,0.6)",
      "rgba(0,0,0,0.35)",
    ),
  },
  "switch-track-off": {
    usage: "Switch track when off.",
    values: all(
      foregroundWash(18),
      foregroundWash(12),
      "rgba(255,255,255,0.18)",
      "rgba(120,120,128,0.43)",
    ),
  },
  "switch-track-on": {
    usage: "Switch track when on. Web aliases primary; mobile uses neutral grey.",
    values: all(ref("primary"), ref("primary"), "#a4a4ab", "#636363"),
  },
  "switch-thumb-off": {
    usage: "White thumb of system controls, white in every scheme.",
    values: all(neutral(1), neutral(1), "#ffffff", "#ffffff"),
  },
  "chart-grid": {
    usage: "Chart grid lines on background. Decorative separator.",
    values: all(
      mix(ref("background"), ref("foreground"), 15),
      mix(ref("card"), ref("foreground"), 20),
      "#18181e",
      "#c8c8c8",
    ),
  },
  "chart-axis-text": {
    usage: "Chart price and time axis labels on background.",
    values: all(ref("muted-foreground"), ref("muted-foreground"), "#97979e", "#666666"),
  },
};
