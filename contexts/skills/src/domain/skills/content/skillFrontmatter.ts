// SKILL.md frontmatter 的安全 YAML 子集解析（ADR-0307 §2「frontmatter 安全 YAML（只认标量 / 列表 / 映射）且 ≤ 4 KB」）。纯函数、零依赖，
// 两壳即时预览与所有者 DO 落库前复验共用同一份。
//
// 只认：块映射（`key: value`）、块序列（`- item`）、单行或跨行的流式序列 / 映射（`[a, b]` / `{ a: b }`，JSON 写法即其子集）、
// 单 / 双引号与 plain 标量（含跨行 plain 折叠）、`|` / `>` 块标量（含 `-` / `+` 截尾）、`#` 注释。
// 一律拒收（整份 frontmatter 解析失败）：锚点 `&` / 别名 `*` / 标签 `!` / 合并键 `<<` / 复杂键 `?` / 指令 `%` / 重复键 / Tab 缩进 /
// 嵌套超过 {@link FRONTMATTER_MAX_DEPTH} 层。标量一律按字符串返回（不做 YAML 1.1 的布尔 / 数字推断），空值与 `~` / `null` 为 null。

export type YamlValue =
  string | null | readonly YamlValue[] | { readonly [key: string]: YamlValue };

/** 嵌套上限：SKILL.md 的 frontmatter 只有 metadata 一层映射加列表，8 层绰绰有余。 */
export const FRONTMATTER_MAX_DEPTH = 8;

class YamlSubsetError extends Error {}

interface Line {
  readonly indent: number;
  /** 去掉缩进与行尾注释后的内容（块标量行保留原文，见 `raw`）。 */
  readonly text: string;
  readonly raw: string;
}

const FORBIDDEN_LEAD = /^[&*!%@`]/;

/** 解析 frontmatter 文本（不含 `---` 分隔行）。顶层必须是映射；空文本 → 空映射。失败 → null。 */
export function parseFrontmatterYaml(source: string): { readonly [key: string]: YamlValue } | null {
  try {
    const lines = source.split("\n").map(toLine);
    const parser = new BlockParser(lines);
    const value = parser.parseDocument();
    if (value === null) return {};
    if (typeof value !== "object" || Array.isArray(value)) return null;
    return value as { readonly [key: string]: YamlValue };
  } catch (error) {
    if (error instanceof YamlSubsetError) return null;
    throw error;
  }
}

function toLine(raw: string): Line {
  const indentMatch = /^[ ]*/.exec(raw);
  const indent = indentMatch === null ? 0 : indentMatch[0].length;
  if (raw.slice(indent).startsWith("\t")) throw new YamlSubsetError("tab indentation");
  return { indent, text: stripComment(raw.slice(indent)).trimEnd(), raw };
}

/** 去掉不在引号里的 ` #…` 注释（行首 `#` 整行注释）。 */
function stripComment(text: string): string {
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quote === '"') {
      if (char === "\\") i += 1;
      else if (char === '"') quote = null;
    } else if (quote === "'") {
      if (char === "'") quote = null;
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === "#" && (i === 0 || text[i - 1] === " ")) {
      return text.slice(0, i);
    }
  }
  return text;
}

class BlockParser {
  private index = 0;
  private readonly lines: readonly Line[];

  constructor(lines: readonly Line[]) {
    this.lines = lines;
  }

  parseDocument(): YamlValue {
    this.skipBlank();
    if (this.index >= this.lines.length) return null;
    const value = this.parseBlock(this.current().indent, 1);
    this.skipBlank();
    if (this.index < this.lines.length) throw new YamlSubsetError("trailing content");
    return value;
  }

  private current(): Line {
    const line = this.lines[this.index];
    if (line === undefined) throw new YamlSubsetError("unexpected end");
    return line;
  }

  private skipBlank(): void {
    while (this.index < this.lines.length && this.lines[this.index]!.text === "") this.index += 1;
  }

  private parseBlock(indent: number, depth: number): YamlValue {
    if (depth > FRONTMATTER_MAX_DEPTH) throw new YamlSubsetError("too deep");
    const line = this.current();
    return line.text === "-" || line.text.startsWith("- ")
      ? this.parseSequence(indent, depth)
      : this.parseMapping(indent, depth);
  }

  private parseMapping(indent: number, depth: number): { readonly [key: string]: YamlValue } {
    const out: Record<string, YamlValue> = {};
    for (;;) {
      this.skipBlank();
      if (this.index >= this.lines.length) return out;
      const line = this.current();
      if (line.indent < indent) return out;
      if (line.indent > indent) throw new YamlSubsetError("bad indentation");
      const { key, rest } = splitKey(line.text);
      if (key === "<<") throw new YamlSubsetError("merge key");
      if (Object.hasOwn(out, key)) throw new YamlSubsetError("duplicate key");
      this.index += 1;
      out[key] = this.parseValue(rest, indent, depth);
    }
  }

  private parseSequence(indent: number, depth: number): YamlValue[] {
    const out: YamlValue[] = [];
    for (;;) {
      this.skipBlank();
      if (this.index >= this.lines.length) return out;
      const line = this.current();
      if (line.indent < indent) return out;
      if (line.indent > indent) throw new YamlSubsetError("bad indentation");
      if (!(line.text === "-" || line.text.startsWith("- "))) return out;
      const rest = line.text.slice(1).trimStart();
      this.index += 1;
      if (rest !== "" && looksLikeKey(rest) && !/^["'[{]/.test(rest)) {
        // `- key: value` 内联映射：把这一行改写成缩进到 `- ` 之后的映射首行再解析
        const innerIndent = line.indent + (line.text.length - rest.length);
        this.index -= 1;
        this.replaceCurrent({ indent: innerIndent, text: rest, raw: rest });
        out.push(this.parseMapping(innerIndent, depth + 1));
        continue;
      }
      out.push(this.parseValue(rest, indent, depth));
    }
  }

  private replaceCurrent(line: Line): void {
    (this.lines as Line[])[this.index] = line;
  }

  /** `key:` / `-` 之后的值：空 → 下一行更深缩进的块（没有则 null）；块标量；流式；标量（plain 可跨行）。 */
  private parseValue(rest: string, parentIndent: number, depth: number): YamlValue {
    if (rest === "") {
      this.skipBlank();
      if (this.index >= this.lines.length) return null;
      const next = this.current();
      if (next.indent > parentIndent) return this.parseBlock(next.indent, depth + 1);
      // 同缩进的 `- ` 序列也算这个键的值（YAML 允许映射值的序列不缩进）
      if (next.indent === parentIndent && (next.text === "-" || next.text.startsWith("- "))) {
        return this.parseSequence(parentIndent, depth + 1);
      }
      return null;
    }
    if (FORBIDDEN_LEAD.test(rest) || rest.startsWith("? ")) {
      throw new YamlSubsetError("unsupported node");
    }
    if (/^[|>][+-]?$/.test(rest)) return this.parseBlockScalar(rest, parentIndent);
    if (rest.startsWith("[") || rest.startsWith("{")) {
      let text = rest;
      while (!flowBalanced(text)) {
        if (this.index >= this.lines.length) throw new YamlSubsetError("unclosed flow");
        text += ` ${this.current().text.trim()}`;
        this.index += 1;
      }
      const flow = new FlowParser(text, depth);
      return flow.parseAll();
    }
    if (rest.startsWith('"') || rest.startsWith("'")) {
      const flow = new FlowParser(rest, depth);
      return flow.parseAll();
    }
    // plain 标量：后续更深缩进的非空行折叠进来（单空格连接）
    const parts = [rest];
    while (this.index < this.lines.length) {
      const next = this.lines[this.index]!;
      if (next.text === "" || next.indent <= parentIndent) break;
      parts.push(next.text.trim());
      this.index += 1;
    }
    return plainScalar(parts.join(" "));
  }

  private parseBlockScalar(header: string, parentIndent: number): string {
    const folded = header.startsWith(">");
    const chomp = header.length > 1 ? header[1] : "";
    const collected: string[] = [];
    let blockIndent: number | null = null;
    while (this.index < this.lines.length) {
      const line = this.lines[this.index]!;
      const blank = line.raw.trim() === "";
      if (!blank) {
        if (line.indent <= parentIndent) break;
        blockIndent ??= line.indent;
        if (line.indent < blockIndent) break;
      }
      collected.push(blank ? "" : line.raw.slice(blockIndent ?? 0));
      this.index += 1;
    }
    // 尾部空行按截尾指示处理：缺省保留一个换行，`-` 不留，`+` 全留
    let trailing = 0;
    while (collected.length > 0 && collected.at(-1) === "") {
      collected.pop();
      trailing += 1;
    }
    let body: string;
    if (folded) {
      body = "";
      collected.forEach((line, i) => {
        if (i === 0) body = line;
        else if (line === "" || collected[i - 1] === "") body += `\n${line}`;
        else body += ` ${line}`;
      });
    } else {
      body = collected.join("\n");
    }
    if (body === "") return "";
    if (chomp === "-") return body;
    if (chomp === "+") return `${body}\n${"\n".repeat(trailing)}`;
    return `${body}\n`;
  }
}

/** `key: rest` 拆分：键可为 plain 或引号；冒号后须空格或行尾。不是映射行 → 抛错。 */
function splitKey(text: string): { readonly key: string; readonly rest: string } {
  if (text.startsWith("? ") || FORBIDDEN_LEAD.test(text)) throw new YamlSubsetError("bad key");
  if (text.startsWith('"') || text.startsWith("'")) {
    const flow = new FlowParser(text, 1);
    const key = flow.parseQuoted();
    const after = flow.remaining();
    if (!after.startsWith(":") || (after.length > 1 && after[1] !== " ")) {
      throw new YamlSubsetError("bad key");
    }
    return { key, rest: after.slice(1).trim() };
  }
  const match = /^([^:\s][^:]*?):(?:\s+(.*))?$/.exec(text);
  if (match === null) throw new YamlSubsetError("not a mapping entry");
  return { key: match[1]!.trim(), rest: (match[2] ?? "").trim() };
}

function looksLikeKey(text: string): boolean {
  return /^[^:\s"'][^:]*:(?:\s|$)/.test(text) || /^["'][^"']*["']\s*:(?:\s|$)/.test(text);
}

function plainScalar(text: string): string | null {
  const value = text.trim();
  if (value === "" || value === "~" || value === "null" || value === "Null" || value === "NULL") {
    return null;
  }
  if (/^[&*!%@`|>]/.test(value) || value.startsWith("- ") || /:\s/.test(value)) {
    throw new YamlSubsetError("ambiguous plain scalar");
  }
  return value;
}

/** 方括号 / 花括号在引号外是否配平（跨行流式收集用）。 */
function flowBalanced(text: string): boolean {
  let depth = 0;
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quote === '"') {
      if (char === "\\") i += 1;
      else if (char === '"') quote = null;
    } else if (quote === "'") {
      if (char === "'") quote = null;
    } else if (char === '"' || char === "'") quote = char;
    else if (char === "[" || char === "{") depth += 1;
    else if (char === "]" || char === "}") depth -= 1;
  }
  return depth <= 0 && quote === null;
}

const DOUBLE_QUOTE_ESCAPES: Readonly<Record<string, string>> = {
  "\\": "\\",
  '"': '"',
  "/": "/",
  n: "\n",
  t: "\t",
  r: "\r",
  b: "\b",
  f: "\f",
  " ": " ",
  "0": "\u0000",
};

class FlowParser {
  private position = 0;
  private readonly text: string;
  private readonly depth: number;

  constructor(text: string, depth: number) {
    this.text = text;
    this.depth = depth;
  }

  remaining(): string {
    return this.text.slice(this.position);
  }

  parseAll(): YamlValue {
    const value = this.parseNode(this.depth);
    this.skipSpace();
    if (this.position !== this.text.length) throw new YamlSubsetError("trailing flow content");
    return value;
  }

  parseQuoted(): string {
    const quote = this.text[this.position];
    this.position += 1;
    let out = "";
    while (this.position < this.text.length) {
      const char = this.text[this.position]!;
      if (quote === "'") {
        if (char === "'") {
          if (this.text[this.position + 1] === "'") {
            out += "'";
            this.position += 2;
            continue;
          }
          this.position += 1;
          return out;
        }
        out += char;
        this.position += 1;
        continue;
      }
      if (char === '"') {
        this.position += 1;
        return out;
      }
      if (char === "\\") {
        const escape = this.text[this.position + 1] ?? "";
        if (escape === "u" || escape === "x") {
          const width = escape === "u" ? 4 : 2;
          const hex = this.text.slice(this.position + 2, this.position + 2 + width);
          if (!new RegExp(`^[0-9a-fA-F]{${String(width)}}$`).test(hex)) {
            throw new YamlSubsetError("bad escape");
          }
          out += String.fromCharCode(Number.parseInt(hex, 16));
          this.position += 2 + width;
          continue;
        }
        const mapped = DOUBLE_QUOTE_ESCAPES[escape];
        if (mapped === undefined) throw new YamlSubsetError("bad escape");
        out += mapped;
        this.position += 2;
        continue;
      }
      out += char;
      this.position += 1;
    }
    throw new YamlSubsetError("unclosed quote");
  }

  private skipSpace(): void {
    while (this.position < this.text.length && /\s/.test(this.text[this.position]!)) {
      this.position += 1;
    }
  }

  private parseNode(depth: number): YamlValue {
    if (depth > FRONTMATTER_MAX_DEPTH) throw new YamlSubsetError("too deep");
    this.skipSpace();
    const char = this.text[this.position];
    if (char === "[") return this.parseFlowSequence(depth);
    if (char === "{") return this.parseFlowMapping(depth);
    if (char === '"' || char === "'") return this.parseQuoted();
    return this.parseFlowPlain();
  }

  private parseFlowSequence(depth: number): YamlValue[] {
    this.position += 1;
    const out: YamlValue[] = [];
    for (;;) {
      this.skipSpace();
      if (this.text[this.position] === "]") {
        this.position += 1;
        return out;
      }
      out.push(this.parseNode(depth + 1));
      this.skipSpace();
      const sep = this.text[this.position];
      if (sep === ",") this.position += 1;
      else if (sep !== "]") throw new YamlSubsetError("bad flow sequence");
    }
  }

  private parseFlowMapping(depth: number): { readonly [key: string]: YamlValue } {
    this.position += 1;
    const out: Record<string, YamlValue> = {};
    for (;;) {
      this.skipSpace();
      if (this.text[this.position] === "}") {
        this.position += 1;
        return out;
      }
      const keyNode = this.parseNode(depth + 1);
      if (typeof keyNode !== "string") throw new YamlSubsetError("bad flow key");
      if (keyNode === "<<" || Object.hasOwn(out, keyNode)) throw new YamlSubsetError("bad key");
      this.skipSpace();
      if (this.text[this.position] !== ":") throw new YamlSubsetError("missing colon");
      this.position += 1;
      out[keyNode] = this.parseNode(depth + 1);
      this.skipSpace();
      const sep = this.text[this.position];
      if (sep === ",") this.position += 1;
      else if (sep !== "}") throw new YamlSubsetError("bad flow mapping");
    }
  }

  private parseFlowPlain(): string | null {
    const start = this.position;
    while (this.position < this.text.length) {
      const char = this.text[this.position]!;
      if (char === "," || char === "]" || char === "}") break;
      if (char === ":" && /[\s,\]}]/.test(this.text[this.position + 1] ?? " ")) break;
      this.position += 1;
    }
    const raw = this.text.slice(start, this.position).trim();
    if (/^[&*!%@`|>?]/.test(raw)) throw new YamlSubsetError("unsupported node");
    return raw === "" || raw === "~" || raw === "null" ? null : raw;
  }
}
