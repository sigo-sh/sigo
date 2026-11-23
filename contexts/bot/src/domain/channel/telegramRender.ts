// Telegram 渲染（SIGLA-2469，ADR-0306 §9）：bot 正文的受限 markdown AST（ADR-0211，`parseChatMarkdown`）→ 纯文本 + `MessageEntity[]`。
// 纯函数、零运行时依赖。不拼 `parse_mode`（模型输出里的 `*_[`` 等不会被 Telegram 二次解析），entity 的 offset / length 按 UTF-16 code unit 计
//（https://core.telegram.org/bots/api#messageentity）。
// - 粗体 → `bold`；标题 → 整行 `bold`；列表 → `• ` / 原文数字；管道表 → 列对齐的 `pre` 块（Telegram 没有表格）；其余语法保持字面。
// - 链接：只有本条回答 tool 结果里出现过的 URL（`allowedLinksOf` 的规范形）给 `url` entity；其余 URL 与裸域名包成 `code`——
//   Telegram 服务端会把正文里的 URL / 域名自动识别成可点链接，而 `code` 里不允许再嵌别的 entity，这是让它「不可点」的唯一办法
//   （嵌套规则见 https://core.telegram.org/bots/api#formatting-options）。`bold` 不能包 `code`，粗体在 code 两侧断开。
// - 超过单条上限按段落切（`splitTelegramText`），切点不落在 entity 中间；单个 entity 本身超限才硬切。
import { extractWebUrls, normalizeWebUrl } from "@sigla/agent-tooling";
import {
  parseChatMarkdown,
  type RichBlock as ChatBlock,
  type RichInline as ChatInline,
} from "@sigla/chat-kernel";

/** Telegram `sendMessage` 的正文上限（1–4096 字符，https://core.telegram.org/bots/api#sendmessage）。 */
export const TELEGRAM_MESSAGE_MAX = 4096;

/**
 * Channel 渲染器会产出的 entity 种类（Bot API `MessageEntity` 的子集，https://core.telegram.org/bots/api#messageentity）。发送走 connectors 的
 * Bot API 客户端，它收同形的 entity（组合根装配处结构化对上）。
 */
export type TelegramEntity =
  | {
      readonly type: "bold" | "code" | "pre" | "url";
      readonly offset: number;
      readonly length: number;
    }
  | {
      readonly type: "text_link";
      readonly offset: number;
      readonly length: number;
      readonly url: string;
    };

/** 一条可发的 Telegram 文本：`text` 配 `entities`，发送时不带 `parse_mode`。 */
export interface TelegramText {
  readonly text: string;
  readonly entities: readonly TelegramEntity[];
}

/** 拼文本的同时记 entity（offset 即当前 UTF-16 长度）。 */
class TextBuilder {
  text = "";
  readonly entities: TelegramEntity[] = [];

  append(piece: string, type: "bold" | "code" | "pre" | "url" | null): void {
    if (piece === "") return;
    if (type !== null) this.entities.push({ type, offset: this.text.length, length: piece.length });
    this.text += piece;
  }

  link(label: string, url: string): void {
    if (label === "") return;
    this.entities.push({ type: "text_link", offset: this.text.length, length: label.length, url });
    this.text += label;
  }
}

/**
 * 裸域名（`evil.example`、`evil.example/login`）：Telegram 会自动识别成链接，没进白名单就要包 code。前后不能贴着字母数字 / `@`（邮箱）/
 * `/` `.` `:`（已在完整 URL 里）。
 */
const BARE_DOMAIN =
  /(?<![\w@/.:-])(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,24}(?![\w-])(?:\/[^\s<>"'`[\]{}]*)?/gi;
const TRAILING_PUNCTUATION = /[.,;:!?'")\]。，、；：！？…]+$/;

interface LinkRange {
  readonly start: number;
  readonly end: number;
  readonly allowed: boolean;
}

/** 一段文字里的链接区间（按位置排序、互不重叠）：完整 URL 先认，裸域名补没被覆盖的。 */
function linkRanges(text: string, allowed: ReadonlySet<string>): LinkRange[] {
  const ranges: LinkRange[] = extractWebUrls(text).map((match) => {
    const key = normalizeWebUrl(match.url);
    return {
      start: match.index,
      end: match.index + match.url.length,
      allowed: key !== null && allowed.has(key),
    };
  });
  for (const match of text.matchAll(BARE_DOMAIN)) {
    const raw = match[0].replace(TRAILING_PUNCTUATION, "");
    const start = match.index;
    const end = start + raw.length;
    if (raw === "" || ranges.some((range) => start < range.end && range.start < end)) continue;
    ranges.push({ start, end, allowed: false });
  }
  return ranges.sort((left, right) => left.start - right.start);
}

function appendInline(
  builder: TextBuilder,
  inline: ChatInline,
  bold: boolean,
  allowed: ReadonlySet<string>,
): void {
  const strong = bold || inline.kind === "bold";
  let cursor = 0;
  for (const range of linkRanges(inline.text, allowed)) {
    builder.append(inline.text.slice(cursor, range.start), strong ? "bold" : null);
    const url = inline.text.slice(range.start, range.end);
    if (range.allowed) {
      // bold 可以包 url：放行的链接在粗体里照样加粗
      const offset = builder.text.length;
      builder.append(url, "url");
      if (strong) builder.entities.push({ type: "bold", offset, length: url.length });
    } else {
      builder.append(url, "code");
    }
    cursor = range.end;
  }
  builder.append(inline.text.slice(cursor), strong ? "bold" : null);
}

function appendInlines(
  builder: TextBuilder,
  inlines: readonly ChatInline[],
  bold: boolean,
  allowed: ReadonlySet<string>,
): void {
  for (const inline of inlines) appendInline(builder, inline, bold, allowed);
}

function plainOf(inlines: readonly ChatInline[]): string {
  return inlines.map((inline) => inline.text).join("");
}

/** 管道表 → 等宽文本：列宽取最长单元格，按分隔行的对齐记号补空格（居中按左对齐处理）。 */
function tableText(block: Extract<ChatBlock, { kind: "table" }>): string {
  const rows = [block.header, ...block.rows].map((row) => row.map(plainOf));
  const widths = block.header.map((_, column) =>
    Math.max(...rows.map((row) => (row[column] ?? "").length)),
  );
  return rows
    .map((row) =>
      row
        .map((cell, column) => {
          const width = widths[column] ?? 0;
          return block.align[column] === "right" ? cell.padStart(width) : cell.padEnd(width);
        })
        .join(" | ")
        .trimEnd(),
    )
    .join("\n");
}

function appendBlock(builder: TextBuilder, block: ChatBlock, allowed: ReadonlySet<string>): void {
  switch (block.kind) {
    case "paragraph":
      appendInlines(builder, block.inlines, false, allowed);
      return;
    case "heading":
      appendInlines(builder, block.inlines, true, allowed);
      return;
    case "list":
      block.items.forEach((item, index) => {
        if (index > 0) builder.append("\n", null);
        builder.append(item.marker === null ? "• " : `${item.marker}. `, null);
        appendInlines(builder, item.inlines, false, allowed);
      });
      return;
    case "table":
      builder.append(tableText(block), "pre");
      return;
  }
}

const FENCE_LINE = /^\s*```/gm;

/** 按空行切成段落组；代码围栏里的空行不切（围栏线成对出现之前一直并入下一组）。 */
function paragraphGroups(source: string): string[] {
  const groups: string[] = [];
  let open: string | null = null;
  for (const chunk of source.split(/\r?\n[ \t]*\r?\n/)) {
    const merged: string = open === null ? chunk : `${open}\n\n${chunk}`;
    const fences = merged.match(FENCE_LINE)?.length ?? 0;
    if (fences % 2 === 1) {
      open = merged;
      continue;
    }
    open = null;
    groups.push(merged);
  }
  if (open !== null) groups.push(open);
  return groups;
}

/** 受限 markdown（bot 正文）→ Telegram 文本 + entities。全函数：任意输入都返回合法结果。 */
export function renderTelegramMarkdown(
  source: string,
  allowedLinks: ReadonlySet<string>,
): TelegramText {
  const builder = new TextBuilder();
  for (const group of paragraphGroups(source)) {
    const blocks = parseChatMarkdown(group);
    if (blocks.length === 0) continue;
    if (builder.text !== "") builder.append("\n\n", null);
    blocks.forEach((block, index) => {
      if (index > 0) builder.append("\n", null);
      appendBlock(builder, block, allowedLinks);
    });
  }
  return { text: builder.text, entities: builder.entities };
}

/** 在已有文本后追加一段（各自的 entity 平移），中间空一行。 */
export function concatTelegramText(head: TelegramText, tail: TelegramText): TelegramText {
  if (head.text === "") return tail;
  if (tail.text === "") return head;
  const shift = head.text.length + 2;
  return {
    text: `${head.text}\n\n${tail.text}`,
    entities: [
      ...head.entities,
      ...tail.entities.map((entity) => ({ ...entity, offset: entity.offset + shift })),
    ],
  };
}

/** 富组件摘要的拼装器：一行一条纯文本，末尾一个「在 App 中查看」文字链接（https universal link）。 */
export function telegramLinkedLines(
  lines: readonly string[],
  link: { readonly label: string; readonly url: string } | null,
): TelegramText {
  const builder = new TextBuilder();
  for (const line of lines) {
    if (builder.text !== "") builder.append("\n", null);
    builder.append(line, null);
  }
  if (link !== null) {
    if (builder.text !== "") builder.append("\n", null);
    builder.link(link.label, link.url);
  }
  return { text: builder.text, entities: builder.entities };
}

function slice(source: TelegramText, start: number, end: number): TelegramText {
  const entities: TelegramEntity[] = [];
  for (const entity of source.entities) {
    const from = Math.max(entity.offset, start);
    const to = Math.min(entity.offset + entity.length, end);
    if (to > from) entities.push({ ...entity, offset: from - start, length: to - from });
  }
  return { text: source.text.slice(start, end), entities };
}

function insideEntity(source: TelegramText, position: number): boolean {
  return source.entities.some(
    (entity) => entity.offset < position && position < entity.offset + entity.length,
  );
}

const SEPARATORS = ["\n\n", "\n", " "] as const;

/** 切点：`end` = 本段结束（不含），`next` = 下一段开始（跳过分隔符）。 */
function cutPoint(source: TelegramText, max: number): { end: number; next: number } {
  for (const separator of SEPARATORS) {
    let index = source.text.lastIndexOf(separator, max);
    while (index > 0 && insideEntity(source, index)) {
      index = source.text.lastIndexOf(separator, index - 1);
    }
    if (index > 0) return { end: index, next: index + separator.length };
  }
  // 找不到干净切点（单个超长 entity / 超长单词）：硬切，别把代理对切成两半
  const code = source.text.charCodeAt(max - 1);
  const end = code >= 0xd800 && code <= 0xdbff ? max - 1 : max;
  return { end, next: end };
}

/** 超过单条上限（默认 4096）就按段落 → 行 → 空白的优先级切成多条；每条去掉首尾空白，entity 换成段内坐标。 */
export function splitTelegramText(
  source: TelegramText,
  max: number = TELEGRAM_MESSAGE_MAX,
): TelegramText[] {
  const parts: TelegramText[] = [];
  let rest = source;
  while (rest.text.length > max) {
    const { end, next } = cutPoint(rest, max);
    parts.push(slice(rest, 0, end));
    let start = next;
    while (start < rest.text.length && /\s/.test(rest.text[start]!)) start += 1;
    rest = slice(rest, start, rest.text.length);
  }
  if (rest.text !== "") parts.push(rest);
  return parts;
}
