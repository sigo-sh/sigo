/**
 * Outcomes 浏览卡图标/行圆点的兜底色板序号派生（SIGLA-1357，官方客户端行为观察）。
 *
 * 官方给两类「选第几号色」的问题，色值本身是展示细节（壳给 hex），这里只给**色板序号**：
 * - 无资产图可用时的兜底实心圆：按标的/身份字符串哈希稳定选色（同一张卡恒定同一色）；
 * - question 卡各行圆点：按结果在该 question 内的位置（结果数 ≤4）或概率排名（结果数 >4）选色，
 *   越界（排名超出色板长度）→ 无色点，壳渲空心圆框。
 */

/** 两套色板都是 4 色循环（官方实测色值）。 */
export const OUTCOME_ICON_PALETTE_SIZE = 4;

/** 字符哈希：`h = h * 31 + charCode`，32 位有符号溢出（官方 `qt` 同口径）。 */
function hashString(seed: string): number {
  let hash = 0;
  for (let index = 0; index < seed.length; index++) {
    hash = (hash * 31 + seed.charCodeAt(index)) | 0;
  }
  return hash;
}

/** 无图兜底实心圆的色板序号（0~3），按种子字符串哈希稳定选取。 */
export function outcomeHashPaletteIndex(seed: string): number {
  return Math.abs(hashString(seed)) % OUTCOME_ICON_PALETTE_SIZE;
}

/**
 * question 卡结果行圆点的色板序号：结果数 ≤4 按该结果在 question 内的原始位置
 * （`positionInQuestion`，wire 顺序，非按概率排序后的展示顺序）；结果数 >4 按概率降序排名
 * （`rankByChance`，0 起）。序号落在色板之外（理论上只有 `rankByChance` 分支可能）→ `undefined`，
 * 壳渲空心圆框、不画色点。
 */
export function outcomeRowPaletteIndex(
  outcomeCount: number,
  positionInQuestion: number,
  rankByChance: number,
): number | undefined {
  const index = outcomeCount <= 4 ? positionInQuestion : rankByChance;
  return index >= 0 && index < OUTCOME_ICON_PALETTE_SIZE ? index : undefined;
}
