import { attrLine, type BoardSource, type Snippet } from "./board-source.ts";
import type { Board } from "./boards.ts";

/**
 * Desktop / Web 画板里的字面圆角（决策 0056）。圆角一律写 `var(--radius-*)`，
 * 档位和用法见 packages/design-tokens 的 `WEB_RADIUS_USAGE`。
 *
 * 只看 Desk 样式表的画板（根元素用 `sd-dark` / `sd-light`）：iOS、Android 画板走各自的圆角档，
 * 「品牌」「基础规范」画的是资产和档位样张本身。
 */
export type LiteralRadius = { value: string; line: number };

const DECLARATION =
  /border(?:-(?:top|bottom|start|end)-(?:left|right|start|end))?-radius\s*:\s*([^;"'`{}]*)/gi;

const DESK_THEME = /\bsd-(?:dark|light)\b/;

const EXEMPT_GROUPS = new Set(["品牌", "基础规范"]);

/**
 * 共享组件画板里 iOS 分支的圆角：iOS 档还没进画板样式表，暂按 iOS 系统值写。
 * iOS 圆角 token 化（sigo-ios.css 产出 `--radius-*`）后清空并删掉这张表。
 */
export const IOS_BRANCH_LITERALS: Readonly<Record<string, readonly string[]>> = {
  RequestCard: ["22px", "12px"],
};

function isLiteral(value: string): boolean {
  const stripped = value.replace(/var\([^)]*\)/g, "").trim();
  if (stripped === "" || stripped === "0" || stripped === "inherit") return false;
  return /\d/.test(stripped);
}

function scan(snippet: Snippet): LiteralRadius[] {
  const found: LiteralRadius[] = [];
  for (const match of snippet.text.matchAll(DECLARATION)) {
    const value = (match[1] ?? "").trim();
    if (!isLiteral(value)) continue;
    const before = snippet.text.slice(0, match.index);
    found.push({ value, line: snippet.line + (before.match(/\n/g)?.length ?? 0) });
  }
  return found;
}

export function checksRadii(board: Board, source: BoardSource): boolean {
  if (board.group !== undefined && EXEMPT_GROUPS.has(board.group)) return false;
  return DESK_THEME.test(source.html);
}

/** 画板里不在 iOS 分支豁免表里的字面圆角，按行号排序。 */
export function findLiteralRadii(board: Board, source: BoardSource): LiteralRadius[] {
  const snippets: Snippet[] = [...source.styles, ...source.scriptStrings];
  for (const element of source.elements) {
    for (const { name, value } of element.attrs) {
      if (name === "style") snippets.push({ text: value, line: attrLine(element, name) });
    }
  }
  const exempt = new Set(IOS_BRANCH_LITERALS[board.name] ?? []);
  return snippets
    .flatMap(scan)
    .filter(({ value }) => !exempt.has(value))
    .toSorted((a, b) => a.line - b.line);
}
