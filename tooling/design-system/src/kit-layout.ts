// Web kit 板与 DS 组件卡共用的版面常量（ADR-0228 决策 2）。运行时（kit-runtime.tsx）与生成器（kit.ts）读同一份，
// 板高度由卡的 height 精确推出，不靠量。
export const BOARD_WIDTH = 1440;
export const BOARD_PAD = 48;
/** 板头（标题 + 说明）高度 */
export const BOARD_HEAD = 64;
/** 卡标题行高度 */
export const CARD_HEAD = 28;
/** 卡与卡、板头与首卡的间距 */
export const CARD_GAP = 32;

/** 一块板的总高：上下 padding + 板头 + 每张卡（标题行 + 内容区），之间 CARD_GAP。 */
export function boardHeight(cardHeights: readonly number[]): number {
  const cards = cardHeights.reduce((sum, h) => sum + CARD_HEAD + h, 0);
  return BOARD_PAD * 2 + BOARD_HEAD + CARD_GAP * cardHeights.length + cards;
}
