// 更早历史的对齐（ADR-0028「本地历史」，SIGO-287）：本地 VT 只留近期历史，滚到顶后用 core 的
// `terminal.read lines=N` 补拉。core 不按偏移分页，读到的是「屏幕之上 N 行 + 当前屏幕」的纯文本，而且读的那一刻
// 终端可能又有了新输出。这里按内容对齐：在 core 文本里找本地最旧的几行，取它之前的部分作为更早历史。
// 新输出只会把本地最旧行在 core 文本里的位置往前推，按内容找不受影响，屏幕与历史不错位、不重复。

/** 用本地最旧的这么多行做锚。 */
export const EARLIER_ANCHOR_LINES = 6;

export interface EarlierHistory {
  /** 本地最旧一行之前的行（最旧在前，已去行尾空白）。 */
  readonly lines: readonly string[];
  /** 找到了本地最旧的几行。为假时 `lines` 是 core 读到的全部，可能与本地内容重复。 */
  readonly aligned: boolean;
}

function splitLines(text: string): string[] {
  const lines = text.split(/\r?\n/).map((line) => line.trimEnd());
  // 末尾的换行不算一行。
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

/** 锚（本地最旧的几行）在 core 行里出现的位置。 */
function occurrences(lines: readonly string[], anchor: readonly string[]): number[] {
  const found: number[] = [];
  for (let at = 0; at + anchor.length <= lines.length; at += 1)
    if (anchor.every((line, offset) => lines[at + offset] === line)) found.push(at);
  return found;
}

/**
 * 从 core 读回的文本里切出本地最旧一行之前的部分。
 * - `oldest`：本地最旧的几行文字（历史为空时是屏幕最上面几行），去行尾空白。
 * - `localLines`：本地历史行数 + 屏幕行数，用来估计锚在 core 文本里的位置；多处相同内容时取离估计最近的一处。
 */
export function alignEarlierHistory(
  text: string,
  oldest: readonly string[],
  localLines: number,
): EarlierHistory {
  const lines = splitLines(text);
  const anchor = oldest.slice(0, EARLIER_ANCHOR_LINES).map((line) => line.trimEnd());
  // 全空白的锚找不出位置。
  if (!anchor.some((line) => line !== "")) return { lines, aligned: false };
  const found = occurrences(lines, anchor);
  if (!found.length) return { lines, aligned: false };
  const expected = lines.length - localLines;
  let best = found[0] ?? 0;
  for (const at of found) if (Math.abs(at - expected) < Math.abs(best - expected)) best = at;
  return { lines: lines.slice(0, best), aligned: true };
}
