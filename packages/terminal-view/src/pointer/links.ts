// 链接：OSC 8 超链接与文本里的普通 URL。
//
// ghostty-web 0.4.0 的 wasm 不暴露 OSC 8 的目标（`getHyperlinkUri` 恒为 null），格子的 `hyperlink_id`
// 也只是「有链接」标记（实测所有链接都是 1），所以目标由我们在写入流里自己认：写到每个 OSC 8 序列末尾时
// 记下光标的绝对位置，两次标记之间写出的格子就属于那个链接。悬停与点击时，格子仍带链接标记才查这张表，
// 被清屏或覆盖的旧记录自然失效。
import type { GhosttyCell } from "ghostty-web";

import type { TerminalModel } from "../model.ts";
import { comparePoints, lineAt } from "./cells.ts";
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

interface Span {
  readonly uri: string;
  readonly start: CellPoint;
  readonly end: CellPoint;
  /** 记录时的列数，用于判断「写到行尾、光标停在最后一列」的情况。 */
  readonly cols: number;
}

const ESC = 0x1b;
const BEL = 0x07;
const OSC_INTRODUCER = 0x5d; // ]
const ST_FINAL = 0x5c; // \
const MAX_OSC_BYTES = 4096;
const MAX_SPANS = 1000;

type ParseState = "ground" | "escape" | "osc" | "osc-escape";

export class HyperlinkTracker {
  readonly #encoder = new TextEncoder();
  readonly #decoder = new TextDecoder();
  #state: ParseState = "ground";
  #body: number[] = [];
  #overflow = false;
  #open: { uri: string; start: CellPoint } | null = null;
  #spans: Span[] = [];

  /** 把输出写进终端；遇到 OSC 8 时在序列末尾切开，记下光标位置。 */
  write(terminal: TerminalModel, data: Uint8Array | string): void {
    const bytes = typeof data === "string" ? this.#encoder.encode(data) : data;
    let from = 0;
    for (let index = 0; index < bytes.length; index++) {
      const uri = this.#step(bytes[index] ?? 0);
      if (uri === undefined) continue;
      terminal.write(bytes.subarray(from, index + 1));
      from = index + 1;
      this.#mark(terminal, uri);
    }
    if (from === 0) terminal.write(data);
    else if (from < bytes.length) terminal.write(bytes.subarray(from));
  }

  reset(): void {
    this.#open = null;
    this.#spans = [];
  }

  /** 某格所属链接的目标；没有记录时返回 undefined。 */
  uriAt(terminal: TerminalModel, point: CellPoint): string | undefined {
    if (this.#open) {
      const end = cursorPoint(terminal);
      if (contains({ ...this.#open, end, cols: terminal.cols }, point)) return this.#open.uri;
    }
    for (let index = this.#spans.length - 1; index >= 0; index--) {
      const span = this.#spans[index];
      if (span && contains(span, point)) return span.uri;
    }
    return undefined;
  }

  /** 吃一个字节；完成一个 OSC 8 序列时返回其目标（空串表示链接结束）。 */
  #step(byte: number): string | undefined {
    switch (this.#state) {
      case "ground":
        if (byte === ESC) this.#state = "escape";
        return undefined;
      case "escape":
        if (byte === OSC_INTRODUCER) this.#beginOsc();
        else if (byte !== ESC) this.#state = "ground";
        return undefined;
      case "osc":
        if (byte === BEL) return this.#finishOsc();
        if (byte === ESC) this.#state = "osc-escape";
        else if (this.#body.length < MAX_OSC_BYTES) this.#body.push(byte);
        else this.#overflow = true;
        return undefined;
      case "osc-escape":
        if (byte === ST_FINAL) return this.#finishOsc();
        // ESC 后不是 \：OSC 被打断，这个 ESC 开始新的序列。
        if (byte === OSC_INTRODUCER) this.#beginOsc();
        else this.#state = byte === ESC ? "escape" : "ground";
        return undefined;
    }
  }

  #beginOsc() {
    this.#state = "osc";
    this.#body = [];
    this.#overflow = false;
  }

  #finishOsc(): string | undefined {
    this.#state = "ground";
    if (this.#overflow) return undefined;
    const body = this.#decoder.decode(Uint8Array.from(this.#body));
    // OSC 8 ; params ; uri
    if (!body.startsWith("8;")) return undefined;
    const separator = body.indexOf(";", 2);
    return separator < 0 ? undefined : body.slice(separator + 1);
  }

  #mark(terminal: TerminalModel, uri: string) {
    const point = cursorPoint(terminal);
    if (this.#open) {
      this.#spans.push({ ...this.#open, end: point, cols: terminal.cols });
      if (this.#spans.length > MAX_SPANS) this.#spans.splice(0, this.#spans.length - MAX_SPANS);
      this.#open = null;
    }
    if (uri) this.#open = { uri, start: point };
  }
}

function cursorPoint(terminal: TerminalModel): CellPoint {
  const cursor = terminal.getCursor();
  return { row: terminal.getScrollbackLength() + cursor.y, col: cursor.x };
}

function contains(span: Span, point: CellPoint): boolean {
  if (comparePoints(span.start, point) > 0) return false;
  const toEnd = comparePoints(point, span.end);
  // 链接写到行尾时光标停在最后一列（等待换行），那一格也属于链接。
  return toEnd < 0 || (toEnd === 0 && span.end.col === span.cols - 1);
}

function urlInLine(cells: readonly GhosttyCell[], col: number) {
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

/** 某格上的可打开链接：先看 OSC 8，再看文本里的 URL。 */
export function linkAt(
  terminal: TerminalModel,
  tracker: HyperlinkTracker,
  point: CellPoint,
): Link | null {
  const cells = lineAt(terminal, point.row);
  const cell = cells?.[point.col];
  if (!cells || !cell) return null;
  if (cell.hyperlink_id > 0) {
    const uri = tracker.uriAt(terminal, point);
    if (uri === undefined || !isOpenableUri(uri)) return null;
    const sameLink = (col: number) =>
      (cells[col]?.hyperlink_id ?? 0) > 0 &&
      tracker.uriAt(terminal, { row: point.row, col }) === uri;
    let startCol = point.col;
    while (startCol > 0 && sameLink(startCol - 1)) startCol--;
    let endCol = point.col;
    while (endCol < cells.length - 1 && sameLink(endCol + 1)) endCol++;
    return { uri, row: point.row, startCol, endCol };
  }
  const url = urlInLine(cells, point.col);
  return url && isOpenableUri(url.uri) ? { ...url, row: point.row } : null;
}
