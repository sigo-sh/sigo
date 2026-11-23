/**
 * 候选色板——**单一事实源**：候选行的色点 / 头条的色块托 / 概率图上那条线三者同色，图例才成立。
 *
 * 色走主题感知的分类色 token（uikit theme.css `--chart-1..5`，light/dark 各一套）。
 * **不写死 hex**——稿的 `PRED_PALETTE` 是 8 个硬编码色值，按 ADR-0061 走 token 而非像素。
 *
 * 一档色的三种形态**同住一行**（而非三张须手工保持同序的平行表）：Tailwind 不能动态拼
 * `${cls}/25`、recharts 又吃不了 class，故三种形态都得预先写出来——但同一个 `paletteIndex`
 * 取到的必然是同一档，这是结构保证的，不是注释承诺的。
 *
 * ⚠️ 取模会撞色：`paletteIndex` 相差 5 的两个候选同色。卡片只显 top-2、横幅与图只显 top-4
 * （撞色需 ≥6 腿且入选者恰好同余）——若届时实测撞色，按 ADR-0061「缺件走扩展」补 token，
 * 不是退回写死 hex。
 */
interface OutcomeColor {
  /** 实心色点 / 色块托里那个点。 */
  readonly dot: string;
  /** 色块托的淡底（稿是 `color-mix(… 26%, transparent)`）。 */
  readonly tray: string;
  /** CSS var 形态——给 recharts（它要色值，吃不了 Tailwind class）。ADR-0061 放行 var()。 */
  readonly cssVar: string;
}

const PALETTE: readonly OutcomeColor[] = [
  { dot: "bg-chart-1", tray: "bg-chart-1/25", cssVar: "var(--chart-1)" },
  { dot: "bg-chart-2", tray: "bg-chart-2/25", cssVar: "var(--chart-2)" },
  { dot: "bg-chart-3", tray: "bg-chart-3/25", cssVar: "var(--chart-3)" },
  { dot: "bg-chart-4", tray: "bg-chart-4/25", cssVar: "var(--chart-4)" },
  { dot: "bg-chart-5", tray: "bg-chart-5/25", cssVar: "var(--chart-5)" },
];

/** paletteIndex → 该候选那一档色（跨刷新、跨名次交叉不变；见 CONTEXT.md §paletteIndex）。 */
function outcomeColor(paletteIndex: number): OutcomeColor {
  return PALETTE[paletteIndex % PALETTE.length]!;
}

/** paletteIndex → 该候选的恒定色点色。 */
export function outcomeColorClass(paletteIndex: number): string {
  return outcomeColor(paletteIndex).dot;
}

/** paletteIndex → 该候选色块托的淡底色。 */
export function outcomeTrayClass(paletteIndex: number): string {
  return outcomeColor(paletteIndex).tray;
}

/** paletteIndex → 该候选在概率图上那条线的色（与其色块托 / 色点同源）。 */
export function outcomeColorVar(paletteIndex: number): string {
  return outcomeColor(paletteIndex).cssVar;
}
