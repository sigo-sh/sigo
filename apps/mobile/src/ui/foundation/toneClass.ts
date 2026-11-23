// tone → 文字色的唯一出处（SIGLA-1605，ADR-0185 决策 3 的 tone 轴）。
// 此前同一张映射各屏各写一份（`pnlColorClass` / `signedToneClass` / historyCards / Leaderboard / Vault / 行情行…），
// 「中性」漂在 foreground / muted-foreground / text-3 三档之间。现在只有一种口径：
//   · `neutral` = text-3 弱化色 —— 零值 / 无涨跌 / 无数据 / 未触发（与内核 signed 投影的 neutral 同义）；
//   · 不传 tone（`undefined`）= 主文字色 —— 不带语义色，遮罩态（Hide balances，ADR-0137）也走这一档：
//     遮值必须同时去掉涨跌色，且不能与「没数据」同色。
// 带背景的着色件（`Tag` / `ChangeBadge` / `Callout`）底色与字色成对，不经此表。
// 方向词汇 / 带符号数 → tone 的推导住 `platform/format/signedTone`（`trendTone` / `signTone`）。

/** 文字语义色（ADR-0185 tone 轴全集）。 */
export type TextTone = "long" | "short" | "warning" | "info" | "neutral";

/** 带符号数值的三态（盈亏 / 涨跌 / 资金费）。 */
export type SignedTone = Extract<TextTone, "long" | "short" | "neutral">;

const TONE_TEXT: Record<TextTone, string> = {
  long: "text-long",
  short: "text-short",
  warning: "text-warning",
  info: "text-info",
  neutral: "text-text-3",
};

/** tone → 文字色类名；`undefined` = 主文字色（无语义色 / 遮罩态）。 */
export function toneClass(tone: TextTone | undefined): string {
  return tone === undefined ? "text-foreground" : TONE_TEXT[tone];
}
