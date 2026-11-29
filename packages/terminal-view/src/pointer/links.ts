// 链接：文本里的普通 URL（OSC 8 见 linkAt 注释）。
import type { TerminalCell, TerminalModel } from "../model.ts";
import { lineAt } from "./cells.ts";
import type { CellPoint } from "./cells.ts";

/** 视口里某一行上的一段链接。 */
export interface Link {
  readonly uri: string;
  /** 绝对行。 */
  readonly row: number;
  readonly startCol: number;
  readonly endCol: number;
}

// 同整包 Terminal 的 UrlRegexProvider，保证「哪些文字算链接」与现状一致。
const URL_PATTERN =
  /(?:https?:\/\/|mailto:|ftp:\/\/|ssh:\/\/|git:\/\/|tel:|magnet:|gemini:\/\/|gopher:\/\/|news:)[\w\-.~:/?#@!$&*+,;=%]+/gi;
const TRAILING_PUNCTUATION = /[.,;!?)\]]+$/;
const OPENABLE = new Set([
  "http:",
  "https:",
  "mailto:",
  "ftp:",
  "ssh:",
  "git:",
  "tel:",
  "magnet:",
  "gemini:",
  "gopher:",
  "news:",
]);

/** 终端输出不可信：只打开上面这些协议，`javascript:`、`file:` 等一律不当链接。 */
export function isOpenableUri(uri: string): boolean {
  try {
    return OPENABLE.has(new URL(uri).protocol);
  } catch {
    // 不是合法 URL：不当链接。
    return false;
  }
}

function urlInLine(cells: readonly TerminalCell[], col: number) {
  // 每格映射成一个字符，下标即列号；URL 只含 ASCII，其他字符一律当空格。
  const text = cells
    .map((cell) =>
      cell.codepoint > 32 && cell.codepoint < 127 ? String.fromCodePoint(cell.codepoint) : " ",
    )
    .join("");
  for (const match of text.matchAll(URL_PATTERN)) {
    const uri = match[0].replace(TRAILING_PUNCTUATION, "");
    const startCol = match.index;
    const endCol = startCol + uri.length - 1;
    if (uri.length > 8 && col >= startCol && col <= endCol) return { uri, startCol, endCol };
  }
  return null;
}

/**
 * 某格上的可打开链接：文本里的 URL。OSC 8 超链接要等差分帧带上链接目标（SIGO-193 起评估）：
 * 终端状态改由终端 Host 的屏幕镜像提供后（SIGO-187），渲染端不再看到原始字节流，认不出 OSC 8。
 */
export function linkAt(terminal: TerminalModel, point: CellPoint): Link | null {
  const cells = lineAt(terminal, point.row);
  if (!cells?.[point.col]) return null;
  const url = urlInLine(cells, point.col);
  return url && isOpenableUri(url.uri) ? { ...url, row: point.row } : null;
}
