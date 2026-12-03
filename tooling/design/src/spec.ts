import { z } from "zod";

import {
  attr,
  childrenOf,
  isElement,
  isText,
  type BoardSource,
  type ChildNode,
  type Element,
} from "./board-source.ts";
import { readDataProps, type Board } from "./boards.ts";
import { hasLiteralColor } from "./literal-colors.ts";
import { stateValues, type BoardEntry } from "./manifest.ts";
import { renderStates, shotsDir } from "./shots.ts";

/**
 * `<Board>.spec.md`：给 agent 读的画板规格，从 `.dc.html` 源码全量生成。
 * 内容随源码哈希和 manifest 变；画面本身看同目录的状态截图。
 */
export const SPEC_NOTICE =
  "<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->";

/** spec.md 里记录源码哈希的那一行，design:check 按它判断是否过期。 */
export const HASH_LINE = /^- 源码哈希：`(sha256:[0-9a-f]+)`$/m;

const COPY_ATTRIBUTES = [
  "aria-label",
  "aria-description",
  "aria-valuetext",
  "title",
  "placeholder",
  "alt",
  "label",
];

/** 结构树里保留的元素；其余（div、span 等纯布局元素）透明，只展开子节点。 */
const STRUCTURAL = new Set([
  "section",
  "header",
  "footer",
  "nav",
  "main",
  "aside",
  "article",
  "form",
  "dialog",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "p",
  "ul",
  "ol",
  "li",
  "button",
  "a",
  "input",
  "textarea",
  "select",
  "option",
  "label",
  "kbd",
  "code",
  "pre",
  "mark",
  "img",
  "table",
  "svg",
]);

const SEMANTIC_ATTRIBUTES = [
  "role",
  "aria-label",
  "aria-current",
  "aria-pressed",
  "aria-checked",
  "aria-selected",
  "aria-expanded",
  "aria-modal",
  "type",
  "placeholder",
  "title",
];

const TEMPLATE_ONLY = /^\s*(?:\{\{[^}]*\}\}\s*)+$/;
const collapse = (text: string) => text.replace(/\s+/g, " ").trim();
const quote = (text: string) => `“${text.replaceAll("|", "\\|")}”`;

function describe(element: Element): string {
  const tag = element.tagName;
  if (tag === "sc-if") return `若 \`${attr(element, "value") ?? ""}\``;
  if (tag === "sc-for") {
    return `逐项 \`${attr(element, "list") ?? ""}\` 为 \`${attr(element, "as") ?? ""}\``;
  }
  if (tag === "dc-import") return `组件 **${attr(element, "name") ?? "?"}**`;
  const parts = [tag];
  for (const name of SEMANTIC_ATTRIBUTES) {
    const value = attr(element, name);
    if (value !== undefined && !(tag === "svg" && name !== "aria-label" && name !== "role")) {
      parts.push(`${name}=${quote(collapse(value))}`);
    }
  }
  const href = attr(element, "href");
  if (tag === "a" && href?.endsWith(".dc.html"))
    parts.push(`→ ${href.slice(0, -".dc.html".length)}`);
  return parts.join(" ");
}

function isStructural(element: Element): boolean {
  if (element.tagName.includes("-"))
    return ["sc-if", "sc-for", "dc-import"].includes(element.tagName);
  return (
    STRUCTURAL.has(element.tagName) ||
    attr(element, "role") !== undefined ||
    attr(element, "aria-label") !== undefined
  );
}

function renderTree(nodes: ChildNode[], depth: number, lines: string[]) {
  for (const node of nodes) {
    if (isText(node)) {
      const text = collapse(node.value);
      if (text !== "") lines.push(`${"  ".repeat(depth)}- ${quote(text)}`);
      continue;
    }
    if (!isElement(node) || node.tagName === "style" || node.tagName === "script") continue;
    if (!isStructural(node)) {
      renderTree(childrenOf(node), depth, lines);
      continue;
    }
    if (node.tagName === "svg") {
      lines.push(`${"  ".repeat(depth)}- ${describe(node)}`);
      continue;
    }
    const children: string[] = [];
    renderTree(childrenOf(node), depth + 1, children);
    // 只有一段文字的元素写在同一行，如「button “终端”」。
    const only = children.length === 1 ? /^\s*- (“.*”)$/.exec(children[0]!) : null;
    if (only) {
      lines.push(`${"  ".repeat(depth)}- ${describe(node)} ${only[1]}`);
    } else {
      lines.push(`${"  ".repeat(depth)}- ${describe(node)}`, ...children);
    }
  }
}

function templateCopy(nodes: ChildNode[], out: string[]) {
  for (const node of nodes) {
    if (isText(node)) {
      const text = collapse(node.value);
      if (text !== "" && !TEMPLATE_ONLY.test(text)) out.push(text);
      continue;
    }
    if (!isElement(node) || node.tagName === "style" || node.tagName === "script") continue;
    for (const name of COPY_ATTRIBUTES) {
      const value = attr(node, name);
      if (value !== undefined && collapse(value) !== "" && !TEMPLATE_ONLY.test(value)) {
        out.push(collapse(value));
      }
    }
    templateCopy(childrenOf(node), out);
  }
}

const CJK = /[㐀-鿿]/;
// 样式片段：引用 token、以「属性:」开头或结尾、含「; 属性:」、以分号结尾、以数值开头。
const STYLE_FRAGMENT = /var\(--|;\s*[a-z-]+\s*:|[a-z-]+\s*:\s*$/;
const CSS_LIKE = new RegExp(
  `${STYLE_FRAGMENT.source}|^\\s*[;,)]?\\s*[a-z-]+\\s*:\\s|;\\s*$|^\\s*[\\d.]+(?:px|%|em|rem|ch|ms|s|deg)?\\b|\\d(?:px|pt|ch|rem)\\b|sans-serif|monospace|system-ui`,
);
// 小写标识符（枚举值、键名）、驼峰标识符、文件名。
const IDENTIFIER_LIKE = /^[a-z0-9_$./#-]*$|^[a-z]+[A-Z][\w$]*$|^[\w./-]+\.(?:html|js|css|png|svg)$/;

/**
 * 脚本里的字符串是不是文案：含中日韩字符的算；其余排除样式片段、小写标识符（枚举值、键名）
 * 和文件名，剩下的（如「Inbox」「pnpm check」这类英文界面文字）算文案。
 */
export function isScriptCopy(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed === "") return false;
  if (CJK.test(trimmed)) return !STYLE_FRAGMENT.test(trimmed);
  return (
    !CSS_LIKE.test(trimmed) &&
    !IDENTIFIER_LIKE.test(trimmed) &&
    !hasLiteralColor(trimmed) &&
    /[A-Za-z]/.test(trimmed)
  );
}

const unique = (values: string[]) => [...new Set(values)];

const propSchema = z.looseObject({
  editor: z.unknown().optional(),
  options: z.array(z.unknown()).optional(),
  default: z.unknown().optional(),
});

function propsTable(html: string): string {
  let props: Record<string, unknown> = {};
  try {
    const parsed = z.record(z.string(), z.unknown()).safeParse(readDataProps(html));
    if (parsed.success) props = parsed.data;
  } catch {
    // data-props 不合法时 design:check 的 boards 检查会报告，这里只是不出表。
  }
  const rows = Object.entries(props)
    .filter(([name]) => !name.startsWith("$"))
    .map(([name, value]) => {
      const prop = propSchema.safeParse(value);
      const editor = prop.success ? prop.data.editor : undefined;
      const kind =
        editor === "enum"
          ? "枚举"
          : editor === "boolean"
            ? "开关"
            : typeof editor === "string"
              ? editor
              : "数据";
      const options =
        editor === "boolean"
          ? "true / false"
          : (prop.success && prop.data.options?.join(" / ")) || "—";
      const fallback =
        prop.success && prop.data.default !== undefined ? JSON.stringify(prop.data.default) : "—";
      return `| \`${name}\` | ${kind} | ${options} | ${fallback.replaceAll("|", "\\|")} |`;
    });
  if (rows.length === 0) return "画板没有属性。";
  return ["| 属性 | 类型 | 取值 | 默认 |", "| --- | --- | --- | --- |", ...rows].join("\n");
}

function previewSize(html: string): string | undefined {
  try {
    const preview = z
      .object({ $preview: z.object({ width: z.number(), height: z.number() }) })
      .safeParse(readDataProps(html));
    return preview.success
      ? `${preview.data.$preview.width} × ${preview.data.$preview.height}`
      : undefined;
  } catch {
    return undefined;
  }
}

const list = (items: string[], empty: string) =>
  items.length > 0 ? items.map((item) => `- ${item}`).join("\n") : empty;

export function renderBoardSpec(board: Board, source: BoardSource, entries: BoardEntry[]): string {
  const own = entries.filter((entry) => entry.board === board.name);
  const size = previewSize(source.html);
  const titleElement = source.elements.find((element) => element.tagName === "title");
  const pageTitle = titleElement
    ? collapse(
        titleElement.childNodes
          .filter(isText)
          .map((node) => node.value)
          .join(""),
      )
    : "";
  const header = [
    SPEC_NOTICE,
    "",
    `# ${board.title}（${board.name}）`,
    "",
    `- 源码：[${board.file}](../${board.file})`,
    `- 源码哈希：\`${source.hash}\``,
    ...(pageTitle ? [`- 页面标题：${pageTitle}`] : []),
    ...(board.group ? [`- 分组：${board.group}`] : []),
    ...(size ? [`- 预览尺寸：${size}`] : []),
    `- 主题：${board.themes.length > 0 ? board.themes.join(" / ") : "固定外观（画板没有 theme 属性）"}`,
  ].join("\n");

  const records = own.map((entry) => {
    const state = Object.entries(entry.state)
      .map(([axis, value]) => `${axis}=${stateValues(value).join(" / ")}`)
      .join("，");
    return `| ${state || "—"} | ${entry.platform} | ${entry.status} | ${entry.deviations.length} |`;
  });
  const shots = renderStates(board, entries).map((shot) => {
    const state = Object.entries(shot.state)
      .map(([axis, value]) => `${axis}=${value}`)
      .join("，");
    return `| ${state || "默认"} | ${shot.theme} | \`${board.name}/${shot.file}\` |`;
  });

  const imports = source.elements
    .filter((element) => element.tagName === "dc-import")
    .map((element) => {
      const props = element.attrs
        .filter((attribute) => !["name", "hint-size"].includes(attribute.name))
        .map((attribute) => `${attribute.name}=${attribute.value}`);
      return `**${attr(element, "name") ?? "?"}**${props.length > 0 ? `（${props.join("，")}）` : ""}`;
    });

  const tokens = unique(
    [...source.html.matchAll(/var\(\s*(--[\w-]+)/g)].map((match) => match[1]!),
  ).toSorted();
  const locals = unique(
    source.styles.flatMap((style) =>
      [...style.text.matchAll(/(--[\w-]+)\s*:/g)].map((match) => match[1]!),
    ),
  ).toSorted();

  const tree: string[] = [];
  renderTree(source.template, 0, tree);
  const template: string[] = [];
  templateCopy(source.template, template);
  const script = unique(
    source.scriptStrings.map((item) => collapse(item.text)).filter(isScriptCopy),
  );

  return (
    [
      header,
      "## 状态表",
      "画板属性（画布属性编辑器里的 `data-props`）：",
      propsTable(source.html),
      `manifest 记录（\`docs/design/manifest.json\`）：`,
      records.length > 0
        ? ["| 状态 | 平台 | 实现 | 偏差 |", "| --- | --- | --- | --- |", ...records].join("\n")
        : "manifest 里没有这张画板的记录。",
      `状态截图（运行 \`pnpm design:render ${board.name}\` 生成到 \`${shotsDir(board.name)}/\`，2×，不提交）：`,
      shots.length > 0
        ? ["| 状态 | 主题 | 文件 |", "| --- | --- | --- |", ...shots].join("\n")
        : `manifest 无记录；\`pnpm design:render ${board.name}\` 渲染默认状态。`,
      "## 共享组件",
      list(imports, "不引用共享组件。"),
      "## Token",
      tokens.length > 0 ? tokens.map((token) => `\`${token}\``).join("、") : "不引用 token。",
      ...(locals.length > 0
        ? [
            `画板内自己定义的变量（应迁进 design-tokens）：${locals.map((token) => `\`${token}\``).join("、")}`,
          ]
        : []),
      "## 结构",
      "只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。",
      tree.length > 0 ? tree.join("\n") : "模板为空。",
      "## 文案",
      "### 模板",
      list(unique(template).map(quote), "模板里没有文案。"),
      "### 脚本（默认数据与按状态切换的文案）",
      list(script.map(quote), "脚本里没有文案。"),
    ].join("\n\n") + "\n"
  );
}

/** 读出 spec.md 记录的源码哈希。 */
export function recordedHash(spec: string): string | undefined {
  return HASH_LINE.exec(spec)?.[1];
}
