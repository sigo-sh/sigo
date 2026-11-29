// 字体栈样本（SIGO-184）：中英混排、emoji、Nerd Font、连字、TUI 边框、块元素。浏览器测试与 Ghostty 并排
// 截图用同一份（`node packages/terminal-renderer/scripts/font-samples.ts` 输出成文本给 Ghostty `cat`）。
// 每个样本放在固定的行列，测试按格子位置读像素。

const ESC = "\x1b[";

export const SAMPLE_COLS = 48;
export const SAMPLE_ROWS = 12;

/** 各样本所在的格子（列、行）。 */
export const SAMPLE_AT = {
  /** 方框第一行：┌ 在第 0 列，─ 占第 1–20 列，┐ 在第 21 列；竖线 │ 在第 0、21 列的第 1、2 行。 */
  boxTop: { col: 0, row: 0, width: 22 },
  boxBottom: { row: 3 },
  /** 「中」在第 0–1 列。 */
  cjk: { col: 0, row: 4 },
  /** 😀 在第 0–1 列。 */
  emoji: { col: 0, row: 5 },
  /** 两格蓝底之后是蓝色的 Powerline 箭头（第 2 列）。 */
  powerline: { col: 2, row: 6 },
  /** `->` 在第 0–1 列。 */
  ligature: { col: 0, row: 7 },
  /** 第 8 行：░▒▓█▀▄⣿ 依次在第 0–6 列。 */
  blocks: { col: 0, row: 8 },
} as const;

export function fontSampleLines(): string[] {
  const inner = " ".repeat(20);
  return [
    `┌${"─".repeat(20)}┐ 中英 Mixed 混排`,
    `│${inner}│ \u{e0a0} main \u{f015} \u{f07b}`,
    `│${inner}│ ${ESC}1mBold${ESC}0m ${ESC}3mItalic${ESC}0m`,
    `└${"─".repeat(20)}┘ ┬┼┤├┴`,
    "中文混排 Mixed 日本語 한국어 ok",
    "😀 🚀 👍 ❤️ ✅ 🇨🇳 end",
    `${ESC}44m  ${ESC}0;34m\u{e0b0}${ESC}0m ${ESC}42;30m main ${ESC}0;32m\u{e0b0}${ESC}0m \u{e0b2}\u{e0b6}\u{e0b4}`,
    "-> => != === <= >= :: /* */ www",
    "░▒▓█▀▄⣿ ▁▂▃▄▅▆▇ ▏▎▍▌▋▊▉",
    "╔══╦══╗ ╭──╮ ╱╲╳ ┄┈╌ ━┃┏┓",
    "╚══╩══╝ ╰──╯ ║ ╟─╢ e\u{301} n\u{303}",
  ];
}

/** 整屏 VT：清屏、回到左上角、逐行输出。 */
export function fontSampleScreen(): string {
  return `${ESC}2J${ESC}H${fontSampleLines().join("\r\n")}`;
}
