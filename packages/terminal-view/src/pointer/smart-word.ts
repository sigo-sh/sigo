// 双击时的「智能选词」（SIGO-192）：Ghostty 的 Surface 在双击落在链接上时，用链接识别的整段代替按词选区
// （src/Surface.zig 双击分支 + linkAtPin）。默认链接规则是 src/config/url.zig 的正则：带协议的 URL、
// 绝对 / 点开头的相对路径、带点的裸相对路径（src/config/url.zig）。这里按同一正则逐分支移植。
// 与 Ghostty 的差别：只看这一行（不跨软换行）；`\w` 只认 ASCII（oniguruma 的 `\w` 认 Unicode 字母）。
import type { TerminalModel } from "../model.ts";
import { cellText, lineAt } from "./cells.ts";
import type { CellPoint } from "./cells.ts";

const schemes = String.raw`https?:\/\/|mailto:|ftp:\/\/|file:|ssh:|git:\/\/|ssh:\/\/|tel:|magnet:|ipfs:\/\/|ipns:\/\/|gemini:\/\/|gopher:\/\/|news:`;
const ipv6 = String.raw`(?:\[[:0-9a-fA-F]+(?:[:0-9a-fA-F]*)+\](?::[0-9]+)?)`;
const schemeChars = String.raw`[\w\-.~:\/?#@!$&*+,;=%]`;
const pathChars = String.raw`[\w\-.~:\/?#@!$&*+;=%]`;
const bracketSuffix = String.raw`(?:[\(\[]\w*[\)\]])?`;
const noTrailingPunctuation = String.raw`(?<![,.])`;
const noTrailingColon = String.raw`(?<!:)`;
const dotted = String.raw`(?=[\w\-.~:\/?#@!$&*+;=%]*\.)`;
const undotted = String.raw`(?![\w\-.~:\/?#@!$&*+;=%]*\.)`;
const dottedSpaces = String.raw`(?:(?<!:) (?!\w+:\/\/)(?!\.{0,2}\/)(?!~\/)[\w\-.~:\/?#@!$&*+;=%]*[\/.])*`;
const anySpaces = String.raw`(?:(?<!:) (?!\w+:\/\/)(?!\.{0,2}\/)(?!~\/)[\w\-.~:\/?#@!$&*+;=%]+)*`;
const rootedPrefix = String.raw`(?:\.\.\/|\.\/|(?<!\w)~\/|(?:[\w][\w\-.]*\/)*(?<!\w)\$[A-Za-z_]\w*\/|\.[\w][\w\-.]*\/|(?<![\w~\/])\/(?!\/))`;
const bareRelativePrefix = String.raw`(?<!\$\d*)(?<!\w)[\w][\w\-.]*\/`;

const SMART_PATTERN = new RegExp(
  [
    `(?:${schemes})(?:${ipv6}|${schemeChars}+${bracketSuffix})+${noTrailingPunctuation}`,
    `${rootedPrefix}(?:${dotted}${pathChars}+${dottedSpaces}${noTrailingColon}|${undotted}${pathChars}+${anySpaces}${noTrailingColon})`,
    `${dotted}${bareRelativePrefix}${pathChars}+${noTrailingColon}`,
  ].join("|"),
  "g",
);

/** 一行文字里含第 `col` 个字符的那段 URL / 路径（字符下标即列号）。 */
export function smartRangeInText(
  text: string,
  col: number,
): { startCol: number; endCol: number } | null {
  for (const match of text.matchAll(SMART_PATTERN)) {
    const startCol = match.index;
    const endCol = startCol + match[0].length - 1;
    if (col >= startCol && col <= endCol) return { startCol, endCol };
    if (startCol > col) break;
  }
  return null;
}

/** 某格所在的 URL / 路径的列段；不在其中时为 null。每格映射一个字符，宽字符与多码点字素当不可匹配字符。 */
export function smartRangeAt(
  terminal: TerminalModel,
  point: CellPoint,
): { startCol: number; endCol: number } | null {
  const cells = lineAt(terminal, point.row);
  if (!cells?.[point.col]) return null;
  const text = cells
    .map((cell, col) => {
      const glyph = cellText(terminal, point.row, col, cell);
      return glyph.length === 1 ? glyph : "\u0001";
    })
    .join("");
  return smartRangeInText(text, point.col);
}
