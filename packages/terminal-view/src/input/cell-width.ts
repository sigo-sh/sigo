// 预编辑串的格宽：东亚宽字符（Unicode EastAsianWidth = W / F）与常见表情占 2 格，其余占 1 格。
// 只用于画预编辑覆盖层，与 Ghostty 对 CJK、谚文、全角符号的判定一致；罕见区段按 1 格处理。

/** [起, 止] 闭区间，按起点升序。 */
const WIDE_RANGES: readonly (readonly [number, number])[] = [
  [0x1100, 0x115f], // 谚文初声
  [0x231a, 0x231b],
  [0x2329, 0x232a],
  [0x23e9, 0x23ec],
  [0x2e80, 0x303e], // CJK 部首、康熙部首、CJK 符号与标点
  [0x3041, 0x33ff], // 平假名、片假名、注音、谚文兼容字母、CJK 兼容
  [0x3400, 0x4dbf], // CJK 扩展 A
  [0x4e00, 0x9fff], // CJK 统一汉字
  [0xa000, 0xa4cf], // 彝文
  [0xa960, 0xa97f], // 谚文初声扩展 A
  [0xac00, 0xd7a3], // 谚文音节
  [0xf900, 0xfaff], // CJK 兼容汉字
  [0xfe10, 0xfe19], // 竖排标点
  [0xfe30, 0xfe6f], // CJK 兼容形式、小写变体
  [0xff00, 0xff60], // 全角 ASCII
  [0xffe0, 0xffe6], // 全角符号
  [0x1f300, 0x1f64f], // 杂项符号与象形、表情
  [0x1f680, 0x1f6ff], // 交通与地图
  [0x1f900, 0x1f9ff], // 补充符号与象形
  [0x20000, 0x3fffd], // CJK 扩展 B 及以后
];

function isWide(codePoint: number): boolean {
  let low = 0;
  let high = WIDE_RANGES.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const range = WIDE_RANGES[middle];
    if (!range) return false;
    if (codePoint < range[0]) high = middle - 1;
    else if (codePoint > range[1]) low = middle + 1;
    else return true;
  }
  return false;
}

/** 一个字素簇占几格：按首个码点判定。 */
export function graphemeCells(grapheme: string): 1 | 2 {
  const codePoint = grapheme.codePointAt(0);
  return codePoint !== undefined && isWide(codePoint) ? 2 : 1;
}
