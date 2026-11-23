// 两个版本源码的逐行对比（SIGLA-1881 web 代码弹窗的 diff 视图）：按最长公共子序列（LCS）对齐，得出每行是没变 / 删了 / 加了
// （带新旧行号），一处修改画成「删旧行在前、加新行在后」；改动外的长段未改行折叠（改动前后各留 3 行）；外加增删行数。
// 两壳共用，壳只渲染。
// 策略脚本最多几百行，O(n·m) 的 LCS 足够。

export type DiffLine =
  | {
      readonly kind: "same";
      readonly oldNumber: number;
      readonly newNumber: number;
      readonly text: string;
    }
  | { readonly kind: "removed"; readonly oldNumber: number; readonly text: string }
  | { readonly kind: "added"; readonly newNumber: number; readonly text: string };

/** 一段要逐行画出的行，或一段折叠起来的未改行（点开再看）。 */
export type DiffBlock =
  | { readonly kind: "lines"; readonly lines: readonly DiffLine[] }
  | { readonly kind: "fold"; readonly lines: readonly DiffLine[] };

export interface SourceDiff {
  readonly blocks: readonly DiffBlock[];
  readonly added: number;
  readonly removed: number;
}

function splitLines(source: string): string[] {
  return source.split("\n").map((line) => (line.endsWith("\r") ? line.slice(0, -1) : line));
}

/** LCS 对齐出逐行的增删。 */
function diffLines(base: readonly string[], target: readonly string[]): DiffLine[] {
  const rows = base.length;
  const cols = target.length;
  // lcs[i][j] = base[i..] 与 target[j..] 的最长公共子序列长度
  const lcs = Array.from({ length: rows + 1 }, () => new Int32Array(cols + 1));
  for (let i = rows - 1; i >= 0; i -= 1) {
    for (let j = cols - 1; j >= 0; j -= 1) {
      lcs[i]![j] =
        base[i] === target[j]
          ? lcs[i + 1]![j + 1]! + 1
          : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
    }
  }
  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < rows || j < cols) {
    if (i < rows && j < cols && base[i] === target[j]) {
      lines.push({ kind: "same", oldNumber: i + 1, newNumber: j + 1, text: base[i]! });
      i += 1;
      j += 1;
    } else if (j >= cols || (i < rows && lcs[i + 1]![j]! >= lcs[i]![j + 1]!)) {
      lines.push({ kind: "removed", oldNumber: i + 1, text: base[i]! });
      i += 1;
    } else {
      lines.push({ kind: "added", newNumber: j + 1, text: target[j]! });
      j += 1;
    }
  }
  return lines;
}

/** 改动前后各留几行未改行作上下文，其余未改行折叠。 */
const CONTEXT_LINES = 3;

/** 未改行连成的段：改动外超出上下文的部分折叠（开头 / 结尾的段只在靠改动的一侧留上下文；整份没改动就全折）。 */
function foldUnchanged(lines: readonly DiffLine[]): DiffBlock[] {
  const blocks: DiffBlock[] = [];
  const pushLines = (part: readonly DiffLine[]) => {
    if (part.length === 0) return;
    const last = blocks.at(-1);
    if (last?.kind === "lines")
      blocks[blocks.length - 1] = { kind: "lines", lines: [...last.lines, ...part] };
    else blocks.push({ kind: "lines", lines: part });
  };
  let start = 0;
  while (start < lines.length) {
    if (lines[start]!.kind !== "same") {
      pushLines([lines[start]!]);
      start += 1;
      continue;
    }
    let end = start;
    while (end < lines.length && lines[end]!.kind === "same") end += 1;
    const run = lines.slice(start, end);
    const keepHead = start === 0 ? 0 : CONTEXT_LINES;
    const keepTail = end === lines.length ? 0 : CONTEXT_LINES;
    if (run.length > keepHead + keepTail) {
      pushLines(run.slice(0, keepHead));
      blocks.push({ kind: "fold", lines: run.slice(keepHead, run.length - keepTail) });
      pushLines(run.slice(run.length - keepTail));
    } else {
      pushLines(run);
    }
    start = end;
  }
  return blocks;
}

export function sourceDiff(base: string, target: string): SourceDiff {
  const lines = diffLines(splitLines(base), splitLines(target));
  return {
    blocks: foldUnchanged(lines),
    added: lines.filter((line) => line.kind === "added").length,
    removed: lines.filter((line) => line.kind === "removed").length,
  };
}
