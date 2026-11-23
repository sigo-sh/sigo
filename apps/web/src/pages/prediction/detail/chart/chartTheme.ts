/**
 * chartTheme — 概率图的几何常量 + 单线语义色（壳侧展示决策）。
 *
 * **多线配色不在这里**：走 `../outcomePalette` 的 `outcomeColorVar(paletteIndex)`——那是「候选行色点 /
 * 头条色块托 / 图上那条线」三者同色的单一事实源，本层不另建池（另建会破坏图例与列表的同色不变量）。
 * 配色一律走主题感知 token（`--chart-1..5`，ADR-0056/0061：token 优先于像素，不硬写 hex）。
 */

/**
 * 单线（binary）走**涨跌语义色**、与头部大字同源——沿用 ticket 04 既有决策，不在本票推翻。
 * 多线场景涨跌语义不成立（候选之间无涨跌可言）→ 走 `outcomePalette` 的 `outcomeColorVar(paletteIndex)`，
 * **与候选行色点 / 头条色块托同源**（那是全页色的单一事实源，本层不另建池）。
 */
export function singleSeriesColor(positive: boolean): string {
  return positive ? "var(--long)" : "var(--short)";
}

/**
 * **图区外框高**（px）——不是 SVG 高，是 `ChartBox` 那个恒高盒子的高（ADR-0065 A-17）。
 *
 * 🔴 恒定是**结构性**的，不靠内容恰好一样长：图例行只在 3–4 条线时出，占位/空态一条线都没有，
 * updown 还多两个档——只要外框跟着内容走，「加载完不跳」就只能是巧合。盒高钉死后，SVG 用
 * `flex-1` 吃剩下的空间（图例换行也由它吸收）。
 *
 * `285 = 260 + gap 6 + 图例行 19`：**单行图例时绘图区恰好 260** = 稿上的原尺寸不退化；
 * 没有图例的档（binary 裸图 / updown Price）绘图区就是整 285，更舒展。
 */
export const CHART_BOX_HEIGHT = 285;

/** SVG 内边距：右侧留 Y 轴标签、底部留月份轴。 */
export const MARGIN = { top: 10, right: 46, bottom: 22, left: 4 } as const;

/**
 * 末端标签模式额外预留的右侧宽度（px）——标签画在这条带里，Y 轴再右移到它外侧，
 * 否则标签与轴刻度互相覆盖（实测「Argentina 41.7%」被「45%」盖住）。
 */
export const END_LABEL_RESERVE = 84;

/** 折线宽度（官方为细线，锯齿原始数据清晰可辨）。 */
export const LINE_WIDTH = 1.5;

/** 十字线右侧折线的褪色程度（官方 hover 时右半边整体变灰）。 */
export const DIMMED_OPACITY = 0.25;

/** 末端标签模式下，两条线标签的最小垂直间距（px），防重叠。 */
export const LABEL_MIN_GAP = 18;
