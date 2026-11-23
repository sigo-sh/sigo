/**
 * 语义层：语义 token × mode（ADR-0184 决策 1）。两壳同名（决策 2，SIGLA-1577）：token 名 = web 的 shadcn 名
 * （CSS 变量 `--<name>`）= mobile className token；mobile imperative 键是它的 camelCase（`muted-foreground` →
 * `mutedForeground`），由生成器机械投影，不另设映射表。
 *
 * 取值逐字搬自：web 两档 `packages/uikit/src/styles/theme.css`，mobile 两档
 * `apps/mobile/src/platform/theme/palette.ts`（SIGLA-1575）。设计理由仍以 ADR-0056 / 0118 / 0128 为准，
 * 这里只留对改值有约束力的那几句。
 */
import type { ContrastRequirement, ContrastWaiver, Surface } from "./contrast";
import { absent, fromTradeSettings, type ModeValues } from "./modes";
import {
  CHART_RAMP,
  foregroundWash,
  MOBILE_DARK_SURFACES as MD,
  mix,
  MOBILE_LIGHT_SURFACES as ML,
  MOBILE_FILLS,
  neutral,
  ref,
  STATUS,
  tinted,
  WEB_DARK_SURFACES as WD,
  WEB_FILLS,
} from "./primitives";
import { DISABLED_FILL_ALPHA } from "./rules";

export interface ColorToken {
  /** 用途说明（英文），原样进设计系统 artifact 的 tokens.json（ADR-0184 决策 6）；只写用途，absent / runtime / 豁免由生成器按元数据补注。 */
  readonly usage: string;
  readonly values: ModeValues;
  /** web 有值时默认桥接成 Tailwind `--color-<name>`；只做局部槽覆写、不需要 utility 句柄的写 `false`。 */
  readonly bridge?: false;
  /** 运行期由 `@sigla/trade-settings` 按配色偏好重写；这里的值只是首屏兜底。 */
  readonly runtime?: true;
  /** 文字类 token 的承载面与阈值（ADR-0184 决策 4），由 `contrast.test.ts` 逐 mode 断言。 */
  readonly contrast?: readonly ContrastRequirement[];
  /**
   * grouped 屏作用域里的覆写值（ADR-0195 决策 3）：base = plain 屏（白底 + 灰内容面板），grouped 屏换成
   * 灰底 + 白卡。缺省 = base 值。
   */
  readonly grouped?: Readonly<Partial<Record<"mobile-dark" | "mobile-light", string>>>;
  /**
   * chat 屏作用域里的覆写值（ADR-0195 Addendum 2026-10-26）：浅灰底，气泡沿用 base 的灰面板；与 grouped 互斥。
   * 缺省 = base 值。
   */
  readonly chat?: Readonly<Partial<Record<"mobile-dark" | "mobile-light", string>>>;
  /**
   * elevated 作用域（sheet / 浮层子树）里的覆写值，只给 mobile 的面类 token 与依附面取值的装饰线
   * （ADR-0195 决策 4），优先于 `grouped` / `chat`。缺省 = 与 base 同值。
   */
  readonly elevated?: Readonly<Partial<Record<"mobile-dark" | "mobile-light", string>>>;
}

/**
 * web 专属槽：shadcn 组件契约 / hover / sidebar / 浮层三槽 / TradingView chrome / 分类 ramp 等 mobile 没有的 UI 面。
 * 改名对齐（SIGLA-1577）时裁定不为它们发明 mobile 值——mobile 用到时按 mobile 梯子补值并删掉这一档 absent。
 */
const NOT_ON_MOBILE = absent("web 专属槽：mobile 无此 UI 面，用到时按 mobile 梯子补值");
const SHARE_CARD_ON_MOBILE = absent(
  "mobile 分享卡色板在 platform/share-card/shareCardColors.ts（ADR-0099，刻意不吃主题）",
);

/** web 独有、两档同值的槽：分享卡恒定色（ADR-0099）与只在 :root 定义的跟随型槽。 */
function webConstant(value: string): ModeValues {
  return {
    "web-dark": value,
    "web-light": value,
    "mobile-dark": NOT_ON_MOBILE,
    "mobile-light": NOT_ON_MOBILE,
  };
}

function shareCard(value: string, usage: string): ColorToken {
  return {
    usage,
    values: {
      "web-dark": value,
      "web-light": value,
      "mobile-dark": SHARE_CARD_ON_MOBILE,
      "mobile-light": SHARE_CARD_ON_MOBILE,
    },
  };
}

function webOnly(dark: string, light: string): ModeValues {
  return {
    "web-dark": dark,
    "web-light": light,
    "mobile-dark": NOT_ON_MOBILE,
    "mobile-light": NOT_ON_MOBILE,
  };
}

// ==== 对比度声明（ADR-0184 决策 4）====
// 承载面写全该 token 实际会落上的面；某壳没有的面（mobile 无 popover / web 无 surface-2）在该 mode 自动跳过。

/** 正文类前景的通用承载面。 */
const TEXT_SURFACES: readonly Surface[] = [
  "background",
  "card",
  // 输入框、chip、segmented 里的文字：半透明填充叠在两种承载面上（ADR-0195 决策 6）
  { tint: "fill-2", over: "background" },
  { tint: "fill-2", over: "card" },
  "float",
  "popover",
  "modal",
];

/** web 四级不透明面（ADR-0223 决策 2）。 */
const WEB_FACES = ["background", "card", "modal", "popover"] as const;

/** web 四级面 + 三档 fill 叠在每级面上：`muted-foreground` 在这些面上都要过 4.5（ADR-0223 决策 2）。 */
const WEB_LAYERED_SURFACES: readonly Surface[] = [
  ...WEB_FACES,
  ...(["fill", "fill-2", "fill-3"] as const).flatMap((tint) =>
    WEB_FACES.map((over): Surface => ({ tint, over })),
  ),
];

/** 涨跌实心填充保留配色档原色、字一律白（大佬 2026-10-29 裁决；ADR-0366 起 web light 也取原色）。 */
const ON_FILL_WHITE_ON_RAW_TONE: ContrastWaiver = {
  reason:
    "设计定值：涨跌实心填充保留配色档原色、字一律白（大佬 2026-10-29 裁决）；最差 brand 冷色 #32D3D6 上 1.84:1",
  min: 1.8,
};

/** ADR-0366 后 light 也取原值：禁用态 75% 填充叠浅色面，白字最低约 1.61:1（brand cool）。 */
const ON_FILL_WHITE_ON_DISABLED_RAW_TONE: ContrastWaiver = {
  reason:
    "设计定值：禁用态只降填充、文字仍用 --on-fill；ADR-0366 后浅色档填充取原值，最差 brand 冷色约 1.61:1",
  min: 1.6,
};

/** ADR-0366 后 light 也取原值：预测市场 Yes/No 文字随 long/short 一起变亮，最低约 1.65:1（brand cool）。 */
const OUTCOME_TEXT_ON_LIGHT_RAW_TONE: ContrastWaiver = {
  reason:
    "ADR-0366：light 档涨跌文字取配色档原值，预测市场 Yes/No 跟随 long/short；最差 brand 冷色对 #f2f2f7 约 1.65:1",
  min: 1.6,
  modes: ["web-light", "mobile-light"],
};

function textOn(...on: Surface[]): readonly ContrastRequirement[] {
  return [{ on }];
}

function chart(index: 0 | 1 | 2 | 3 | 4, usage: string): ColorToken {
  return { usage, values: webOnly(CHART_RAMP.dark[index], CHART_RAMP.light[index]) };
}

export const COLOR_TOKENS = {
  // ==== shadcn 语义集 ====
  background: {
    usage:
      "Page canvas, the lowest surface. Web dark is a violet-tinted near-black, hue 285; web light is a grey ground under white cards. Mobile: the ground of the current screen type (ADR-0195), white on plain screens (trade, markets, lists), grey on grouped screens (settings, accounts, forms), and a very light grey on chat screens (bot threads).",
    values: {
      "web-dark": WD.background,
      "web-light": neutral(0.97),
      "mobile-dark": MD.n0,
      "mobile-light": ML.canvas,
    },
    grouped: { "mobile-light": ML.grouped },
    chat: { "mobile-light": ML.chat },
    // sheet 子树：dark 抬一档到卡片面，light 靠阴影与遮罩（ADR-0195 决策 4）
    elevated: { "mobile-dark": MD.n1 },
  },
  foreground: {
    usage: "Primary text and icons on background, card, popover, modal and secondary.",
    values: {
      "web-dark": neutral(1),
      "web-light": neutral(0.2),
      "mobile-dark": "#ffffff",
      "mobile-light": "#1f1f1f", // oklch(0.20 0 0)
    },
    // 主文字守 7:1（AAA），比正文阈值高一档
    contrast: [{ on: TEXT_SURFACES, min: 7 }],
  },
  card: {
    usage:
      "Raised panels: trade form, order book, positions table. Mobile resolves by screen type (ADR-0195): a grey content panel on plain screens (Apple secondarySystemBackground), a white card on grouped screens, and the same grey panel as bubbles and tool cards on chat screens.",
    values: {
      "web-dark": WD.card,
      "web-light": neutral(1),
      "mobile-dark": MD.n1,
      "mobile-light": ML.panel,
    },
    grouped: { "mobile-light": ML.card },
    elevated: { "mobile-dark": MD.n2 },
  },
  "card-foreground": {
    usage: "Text on card.",
    values: webOnly(neutral(0.985), neutral(0.2)),
    contrast: textOn("card"),
  },
  // 四级面的最高一级（ADR-0223 决策 2）：浮层恒高于弹窗，与 z 刻度一致
  popover: {
    usage:
      "Overlay surface, the highest of the four web levels: dropdown, select, popover, context menu, tooltip. Web dark is the lightest level; web light is white plus elevation-overlay.",
    values: webOnly(WD.popover, neutral(1)),
  },
  "popover-foreground": {
    usage: "Text on popover.",
    values: webOnly(neutral(0.985), neutral(0.2)),
    contrast: textOn("popover"),
  },
  // 无主色（ADR-0118 决策②）：dark 近白、light 近黑；品牌海港青降到 info
  primary: {
    usage:
      "Highest-contrast neutral for primary actions, tab underlines, and selection fills (checkbox, radio, slider range, web switch-on track). Mobile also uses it as emphasis text and icon color. Sigla has no brand primary (ADR-0118): never use cyan here.",
    values: {
      "web-dark": neutral(0.96),
      "web-light": neutral(0.2),
      "mobile-dark": "#f2f2f2",
      "mobile-light": "#1f1f1f",
    },
    // mobile 拿它当强调文字 / 图标色
    contrast: textOn("background", "card"),
  },
  "primary-foreground": {
    usage: "Text on primary fills.",
    values: {
      "web-dark": neutral(0.18),
      "web-light": neutral(1),
      "mobile-dark": "#0f0f14", // oklch(0.17 0.01 285)
      "mobile-light": "#ffffff",
    },
    contrast: textOn("primary"),
  },
  "primary-dim": {
    usage: "Primary at low alpha for tinted fills.",
    values: {
      "web-dark": mix("transparent", ref("primary"), 14),
      "web-light": mix("transparent", ref("primary"), 12),
      "mobile-dark": "rgba(242,242,242,0.14)",
      "mobile-light": "rgba(31,31,31,0.12)",
    },
  },
  "muted-foreground": {
    usage: "Secondary text, the workhorse: labels, column headers, timestamps.",
    values: {
      "web-dark": tinted(0.74, 0.01), // ADR-0223：须在 fill 叠 popover 上过 4.5
      "web-light": neutral(0.5),
      "mobile-dark": "#a4a4ab", // oklch(0.72 0.01 285)；text3 / disabledText / chartAxisText 依附它
      "mobile-light": "#636363",
    },
    contrast: [{ on: TEXT_SURFACES }, { on: WEB_LAYERED_SURFACES, platform: "web" }],
  },
  destructive: {
    usage: "Destructive actions and error states (non-trading).",
    values: webOnly(STATUS.destructive.dark, STATUS.destructive.light),
    contrast: textOn("card", "popover", "background"),
  },
  "destructive-foreground": {
    usage: "Text on destructive fills.",
    values: webOnly(oklchLiteral("0.198 0.01 285.46"), neutral(1)),
    contrast: textOn("destructive"),
  },
  border: {
    usage:
      "Standard hairline borders and dividers. Web light equals background by design: dividers there sit on white cards. Mobile dark is deliberately darker than surface-2.",
    values: {
      "web-dark": WD.border,
      "web-light": neutral(0.92),
      "mobile-dark": MD.border, // 刻意暗于 fill-2 叠 card 的结果（稿定值）
      "mobile-light": ML.border,
    },
  },
  // dark 半透明：叠在任意面上都成立（ADR-0118 不回退成稿的实色）
  input: {
    usage: "Generic input border; web dark is translucent so it reads on any surface.",
    values: webOnly(oklchLiteral("1 0 0 / 15%"), neutral(0.92)),
  },
  // 聚焦环 = 控件边界（WCAG 1.4.11）
  ring: {
    usage: "Focus ring. Follows info cyan.",
    values: webOnly(STATUS.info.dark, STATUS.info.light),
    contrast: [{ on: ["background", "card"], role: "control-edge" }],
  },

  // ==== 输入井边 / 控件描边 / 弹窗 / 滚动条（SIGLA-709）====
  "input-well-edge": {
    usage: "Input-well border at rest: foreground at 11% alpha.",
    values: webConstant(foregroundWash(11)),
  },
  "input-well-edge-focus": {
    usage: "Input-well border while focused: foreground at 26% alpha.",
    values: webConstant(foregroundWash(26)),
  },
  "control-edge": {
    usage: "Unchecked checkbox and radio ring drawn on a transparent fill.",
    values: webOnly(foregroundWash(32), foregroundWash(30)),
    contrast: [
      {
        on: ["background", "card"],
        role: "control-edge",
        contrastWaiver: {
          reason:
            "稿定值 checkBorder（light 30% / dark 32%，SIGLA-709）；未达 1.4.11 的 3:1，待设计裁决（SIGLA-1579）",
          min: 1.9,
        },
      },
    ],
  },
  modal: {
    usage:
      "Raised surface: dialog body. The third of the four web levels, above card and below popover; web light is white plus elevation-modal.",
    values: webOnly(WD.modal, ref("card")),
  },
  "scrollbar-thumb": {
    usage: "Scrollbar thumb on a transparent track.",
    values: webOnly(foregroundWash(13), foregroundWash(16)),
    bridge: false,
  },
  "scrollbar-thumb-hover": {
    usage: "Scrollbar thumb on hover.",
    values: webOnly(foregroundWash(24), foregroundWash(28)),
    bridge: false,
  },

  // ==== chart：分类色 ramp ====
  "chart-1": chart(0, "Categorical series 1, blue. Hues fixed 250/55/90/25/150; do not flatten L."),
  "chart-2": chart(1, "Categorical series 2, orange."),
  "chart-3": chart(2, "Categorical series 3, yellow (gamut-limited chroma)."),
  "chart-4": chart(3, "Categorical series 4, red."),
  "chart-5": chart(4, "Categorical series 5, green."),

  // ==== sidebar（shadcn 原厂档）====
  sidebar: {
    usage: "Sidebar surface (shadcn sidebar set).",
    values: webOnly(oklchLiteral("0.2103 0.0059 285.88"), neutral(0.9848)),
  },
  "sidebar-foreground": {
    usage: "Text on sidebar.",
    values: webOnly(neutral(0.9676), oklchLiteral("0.3705 0.012 285.8")),
    contrast: textOn("sidebar"),
  },
  "sidebar-primary": {
    usage: "Active sidebar item fill.",
    values: webOnly(oklchLiteral("0.4878 0.217 264.39"), oklchLiteral("0.2103 0.0059 285.88")),
  },
  "sidebar-primary-foreground": {
    usage: "Text on sidebar-primary.",
    values: webOnly(neutral(1), neutral(0.9848)),
    contrast: textOn("sidebar-primary"),
  },
  "sidebar-accent": {
    usage: "Sidebar hover.",
    values: webOnly(oklchLiteral("0.2741 0.0055 286.03"), neutral(0.9676)),
  },
  "sidebar-accent-foreground": {
    usage: "Text on sidebar-accent.",
    values: webOnly(neutral(0.9676), oklchLiteral("0.2103 0.0059 285.88")),
    contrast: textOn("sidebar-accent"),
  },
  "sidebar-border": {
    usage: "Sidebar dividers.",
    values: webOnly(oklchLiteral("0.2741 0.0055 286.03"), oklchLiteral("0.9278 0.0058 264.53")),
  },
  "sidebar-ring": {
    usage: "Sidebar focus ring.",
    values: webConstant(oklchLiteral("0.6232 0.1879 259.8")),
  },

  // ==== 命名空间扩展（ADR-0056 决策 6）====
  tooltip: {
    usage: "Tooltip fill: web dark follows popover, web light is an inverted dark chip.",
    values: webOnly(ref("popover"), neutral(0.2)),
  },
  "tooltip-foreground": {
    usage: "Text on tooltip.",
    values: webOnly(ref("popover-foreground"), neutral(0.98)),
    contrast: textOn("tooltip"),
  },
  // text-success 叠 bg-success/15|20 的 badge 是最严组合（SIGLA-1156）
  success: {
    usage:
      "Non-trading success status text and 15-20% tints. Web light is tuned for text on a success/20 tint over card.",
    values: webOnly(STATUS.success.dark, STATUS.success.light),
    contrast: textOn(
      "background",
      "card",
      "popover",
      { tint: "success", alpha: 0.15, over: "card" },
      { tint: "success", alpha: 0.2, over: "card" },
    ),
  },
  warning: {
    usage: "Warning status text and tints.",
    values: {
      "web-dark": STATUS.warning.dark,
      "web-light": STATUS.warning.light,
      "mobile-dark": "#ff8f34",
      "mobile-light": "#b54f00", // 压 L 到 0.551，对 plain 灰面板 #f2f2f7 4.61:1（ADR-0195）
    },
    contrast: textOn("background", "card", "popover"),
  },
  info: {
    usage:
      "Harbor cyan, the demoted brand hue (ADR-0223, narrowed): focus ring, links, tx hashes, and status. Selection fills use primary.",
    values: {
      "web-dark": STATUS.info.dark,
      "web-light": STATUS.info.light,
      "mobile-dark": "#51c7f1",
      "mobile-light": "#00779d", // 保 hue/chroma 压 L 到 0.533，对 plain 灰面板 #f2f2f7 4.56:1（ADR-0195）
    },
    contrast: textOn("card", "popover", "background"),
  },

  // ==== 交易涨跌（hex 归 trade-settings，ADR-0139 决策 6）====
  long: {
    usage:
      "Up / buy / long text and icon tone. Web also fills Buy buttons with it; mobile solid fills use long-fill. Both calibers resolve to the raw palette tone in every scheme (ADR-0366), so light text does not meet AA deliberately.",
    values: {
      "web-dark": fromTradeSettings("long"),
      "web-light": fromTradeSettings("long"),
      "mobile-dark": fromTradeSettings("long"),
      "mobile-light": fromTradeSettings("long"),
    },
    runtime: true,
  },
  short: {
    usage:
      "Down / sell / short text and icon tone. Web also fills Sell buttons with it; mobile solid fills use short-fill. Both calibers resolve to the raw palette tone in every scheme (ADR-0366), so light text does not meet AA deliberately.",
    values: {
      "web-dark": fromTradeSettings("short"),
      "web-light": fromTradeSettings("short"),
      "mobile-dark": fromTradeSettings("short"),
      "mobile-light": fromTradeSettings("short"),
    },
    runtime: true,
  },
  // 填充口径：两壳都取配色档原值、两档同值（mobile 直接取 fill，web 复用 --long / --short；ADR-0366 后同色）
  "long-fill": {
    usage:
      "Solid long fill: Buy button, side toggle, up pill. Web reuses long; mobile takes the raw palette tone, same in both schemes. Text on it uses on-fill.",
    values: {
      "web-dark": ref("long"),
      "web-light": ref("long"),
      "mobile-dark": fromTradeSettings("long-fill"),
      "mobile-light": fromTradeSettings("long-fill"),
    },
    runtime: true,
  },
  "short-fill": {
    usage:
      "Solid short fill: Sell button, side toggle, down pill. Web reuses short; mobile takes the raw palette tone, same in both schemes. Text on it uses on-fill.",
    values: {
      "web-dark": ref("short"),
      "web-light": ref("short"),
      "mobile-dark": fromTradeSettings("short-fill"),
      "mobile-light": fromTradeSettings("short-fill"),
    },
    runtime: true,
  },
  "long-wash": {
    usage: "Long-side wash: depth bars and gradient start, the fill tone at low alpha.",
    values: {
      "web-dark": fromTradeSettings("long-wash"),
      "web-light": fromTradeSettings("long-wash"),
      "mobile-dark": fromTradeSettings("long-wash"),
      "mobile-light": fromTradeSettings("long-wash"),
    },
    bridge: false,
    runtime: true,
  },
  "short-wash": {
    usage: "Short-side wash: depth bars and gradient start, the fill tone at low alpha.",
    values: {
      "web-dark": fromTradeSettings("short-wash"),
      "web-light": fromTradeSettings("short-wash"),
      "mobile-dark": fromTradeSettings("short-wash"),
      "mobile-light": fromTradeSettings("short-wash"),
    },
    bridge: false,
    runtime: true,
  },
  /**
   * 实心涨跌填充上的字，四档恒白（大佬 2026-10-29 裁决）。ADR-0366 起两壳两档都用配色档原色
   * 填充，白字对比度同样不足，四档统一走 `ON_FILL_WHITE_ON_RAW_TONE` 豁免。
   */
  "on-fill": {
    usage:
      "Every label on a solid long / short fill: Buy / Sell buttons, the selected side of a side toggle, up / down pills. Never compose it from primary-foreground or foreground.",
    values: {
      "web-dark": "#ffffff",
      "web-light": "#ffffff",
      "mobile-dark": "#ffffff",
      "mobile-light": "#ffffff",
    },
    contrast: [
      {
        on: ["long", "short"],
        platform: "web",
        // ADR-0366：web light 也取原色填充，白字不足同走豁免
        contrastWaiver: ON_FILL_WHITE_ON_RAW_TONE,
      },
      {
        on: ["long-fill", "short-fill"],
        platform: "mobile",
        contrastWaiver: ON_FILL_WHITE_ON_RAW_TONE,
      },
      // 禁用态 = 减淡的涨跌填充叠在下单面板上（uikit BuyButton / SellButton）
      ...(["card", "background"] as const).map((over): ContrastRequirement => ({
        on: (["long", "short"] as const).map((tint) => ({
          tint,
          alpha: DISABLED_FILL_ALPHA,
          over,
        })),
        role: "disabled",
        platform: "web",
        // ADR-0366：web light 填充也取原值，禁用态白字同样不足
        contrastWaiver: {
          ...ON_FILL_WHITE_ON_DISABLED_RAW_TONE,
          modes: ["web-light"],
        },
      })),
    ],
  },
  // 预测市场 Yes/No（ADR-0139 决策 10）：恒定不随配色偏好翻转，取默认档的 long/short
  "outcome-yes": {
    usage:
      "Prediction-market Yes. Constant: never flips with the user's up / down color preference (ADR-0139).",
    values: {
      "web-dark": fromTradeSettings("long"),
      "web-light": fromTradeSettings("long"),
      "mobile-dark": fromTradeSettings("long"),
      "mobile-light": fromTradeSettings("long"),
    },
    contrast: [
      { on: ["card"], contrastWaiver: OUTCOME_TEXT_ON_LIGHT_RAW_TONE },
      { on: ["background"], contrastWaiver: OUTCOME_TEXT_ON_LIGHT_RAW_TONE },
    ],
  },
  "outcome-no": {
    usage:
      "Prediction-market No. Constant: never flips with the user's up / down color preference.",
    values: {
      "web-dark": fromTradeSettings("short"),
      "web-light": fromTradeSettings("short"),
      "mobile-dark": fromTradeSettings("short"),
      "mobile-light": fromTradeSettings("short"),
    },
    contrast: [
      { on: ["card"], contrastWaiver: OUTCOME_TEXT_ON_LIGHT_RAW_TONE },
      { on: ["background"], contrastWaiver: OUTCOME_TEXT_ON_LIGHT_RAW_TONE },
    ],
  },
  "chart-cursor-fill": {
    usage: "Crosshair band on charts.",
    values: webOnly("rgba(255, 255, 255, 0.06)", "rgba(0, 0, 0, 0.06)"),
    bridge: false,
  },
  // TradingView 菜单选中 / 工具栏高亮；消费方 CHART_CHROME_DARK 只有 dark
  "chart-control-highlight": {
    usage:
      "TradingView menu selection and toolbar highlight, above accent. The TradingView chrome mirrors the dark scheme only.",
    values: {
      "web-dark": WD.chartControl,
      "web-light": absent("TradingView chrome 只镜像 dark 档（widgets chartSurface.ts）"),
      "mobile-dark": NOT_ON_MOBILE,
      "mobile-light": NOT_ON_MOBILE,
    },
    bridge: false,
  },

  // 白卡落在近白底上需要一圈边；dark 卡面与底已有明度差，边收为透明
  "card-edge": {
    usage:
      "Outer 1px edge of a page-level card (ring, not border, so it takes no layout). Transparent on web dark; border on web light.",
    values: webOnly("rgba(0, 0, 0, 0)", ref("border")),
  },

  // ==== 浮层三槽（ADR-0128）：ring = 外发丝（半透明），border = 内分隔（不透明），不可合并 ====
  "overlay-ring": {
    usage:
      "Outer hairline of a floating surface, translucent over any backdrop. Not interchangeable with overlay-border.",
    values: webOnly(foregroundWash(9), ref("border")),
  },
  // 随新浮层面 popover 重算；须亮过浮层里的选中行（fill 叠 popover），ladder.test.ts 断言
  "overlay-border": {
    usage: "Dividers inside an overlay (the overlay root re-scopes border to this).",
    values: webOnly(mix(ref("popover"), ref("foreground"), 18), ref("border")),
    bridge: false,
  },

  // ==== 分享卡恒定色（ADR-0099）：两主题同值，不许给 dark 补「暗色版」====
  "share-card": shareCard(
    "#0d1117",
    "Share-card ground. Constant in both schemes (ADR-0099): the card is a published image, not a themed view.",
  ),
  "share-card-foreground": {
    ...shareCard("#f5f7fa", "Share-card main text and neutral ROE."),
    contrast: textOn("share-card"),
  },
  "share-card-muted": {
    ...shareCard("#8b97a8", "Share-card field labels (Entry Price, Mark Price)."),
    contrast: textOn("share-card"),
  },
  "share-card-border": shareCard("#1f2831", "Share-card dividers."),
  "share-card-long": {
    ...shareCard("#2ebd85", "Share-card fixed up color."),
    contrast: textOn("share-card"),
  },
  "share-card-short": {
    ...shareCard("#f6465d", "Share-card fixed down color."),
    contrast: textOn("share-card"),
  },
  "share-card-brand": {
    ...shareCard("#1fd6d6", "Share-card Sigla harbor-cyan brand mark slot."),
    contrast: textOn("share-card"),
  },
  "share-card-art-long": {
    ...shareCard("rgba(46, 189, 133, 0.22)", "Share-card background rings and arrows, long."),
    bridge: false,
  },
  "share-card-art-short": {
    ...shareCard("rgba(246, 70, 93, 0.22)", "Share-card background rings and arrows, short."),
    bridge: false,
  },

  // ==== mobile 起源的命名空间扩展（ADR-0184 决策 2）====
  // web 值取 web 梯子上的对应位置：能指到既有槽的一律 ref()，随该槽与作用域走（SIGLA-1577）。
  // 控件填充：半透明，叠在任何面上都成立（ADR-0195 决策 2）。web 值取 web 梯子上的对应面
  // web 是前景半透明洗（ADR-0223 决策 2），百分比见 primitives WEB_FILLS
  fill: {
    usage:
      "Strongest translucent fill, reads the same on any surface: selected row, sidebar selected item, active icon button, selected chip.",
    values: extension(
      foregroundWash(WEB_FILLS.dark.fill),
      foregroundWash(WEB_FILLS.light.fill),
      MOBILE_FILLS.dark.fill,
      MOBILE_FILLS.light.fill,
    ),
  },
  "fill-2": {
    usage:
      "Regular translucent control fill: inputs, segmented tracks, secondary buttons, idle icon buttons, trade-form number wells.",
    values: extension(
      foregroundWash(WEB_FILLS.dark.fill2),
      foregroundWash(WEB_FILLS.light.fill2),
      MOBILE_FILLS.dark.fill2,
      MOBILE_FILLS.light.fill2,
    ),
  },
  "fill-3": {
    usage:
      "Faintest translucent fill: hover, skeletons and icon bases, objects that exist only as a shape.",
    values: extension(
      foregroundWash(WEB_FILLS.dark.fill3),
      foregroundWash(WEB_FILLS.light.fill3),
      MOBILE_FILLS.dark.fill3,
      MOBILE_FILLS.light.fill3,
    ),
  },
  // 填充框里的实心键（Segmented 选中块、TP/SL 单位键）：light 白键靠 control 阴影浮起，
  // dark 须亮过它所在的填充轨（Apple dark segmented 选中块同理更浅）
  chip: {
    usage:
      "Solid key inside a filled track: selected segment, TP/SL unit switch. Light is a white key lifted by elevation-control; dark sits above the fill it rests in.",
    values: extension(ref("card"), ref("card"), MD.n4, ML.card),
  },
  // 浮在内容上方的不透明控件面（ADR-0195 Addendum 2026-10-26）：任何屏型里都是最亮的一层，不随作用域变
  float: {
    usage:
      "Opaque surface for controls floating above content: chat header buttons and title pill, chat composer. Pair with elevation-overlay. The brightest layer on every screen type. Web has no such controls and aliases popover.",
    // web 没有这类浮起控件，指向同为浮起面的 popover（mode 完备性：mobile 有值的 token web 也要有）
    values: extension(ref("popover"), ref("popover"), MD.n2, ML.card),
    bridge: false,
  },
  hair: {
    usage:
      "Translucent hairline divider that reads on any surface (Apple separator). Use border where an opaque edge is needed.",
    values: extension(
      foregroundWash(5),
      foregroundWash(8),
      "rgba(255,255,255,0.05)",
      "rgba(0,0,0,0.08)",
    ),
  },
  "text-3": {
    usage:
      "Tertiary text on background and card, derived from muted-foreground. Never for essential information.",
    values: extension(
      mix(ref("muted-foreground"), ref("background"), 35),
      mix(ref("muted-foreground"), ref("background"), 35),
      "#66666d", // oklch(0.51 0.01 285)
      "#808080",
    ),
    contrast: [
      {
        on: ["background", "card"],
        contrastWaiver: {
          reason:
            "三级弱化文字（稿无此槽，依附 muted-foreground 自推），口径 ≥2.5（ADR-0118 Addendum）",
          min: 2.5,
        },
      },
    ],
  },
  // disabled 只降底（fill-2）不降字；ghost 变体无填充面，故对画布也量（SIGLA-548 ③）
  "disabled-text": {
    usage: "Label of a disabled control whose fill is fill-2: only the fill dims, never the text.",
    values: extension(ref("muted-foreground"), ref("muted-foreground"), "#97979e", "#5c5c5c"),
    contrast: textOn(
      { tint: "fill-2", over: "background" },
      { tint: "fill-2", over: "card" },
      "background",
    ),
  },
  // web 遮罩 = uikit Dialog / Sheet overlay 的 bg-black/50
  scrim: {
    usage: "Modal and sheet scrim.",
    values: extension(
      oklchLiteral("0 0 0 / 50%"),
      oklchLiteral("0 0 0 / 50%"),
      "rgba(0,0,0,0.6)",
      "rgba(0,0,0,0.35)",
    ),
  },
  // 稿 color-mix(--foreground 18% / 12%)。mobile-light 取 iOS 系统开关关态轨（白底实测 #c5c5c7，SIGLA-1723）：
  // 系统 thumb 无阴影、白滑块只靠 2pt 轨圈辨认，原 12% 前景（白底 ≈ #e3e3e3）圈太淡。
  // Android JS 开关同吃 mobile-light，关态轨随之变深（与 iOS 对齐，有意为之）
  "switch-track-off": {
    usage:
      "Switch track when off. Foreground at low alpha, except mobile-light, which takes the iOS system off-track grey so the shadowless white thumb stays visible.",
    values: extension(
      foregroundWash(18),
      foregroundWash(12),
      "rgba(255,255,255,0.18)",
      "rgba(120,120,128,0.43)",
    ),
  },
  // mobile iOS 原生开关（SwiftUI Toggle）的开态 tint（ADR-0203 决策 4 / SIGLA-1689）：系统滑块恒白，
  // 用 primary / foreground 时 mobile-dark 近白轨吞掉白滑块，故取中性灰（= muted-foreground 两档）；不用 systemGreen（绿 = 涨 / 多）。
  // web 开态轨跟其它选中填充走 primary，滑块改 primary-foreground。
  "switch-track-on": {
    usage:
      "Switch track when on. Web aliases primary, matching other selection fills; the thumb uses primary-foreground. Mobile iOS native tint is a neutral grey, never systemGreen or primary: the system thumb is always white, and a near-white track would hide it in dark.",
    values: extension(ref("primary"), ref("primary"), "#a4a4ab", "#636363"),
  },
  "switch-thumb-off": {
    usage:
      "White thumb of system controls: switch thumb when off, mobile slider thumb. White in every scheme.",
    values: extension(neutral(1), neutral(1), "#ffffff", "#ffffff"),
  },
  // 必须与 background 拉开：web dark 是 background 混 15% 前景（≈ 旧 background→secondary 87.5% 处，不透明——
  // secondary 已是半透明 fill 别名）；light 照搬 web 的 #e6e6e6 会贴底
  "chart-grid": {
    usage:
      "K-line grid lines on background. Decorative separator: only needs to part from the pane ground.",
    values: extension(
      mix(ref("background"), ref("foreground"), 15),
      mix(ref("card"), ref("foreground"), 20),
      "#18181e", // oklch(0.21 0.012 285)
      "#c8c8c8",
    ),
    // 随 elevated 底色一起抬（n1→n3 区间 87.5% 处，与 base 的 n0→n2 同口径；n3 ≈ .26）
    elevated: { "mobile-dark": "#212127" },
    contrast: [
      {
        on: ["background"],
        role: "control-edge",
        contrastWaiver: {
          reason: "K 线网格是装饰分隔线（1.4.11 不适用），只要求与 pane 底色（= background）拉得开",
          min: 1.1,
        },
      },
    ],
  },
  // web 对应 TradingView 刻度字（chartSurface.ts toolbarText = --muted-foreground）
  "chart-axis-text": {
    usage: "K-line price and time axis labels on background.",
    values: extension(ref("muted-foreground"), ref("muted-foreground"), "#97979e", "#666666"),
    contrast: textOn("background"),
  },
} as const satisfies Readonly<Record<string, ColorToken>>;

export type ColorTokenName = keyof typeof COLOR_TOKENS;

/** mobile 起源的扩展槽：四档按 web dark / web light / mobile dark / mobile light 并排写。 */
function extension(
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

/** 不在 dark 面 / 中性梯子上的散值（shadcn 原厂 sidebar / destructive-foreground / 半透明 input）。 */
function oklchLiteral(components: string): string {
  return `oklch(${components})`;
}
