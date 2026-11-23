// 平台中立设计 token —— **light / dark 两档完整对称**的 semantic palette（SIGLA-520）。
//
// 取值的唯一真相源是 `packages/design-tokens`（ADR-0184）：两档基础值由生成器写进同目录
// `palette.generated.ts`（`pnpm tokens:generate`，手改会被 `pnpm tokens:check` 拦下），本模块
// 不再手填任何色值。设计理由（mobile 比 web 亮一档、plain / grouped 两种底色、半透明控件填充、
// sheet 子树的 elevated 档，ADR-0195）写在 design-tokens 的 `semantic.ts` / `primitives.ts`，
// 面阶梯由那边的 `ladder.test.ts`、对比度由 trade-settings 的 `contrast.test.ts` 钉死。
//
// className 侧（tailwind.config.js）只写 `var(--color-*)`、由 `themeVars.ts` 从这里生成变量值；
// imperative 侧（RN style / icon color / header tint）走 `useThemeColors()` 读这里的对象（ADR-0114）。
//
// ⚠️ 与本模块无关的一处：`ui/foundation/fixedColors.ts` 的 `shareCard` 组是**分享卡专属恒定色板**
// （ADR-0099 对外发布物，刻意不吃 App 主题）——绝不要把它接进来。
//
// 🔒 涨跌六槽（`long`/`short`/`longFill`/`shortFill`/`longWash`/`shortWash`）由 `@sigla/trade-settings`
// 按 (配色档 × 冷暖轴 × 明暗主题) 运行期解析（SIGLA-801，ADR-0139 §9）；生成产物里它们的值只是
// classic/cool 默认档兜底，这里逐组覆盖。`paletteTable` 是 3 屏型 × 2 层级 × 2 主题 × 3 档 × 2 冷暖共 72 组的预算表
// （模块加载期建一次，`useThemeColors()` 与 `themeVarStyles` 都只做查表，不在渲染期重算；ADR-0366 后
// 主题维度同值，仍保留该下标形状）。`darkPalette`/`lightPalette`/`themePalettes` 保留作为
// classic/cool 默认档快照，供不需要跟随配色偏好的消费方（导航 chrome、结构性测试）沿用。
import {
  COLOR_PREFERENCES,
  resolveFillTones,
  resolveTradeColorProperties,
  UP_TONES,
  type ColorPreference,
  type UpTone,
} from "@sigla/trade-settings";

import {
  generatedChatOverrides,
  generatedElevatedOverrides,
  generatedGroupedOverrides,
  generatedPalettes,
} from "./palette.generated";
import type { ResolvedTheme } from "./themePreference";

export interface ThemePalette {
  /** 当前屏的底色（--background）：plain 屏白 / grouped 屏灰（按屏型作用域取值，ADR-0195） */
  readonly background: string;
  /** 内容卡片（--card）：plain 屏是灰面板，grouped 屏是白卡（按屏型作用域取值，ADR-0195） */
  readonly card: string;
  /** 最强控件填充（半透明）：激活 IconButton / 选中 Chip */
  readonly fill: string;
  /** 常规控件填充（半透明）：Segmented 轨 / IconButton 静态 / 盒式输入框外框 */
  readonly fill2: string;
  /** 最弱填充（半透明）：骨架屏 / 图标底座这类只靠面本身存在的物件 */
  readonly fill3: string;
  /** 嵌在已填充框里的实心小键（TP/SL 金额框的单位切换键），各档等于 `card` */
  readonly chip: string;
  /**
   * 浮在内容上方的不透明控件面（Bot 聊天的顶栏圆键 / 名字胶囊 / 输入框，ADR-0195 Addendum）：light 白、dark 亮于
   * 气泡一档。配 `useThemeElevation().overlay` 阴影用。
   */
  readonly float: string;
  /** 不透明描边（--border） */
  readonly border: string;
  /** 半透明发丝分隔线，叠在任意面上都成立 */
  readonly hair: string;
  /** 主文字（--foreground） */
  readonly foreground: string;
  /** 次要文字（--muted-foreground） */
  readonly mutedForeground: string;
  /** 三级文字 */
  readonly text3: string;
  /**
   * 交易涨色 —— **文字 / 图标口径**（--long）。取配色档原值、两档同色（ADR-0366，
   * 不再为 light AA 压暗）；实心填充面仍引用 `longFill`，语义槽保持分开。
   * 值随 (配色档, 冷暖轴) 变化，见文件头 SIGLA-801 说明。
   */
  readonly long: string;
  /** 交易跌色 —— 文字 / 图标口径（--short）。实心填充面用 `shortFill`。 */
  readonly short: string;
  /**
   * 交易涨色 —— **实心填充面口径**：markets 涨跌药丸 / Buy·Sell 主按钮 / SideToggle，
   * 一律「填充 + `onFill` 白字」。取配色档原值（两档同值）；ADR-0366 起文字档同值，
   * 但两槽语义仍分开，消费点按「文字 / 实心面」选槽。
   */
  readonly longFill: string;
  /** 交易跌色 —— 实心填充面口径。见 `longFill`。 */
  readonly shortFill: string;
  /** 涨色淡填充（--long-wash）。取 `longFill` 加透明度，两档同值。 */
  readonly longWash: string;
  /** 跌色淡填充（--short-wash）。取 `shortFill` 加透明度，两档同值。 */
  readonly shortWash: string;
  /**
   * 强调色（--primary）。**ADR-0118 决策② 后不再是品牌海港青，而是「无主色」的最高对比中性**：
   * dark 近白 / light 近黑。要「一眼看出可点」的链接与提示改用 `info`（青），别拿它顶替。
   */
  readonly primary: string;
  /** primary 淡填充（--primary-dim） */
  readonly primaryDim: string;
  /** primary 面上的对比字色（--primary-foreground） */
  readonly primaryForeground: string;
  /**
   * 提示 / 链接青（--info）。ADR-0118 把原品牌海港青降到这一槽，口径是**链接、外链、tx hash
   * 这类「可点」的文字色**，不做大面积填充。light 档为过 AA 压过 L（见文件头「语义色刻意压 L」）。
   */
  readonly info: string;
  /**
   * **实心填充面上的字**（long/short/primary 填充按钮 · SideToggle 选中腿 · 涨跌药丸）。
   * 独立语义槽，**深字、不随主题变**（填充色本就不随主题变，字色跟着不变；SIGLA-1573 前 light 白字
   * 对原色只有 1.84–3.53:1，深字为 5.43–10.43:1）——消费端一律只引用
   * 这一个 token，不准像 `primaryForeground`/`foreground` 那样各自散装：那正是 SIGLA-548 ② 里
   * 「同一行 Buy 白字 / Sell 黑字」的成因，token 收口后该问题架构上不可能重演。
   */
  readonly onFill: string;
  /**
   * disabled 控件的**文字**色。disabled 底面固定用中性的 `fill2`（只降底、不降字），
   * 故此色的口径是「对 fill2 与对 background 都达 AA 4.5:1」——`opacity-40` 连字一起降到 1.7:1
   * 的老做法把「下一步该做什么」这句话读没了（SIGLA-548 ③）。
   */
  readonly disabledText: string;
  /** 状态色·警告（--warning）；原先只活在 tailwind.config，现收进 palette 保两侧对称 */
  readonly warning: string;
  /** 遮罩 */
  readonly scrim: string;
  /**
   * 开关（`Toggle`）关态轨道：前景色的半透明洗（稿 `color-mix(--foreground 18%/12%)`），
   * 开态轨道直接吃 `foreground`。只走 imperative 侧（颜色过渡要进 style），不进 className token 表。
   */
  readonly switchTrackOff: string;
  /**
   * iOS 原生开关（SwiftUI Toggle）的开态 tint：中性灰，系统滑块恒白（暗色用 foreground 会白轨吞白滑块）。
   * Android JS 开关的开态轨道仍吃 `foreground`（SIGLA-1689 / ADR-0203 决策 4）。
   */
  readonly switchTrackOn: string;
  /** 开关关态滑块：稿两档同为纯白（压在半透明轨上，靠阴影与轨道分层）。 */
  readonly switchThumbOff: string;
  /** K 线网格线。**必须与 `background` 拉开**——light 是白画布，照搬 web light 的 `#e6e6e6` 会贴到底色上、网格几乎消失 */
  readonly chartGrid: string;
  /** K 线刻度文字（价格/时间轴） */
  readonly chartAxisText: string;
  /**
   * 预测市场 Yes 结果色（ADR-0139 决策 10）：二元结果非价格方向，**恒定不随配色偏好翻转**，
   * 按主题固定（取生成产物，不经运行期覆盖）——与 `long`（跟随配色档 × 冷暖轴）分槽。
   */
  readonly outcomeYes: string;
  /** 预测市场 No 结果色。见 `outcomeYes`。 */
  readonly outcomeNo: string;
  /**
   * 预测市场 Yes 结果色的**实心填充**口径（Buy Yes 按钮 · Yes|No 分段选中腿，SIGLA-2170）。本槽取
   * 默认配色档的 long-fill 原值，两主题同值、不经运行期偏好覆盖（不在 `TradeSlots` 里）。
   * 填充上的字走 `onFill`。
   */
  readonly outcomeYesFill: string;
  /** 预测市场 No 结果色的实心填充口径。见 `outcomeYesFill`。 */
  readonly outcomeNoFill: string;
}

/**
 * 结果色填充两槽（SIGLA-2170）不进 design-tokens 生成链，在本壳由生成产物派生：取该主题生成档的
 * `longFill` / `shortFill`——生成器恒取默认配色档 classic + cool（hex 单一出处仍是 `@sigla/trade-settings`），
 * 且这里读的是生成常量、不是 `cachedTradeSlots` 的运行期解析值，故不随用户配色偏好翻转。
 * 不新开语义 token 的缘由：token 会进 canvas 镜像 `design/project/ds/berth/tokens.css`，须先发布 canvas。
 */
export const DERIVED_PALETTE_KEYS = ["outcomeYesFill", "outcomeNoFill"] as const;
type DerivedPaletteKey = (typeof DERIVED_PALETTE_KEYS)[number];

function outcomeFillSlots(theme: ResolvedTheme): Pick<ThemePalette, DerivedPaletteKey> {
  return {
    outcomeYesFill: generatedPalettes[theme].longFill,
    outcomeNoFill: generatedPalettes[theme].shortFill,
  };
}

/** 淡填充口径的透明度——镜像 `@sigla/trade-settings` 的 `--long-wash` 取值（两档同值）。 */
const DIM_ALPHA = 0.2;

function toDimRgba(hex: string): string {
  const value = parseInt(hex.slice(1), 16);
  return `rgba(${(value >> 16) & 0xff},${(value >> 8) & 0xff},${value & 0xff},${DIM_ALPHA})`;
}

type TradeSlots = Pick<
  ThemePalette,
  "long" | "short" | "longFill" | "shortFill" | "longWash" | "shortWash"
>;

/**
 * 六个交易涨跌槽——单一 hex 出处收敛到 `@sigla/trade-settings`（SIGLA-801，ADR-0139 §9）。
 * 文字口径（long/short）经 `resolveTradeColorProperties` 解析；ADR-0366 起两档同值。
 * 填充口径（longFill/shortFill/longWash/shortWash）走 `resolveFillTones`，两档同值。
 * hex 统一转小写——`TRADE_PALETTES` 里 brand/colorblind
 * 两档手填的是大小写混写的十六进制，本文件其余全部字面量都是小写，混写会踩 `palette.test.ts`
 * 「6 位小写 hex 或 rgba()」的形态闸。
 */
function resolveTradeSlots(
  theme: ResolvedTheme,
  preference: ColorPreference,
  upTone: UpTone,
): TradeSlots {
  const text = resolveTradeColorProperties(preference, upTone, theme);
  const fill = resolveFillTones(preference, upTone);
  const longFill = fill.long.toLowerCase();
  const shortFill = fill.short.toLowerCase();
  return {
    long: text["--long"].toLowerCase(),
    short: text["--short"].toLowerCase(),
    longFill,
    shortFill,
    longWash: toDimRgba(longFill),
    shortWash: toDimRgba(shortFill),
  };
}

/**
 * 屏型（ADR-0195 决策 3）：`grouped` 灰底白卡（设置 / 账户 / 表单），`plain` 白底、卡片取灰面板
 * （交易 / 行情 / 列表），`chat` 浅灰底、其余同 plain（Bot 聊天，浮起控件走 `float`，ADR-0195 Addendum）。
 * 由 `Screen` / sheet 宿主声明，组件不感知。
 */
export type ScreenSurface = "grouped" | "plain" | "chat";

/**
 * 面层级（ADR-0195 决策 4）：`elevated` = sheet / 浮层子树，dark 档把底色与卡片各抬一档，
 * light 档不改面色（层级交给阴影与遮罩）。
 */
export type SurfaceLevel = "base" | "elevated";

// 涨跌六槽只随 (主题, 配色档, 冷暖) 变，与屏型 / 层级无关：预算表按 3 屏型 × 2 层级展开时别重复跑
// 运行期解析（ADR-0366 后两档同值），同一组只算一次。
const tradeSlotsCache = new Map<string, TradeSlots>();

function cachedTradeSlots(
  theme: ResolvedTheme,
  preference: ColorPreference,
  upTone: UpTone,
): TradeSlots {
  const key = `${theme}:${preference}:${upTone}`;
  const cached = tradeSlotsCache.get(key);
  if (cached !== undefined) return cached;
  const slots = resolveTradeSlots(theme, preference, upTone);
  tradeSlotsCache.set(key, slots);
  return slots;
}

export function resolveThemePalette(
  theme: ResolvedTheme,
  preference: ColorPreference,
  upTone: UpTone,
  surface: ScreenSurface = "plain",
  level: SurfaceLevel = "base",
): ThemePalette {
  return {
    ...generatedPalettes[theme],
    ...outcomeFillSlots(theme),
    ...(surface === "grouped" ? generatedGroupedOverrides[theme] : {}),
    ...(surface === "chat" ? generatedChatOverrides[theme] : {}),
    ...(level === "elevated" ? generatedElevatedOverrides[theme] : {}),
    ...cachedTradeSlots(theme, preference, upTone),
  };
}

const RESOLVED_THEMES: readonly ResolvedTheme[] = ["light", "dark"];
export const SCREEN_SURFACES: readonly ScreenSurface[] = ["plain", "grouped", "chat"];
export const SURFACE_LEVELS: readonly SurfaceLevel[] = ["base", "elevated"];

export type PaletteTable = Record<
  ScreenSurface,
  Record<SurfaceLevel, Record<ResolvedTheme, Record<ColorPreference, Record<UpTone, ThemePalette>>>>
>;

/**
 * 3 屏型 × 2 层级 × 2 主题 × 3 档 × 2 冷暖共 72 组的预算表——模块加载期建一次。`useThemeColors()` 与 `themeVarStyles`
 * 只做查表，配色偏好切换不重算（ADR-0366 后两档同值），也不重建任何 runtime。
 */
export const paletteTable: PaletteTable = Object.fromEntries(
  SCREEN_SURFACES.map((surface) => [
    surface,
    Object.fromEntries(
      SURFACE_LEVELS.map((level) => [
        level,
        Object.fromEntries(
          RESOLVED_THEMES.map((theme) => [
            theme,
            Object.fromEntries(
              COLOR_PREFERENCES.map((preference) => [
                preference,
                Object.fromEntries(
                  UP_TONES.map((upTone) => [
                    upTone,
                    resolveThemePalette(theme, preference, upTone, surface, level),
                  ]),
                ),
              ]),
            ),
          ]),
        ),
      ]),
    ),
  ]),
) as PaletteTable;

/** classic/cool 默认档 plain·base 快照——供不需要跟随配色偏好的消费方（导航 chrome、结构性测试）使用。 */
export const darkPalette: ThemePalette = paletteTable.plain.base.dark.classic.cool;
export const lightPalette: ThemePalette = paletteTable.plain.base.light.classic.cool;

export const themePalettes: Record<ResolvedTheme, ThemePalette> = {
  light: lightPalette,
  dark: darkPalette,
};
