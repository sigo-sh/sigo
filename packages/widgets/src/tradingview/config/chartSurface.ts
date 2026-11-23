import type { TradingViewTheme } from "../types";

/**
 * 图表画布 / chrome 背景的**单一事实源**——对齐 uikit `theme.css` 的 `--card`。
 *
 * TV widget 跑在 iframe/canvas 里读不到 CSS `--card`，故 pane 背景（widgetOptions
 * 的 `paneProperties.background`）与 toolbar/scale/timeAxis 的 chrome（customCssText
 * 注入的 `--tv-color-*-background`）都必须以字面量硬编码同步。收进本常量后，
 * `--card` 再改只需动这一处。
 *
 * ⚠️ 改这里须同步 `packages/uikit/src/styles/theme.css` 的 `--card`
 * （dark / light 各一），否则图表又会与四周面板色差。
 * 🔒 这条同步现在由 `chartSurface.test.ts` 钉死——它比对 `CHART_TOKEN_SOURCES` 记的
 * oklch 与 `theme.css` 里的实际值。ADR-0118 把 dark 整套换成冷蓝 hue 262 时正是漏了这里
 * （本常量停在改动前的中性灰 `#141414`），闸缺位所以没人报红。
 */
export const CHART_SURFACE: Readonly<Record<TradingViewTheme, string>> = {
  dark: "#111117", // = --card(dark) oklch(0.18 0.012 285)
  light: "#ffffff", // = --card(light) oklch(1 0 0)
};

/**
 * TV chrome（下拉菜单 / hover / toolbar 文字 / 收藏星）的 dark 档镜像。
 *
 * **只有 dark**：ADR-0118 重铸的就只有 dark 档，light 档的 token 一个字节没动，
 * 故 light 侧那几个字面量（`#666` / `#787b86` / `#f4a203` / `#f8f8f8`）保持原样，
 * 不在本镜像内——把它们搬进来会伪造出「light 也被重铸过」的印象。
 *
 * ⚠️ 同一个旧值 `#404040` 在这里分流到两个槽，是有意的：它当年既做「菜单选中项」又做
 * 「收藏星 hover 底」，而 ADR-0118 之后 `--border` 与 `--accent` 撞成同值 ⇒ 若一律按
 * 旧 hex 机械映射，选中态会和 hover 态糊成一块。故选中项抬高一档，hover 底归位 `--accent`。
 *
 * `rowActive` 与 `tooltipSurface` 都是控件交互底色；后者实际用于工具栏按钮的 hover 伪元素。
 * 两者曾借用 `--tooltip` 的 .38，但 tooltip 现已跟随 `--popover`(.245)，低于菜单面（.285）。
 * 故改镜像专用 `--chart-control-highlight`，保留菜单面 < hover < 选中的层级。
 *
 * 📌 遗留：app 侧浮层已按 ADR-0128 统一（面 `--popover` + 行 `--overlay-row`），**TV chrome 这套
 * 三档（面 / hover / 选中）没跟**——TV 表达不了「选中 = 同底 + 加粗 + 换字色」，只能靠第三档面色。
 * 要让 TV 菜单和 app 下拉长得一样，得单独决策，不在 ADR-0128 范围内。
 *
 * ADR-0223 起 `--muted` / `--accent` 是半透明 fill 的别名，TV 要不透明字面量：菜单面改镜像浮层面
 * `--popover`，hover 镜像 `--fill` 叠在 `--popover` 上的合成色（两者任一改动都要重算 rowHover）。
 */
export const CHART_CHROME_DARK = {
  menuSurface: "#212127", // = --popover oklch(0.25 0.012 285)：下拉菜单 / item 底 / summary
  rowHover: "#3c3c41", // = --fill（前景 12%）叠 --popover 的合成色：item hover / 按钮 hover / 星 hover 底
  rowActive: "#414249", // = --chart-control-highlight oklch(0.38 0.012 285)：菜单选中项
  tooltipSurface: "#414249", // = --chart-control-highlight：工具栏按钮 hover，非 tooltip 浮层
  toolbarText: "#aaaab1", // = --muted-foreground oklch(0.74 0.01 285)
  favoriteStar: "#ff8f34", // = --warning oklch(0.7573 0.1671 54.84)：稿把星改成 warning（ADR-0118 点名未跟）
} as const;

/**
 * 上面每个字面量镜像的是 `theme.css` 里的哪个 token、当时的 oklch 是什么。
 * **只给 `chartSurface.test.ts` 用**——闸拿它去 `theme.css` 对账：那边一改，这边不改就红，
 * 红的时候照 oklch 重算 hex 填回来即可。不做 oklch→sRGB 换算，闸要拦的是「theme.css 动了
 * 而镜像没动」，不是「换算写错了」。
 */
export const CHART_TOKEN_SOURCES: Readonly<Record<string, { token: string; oklch: string }>> = {
  "CHART_SURFACE.dark": { token: "--card", oklch: "oklch(0.18 0.012 285)" },
  "CHART_SURFACE.light": { token: "--card", oklch: "oklch(1 0 0)" },
  "CHART_CHROME_DARK.menuSurface": { token: "--popover", oklch: "oklch(0.25 0.012 285)" },
  "CHART_CHROME_DARK.rowHover": {
    token: "--fill",
    oklch: "color-mix(in oklch, transparent, var(--foreground) 12%)",
  },
  "CHART_CHROME_DARK.rowActive": {
    token: "--chart-control-highlight",
    oklch: "oklch(0.38 0.012 285)",
  },
  "CHART_CHROME_DARK.tooltipSurface": {
    token: "--chart-control-highlight",
    oklch: "oklch(0.38 0.012 285)",
  },
  "CHART_CHROME_DARK.toolbarText": {
    token: "--muted-foreground",
    oklch: "oklch(0.74 0.01 285)",
  },
  "CHART_CHROME_DARK.favoriteStar": {
    token: "--warning",
    oklch: "oklch(0.7573 0.1671 54.84)",
  },
};
