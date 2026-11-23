// 聊天正文的受限 markdown 解析器（ADR-0211，SIG-247 从 `contexts/bot` 迁入）：白名单语法 = 粗体 / `#`–`###` 标题 /
// 无序+有序列表 / GFM 管道表，其余（链接 / 图片 / HTML / 代码 / 引用 / 斜体…）一律保持字面文字。
// 输出是 `RichText`：节点上没有 url / src 字段，渲染器从类型上拿不到可加载的东西；全函数，任意输入不抛，
// 不认识的结构退化成 paragraph。流式中间态（未闭合 `**`、只有表头行）自然退化为字面文字；
// 流式中调用 `streaming: true` 会临时补全未闭合的 `**`，消息结束后按原文重解析（ADR-0365 §7）。
import type { RichBlock, RichInline, RichListItem, RichTableAlign } from "./richText";

const HEADING = /^#{1,3} +(\S.*)$/;
const UNORDERED = /^[-*] +(\S.*)$/;
const ORDERED = /^(\d{1,9})\. +(\S.*)$/;
const FENCE = /^```/;
/** 水平线（`* * *` / `- - -` / `___`）不是列表，保持字面。 */
const RULE = /^([-*_])(?: *\1){2,}$/;
const DELIMITER_CELL = /^:?-+:?$/;

/** 行内：`**…**`（非空、不嵌套）成粗体，未闭合 / 空 `****` 保持字面。 */
function parseInline(source: string): RichInline[] {
  const inlines: RichInline[] = [];
  let literal = "";
  let cursor = 0;
  while (cursor < source.length) {
    if (source.startsWith("**", cursor)) {
      const close = source.indexOf("**", cursor + 2);
      if (close > cursor + 2) {
        if (literal !== "") inlines.push({ kind: "text", text: literal });
        literal = "";
        inlines.push({ kind: "bold", text: source.slice(cursor + 2, close) });
        cursor = close + 2;
        continue;
      }
    }
    literal += source[cursor];
    cursor += 1;
  }
  if (literal !== "") inlines.push({ kind: "text", text: literal });
  return inlines;
}

/** 管道表一行切成单元格：首尾竖线可省，`\|` 是字面竖线。 */
function splitRow(line: string): string[] {
  const cells: string[] = [];
  let current = "";
  let endedWithSeparator = false;
  let index = line.startsWith("|") ? 1 : 0;
  for (; index < line.length; index++) {
    const char = line[index]!;
    endedWithSeparator = false;
    if (char === "\\" && line[index + 1] === "|") {
      current += "|";
      index += 1;
    } else if (char === "|") {
      cells.push(current.trim());
      current = "";
      endedWithSeparator = true;
    } else {
      current += char;
    }
  }
  if (!endedWithSeparator) cells.push(current.trim());
  return cells;
}

function alignOf(cell: string): RichTableAlign {
  const left = cell.startsWith(":");
  const right = cell.endsWith(":");
  if (left && right) return "center";
  if (left) return "left";
  if (right) return "right";
  return "none";
}

/** 分隔行（`|---|:--:|`）→ 各列对齐；不是分隔行 → null。 */
function delimiterAlign(line: string): RichTableAlign[] | null {
  if (!line.includes("|")) return null;
  const cells = splitRow(line);
  if (!cells.every((cell) => DELIMITER_CELL.test(cell))) return null;
  return cells.map(alignOf);
}

function fitCells(cells: readonly string[], width: number): RichInline[][] {
  return Array.from({ length: width }, (_, column) => parseInline(cells[column] ?? ""));
}

/** 未闭合 `**` 的流式补全：出现奇数次就在末尾补一个，避免整段在字面文字和粗体之间来回跳。 */
export function completeStreamingMarkdown(source: string): string {
  let count = 0;
  let cursor = source.indexOf("**");
  while (cursor >= 0) {
    count += 1;
    cursor = source.indexOf("**", cursor + 2);
  }
  return count % 2 === 1 ? `${source}**` : source;
}

/** 受限 markdown → RichText。全函数：任意字符串都返回合法 AST，永不抛。 */
export function parseChatMarkdown(
  source: string,
  options: { streaming?: boolean } = {},
): RichBlock[] {
  const input = options.streaming === true ? completeStreamingMarkdown(source) : source;
  const lines = input
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "");
  const blocks: RichBlock[] = [];
  let index = 0;
  let inFence = false;
  while (index < lines.length) {
    const line = lines[index]!;

    // 代码围栏不支持：围栏线与围栏内的行都保持字面（不解析内部 markdown）
    if (FENCE.test(line) || inFence) {
      if (FENCE.test(line)) inFence = !inFence;
      blocks.push({ kind: "paragraph", inlines: [{ kind: "text", text: line }] });
      index += 1;
      continue;
    }

    // 表格：表头（含竖线）+ 紧随的分隔行，列数必须一致，否则整体当字面段落
    const next = lines[index + 1];
    if (line.includes("|") && next !== undefined) {
      const align = delimiterAlign(next);
      const header = splitRow(line);
      if (align !== null && align.length === header.length) {
        const rows: RichInline[][][] = [];
        index += 2;
        while (index < lines.length && lines[index]!.includes("|")) {
          rows.push(fitCells(splitRow(lines[index]!), header.length));
          index += 1;
        }
        blocks.push({ kind: "table", align, header: fitCells(header, header.length), rows });
        continue;
      }
    }

    const heading = HEADING.exec(line);
    if (heading !== null) {
      blocks.push({ kind: "heading", inlines: parseInline(heading[1]!) });
      index += 1;
      continue;
    }

    const unordered = RULE.test(line) ? null : UNORDERED.exec(line);
    const ordered = unordered === null ? ORDERED.exec(line) : null;
    if (unordered !== null || ordered !== null) {
      const isOrdered = ordered !== null;
      const items: RichListItem[] = [];
      while (index < lines.length) {
        const match = isOrdered ? ORDERED.exec(lines[index]!) : UNORDERED.exec(lines[index]!);
        if (match === null) break;
        items.push(
          isOrdered
            ? { marker: match[1]!, inlines: parseInline(match[2]!) }
            : { marker: null, inlines: parseInline(match[1]!) },
        );
        index += 1;
      }
      blocks.push({ kind: "list", ordered: isOrdered, items });
      continue;
    }

    blocks.push({ kind: "paragraph", inlines: parseInline(line) });
    index += 1;
  }
  return blocks;
}
