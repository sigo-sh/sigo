// 版本 diff（ADR-0307 §7.3）：任两版本间按字段出统一格式（unified）行 diff——Title / Description / Body / 每个参考文件。纯函数，两壳的
// History tab 与编辑器保存冲突共用。行级 Myers 最短编辑脚本；同一段改动里先列删除再列新增（与 `diff -u` 读感一致）。

export type SkillDiffLineKind = "context" | "removed" | "added";

export interface SkillDiffLine {
  readonly kind: SkillDiffLineKind;
  readonly text: string;
}

/** 一段改动连同前后上下文。`oldStart` / `newStart` 是 1 起的行号；那一侧没有行时为 0（同 `diff -u`）。 */
export interface SkillDiffHunk {
  readonly oldStart: number;
  readonly newStart: number;
  readonly lines: readonly SkillDiffLine[];
}

/** 改动前后各留几行上下文。 */
export const SKILL_DIFF_CONTEXT_LINES = 3;

/** 空文本算零行（不是一行空串）：从无到有只出新增。 */
function linesOf(text: string): string[] {
  return text === "" ? [] : text.split("\n");
}

/** Myers O(ND) 行级最短编辑脚本。 */
function editScript(a: readonly string[], b: readonly string[]): SkillDiffLine[] {
  const n = a.length;
  const m = b.length;
  const max = n + m;
  const offset = max + 1;
  const v = new Int32Array(2 * max + 3);
  const trace: Int32Array[] = [];
  const pick = (row: Int32Array, k: number, d: number) =>
    k === -d || (k !== d && row[offset + k - 1]! < row[offset + k + 1]!);
  search: for (let d = 0; d <= max; d += 1) {
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      let x = pick(v, k, d) ? v[offset + k + 1]! : v[offset + k - 1]! + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x += 1;
        y += 1;
      }
      v[offset + k] = x;
      if (x >= n && y >= m) break search;
    }
  }
  const ops: SkillDiffLine[] = [];
  let x = n;
  let y = m;
  for (let d = trace.length - 1; d >= 0; d -= 1) {
    const row = trace[d]!;
    const k = x - y;
    const prevK = pick(row, k, d) ? k + 1 : k - 1;
    const prevX = d === 0 ? 0 : row[offset + prevK]!;
    const prevY = d === 0 ? 0 : prevX - prevK;
    while (x > prevX && y > prevY) {
      ops.push({ kind: "context", text: a[x - 1]! });
      x -= 1;
      y -= 1;
    }
    if (d > 0) {
      if (x === prevX) ops.push({ kind: "added", text: b[y - 1]! });
      else ops.push({ kind: "removed", text: a[x - 1]! });
    }
    x = prevX;
    y = prevY;
  }
  return groupChanges(ops.reverse());
}

/** 每段连续改动内删除在前、新增在后。 */
function groupChanges(ops: readonly SkillDiffLine[]): SkillDiffLine[] {
  const out: SkillDiffLine[] = [];
  let removed: SkillDiffLine[] = [];
  let added: SkillDiffLine[] = [];
  const flush = () => {
    out.push(...removed, ...added);
    removed = [];
    added = [];
  };
  for (const op of ops) {
    if (op.kind === "removed") removed.push(op);
    else if (op.kind === "added") added.push(op);
    else {
      flush();
      out.push(op);
    }
  }
  flush();
  return out;
}

/** 两段文本的统一格式行 diff；相同 → 空数组。相距不超过 2×上下文的改动并进同一个 hunk。 */
export function unifiedLineDiff(
  oldText: string,
  newText: string,
  context: number = SKILL_DIFF_CONTEXT_LINES,
): SkillDiffHunk[] {
  if (oldText === newText) return [];
  const ops = editScript(linesOf(oldText), linesOf(newText));
  const changed = ops.flatMap((op, index) => (op.kind === "context" ? [] : [index]));
  if (changed.length === 0) return [];
  // 每个改动行向两侧扩上下文，重叠 / 相接的区间合并
  const ranges: [number, number][] = [];
  for (const index of changed) {
    const start = Math.max(0, index - context);
    const end = Math.min(ops.length - 1, index + context);
    const last = ranges.at(-1);
    if (last !== undefined && start <= last[1] + 1) last[1] = Math.max(last[1], end);
    else ranges.push([start, end]);
  }
  // 每个操作之前已经过了几行旧 / 新文本
  const before: { old: number; new: number }[] = [];
  let oldSeen = 0;
  let newSeen = 0;
  for (const op of ops) {
    before.push({ old: oldSeen, new: newSeen });
    if (op.kind !== "added") oldSeen += 1;
    if (op.kind !== "removed") newSeen += 1;
  }
  return ranges.map(([start, end]) => {
    const lines = ops.slice(start, end + 1);
    const hasOld = lines.some((line) => line.kind !== "added");
    const hasNew = lines.some((line) => line.kind !== "removed");
    return {
      oldStart: before[start]!.old + (hasOld ? 1 : 0),
      newStart: before[start]!.new + (hasNew ? 1 : 0),
      lines,
    };
  });
}

/** 参与 diff 的版本内容（只认会进版本的文字字段）。 */
export interface SkillDiffSide {
  readonly title: string | null;
  readonly description: string;
  readonly body: string;
  readonly references: readonly { readonly path: string; readonly content: string }[];
}

export type SkillDiffField = "title" | "description" | "body" | "reference";

export interface SkillFieldDiff {
  readonly field: SkillDiffField;
  /** 参考文件的路径；其余字段为 null。 */
  readonly path: string | null;
  /** 参考文件是新增 / 删除 / 改动；文字字段恒 `changed`。 */
  readonly change: "added" | "removed" | "changed";
  readonly hunks: readonly SkillDiffHunk[];
}

/** 两个版本按字段的 diff（旧 → 新），只列变了的；参考文件按 path 排序。 */
export function diffSkillVersions(older: SkillDiffSide, newer: SkillDiffSide): SkillFieldDiff[] {
  const fields: SkillFieldDiff[] = [];
  const text = (field: Exclude<SkillDiffField, "reference">, a: string, b: string) => {
    const hunks = unifiedLineDiff(a, b);
    if (hunks.length > 0) fields.push({ field, path: null, change: "changed", hunks });
  };
  text("title", older.title ?? "", newer.title ?? "");
  text("description", older.description, newer.description);
  text("body", older.body, newer.body);
  const oldRefs = new Map(older.references.map((ref) => [ref.path, ref.content]));
  const newRefs = new Map(newer.references.map((ref) => [ref.path, ref.content]));
  const paths = [...new Set([...oldRefs.keys(), ...newRefs.keys()])].sort();
  for (const path of paths) {
    const a = oldRefs.get(path);
    const b = newRefs.get(path);
    const hunks = unifiedLineDiff(a ?? "", b ?? "");
    if (a === b) continue;
    fields.push({
      field: "reference",
      path,
      change: a === undefined ? "added" : b === undefined ? "removed" : "changed",
      hunks,
    });
  }
  return fields;
}
