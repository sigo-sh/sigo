import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";

import {
  attr,
  childrenOf,
  isElement,
  isText,
  parseBoard,
  type BoardSource,
  type ChildNode,
  type Element,
} from "./board-source.ts";
import { DESIGN_DIR, readDataProps } from "./boards.ts";

/**
 * 画板的本地渲染：在 node 里把 `.dc.html` 展开成静态 HTML，交给浏览器截图。
 *
 * 画布运行时（Claude Design）的模板语义很小：`{{ 路径 }}` 只做点号查找；`<sc-if value>` 分支；
 * `<sc-for list as>` 循环（`$index` 可用）；`<dc-import name>` 挂载同目录的另一张画板，其余属性
 * kebab 转 camel 后作为子画板的 props；`<helmet>` 的内容进 `<head>`。脚本是
 * `class Component extends DCLogic`，`renderVals()` 返回模板的输入。截图只需要首帧，事件、
 * state 更新和生命周期都不执行。
 */

type Scope = Record<string, unknown>[];
type Props = Record<string, unknown>;

export type RenderedBoard = {
  /** `<head>` 里要放的 HTML：画板和子画板 `<head>` 的样式表链接、`<helmet>` 的内容，去重。 */
  head: string[];
  /** `<x-dc>` 模板展开后的 HTML。 */
  body: string;
  /** 找不到的模板名，`画板:名字`。 */
  missing: string[];
  lang: string;
};

export class RenderError extends Error {
  override name = "RenderError";
}

const VOID = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "source",
  "track",
  "wbr",
]);
/** 值为 true 时写成无值属性、为 false 时省略的 HTML 布尔属性。 */
const BOOLEAN_ATTRS = new Set([
  "disabled",
  "hidden",
  "checked",
  "selected",
  "readonly",
  "required",
  "open",
  "multiple",
]);
const HOLE = /\{\{\s*([^}]*?)\s*\}\}/g;
const WHOLE_HOLE = /^\{\{\s*([^}]*?)\s*\}\}$/;

const escapeText = (text: string) =>
  text.replace(/[&<>]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[char]!);
const escapeAttr = (text: string) =>
  text.replace(/[&"]/g, (char) => ({ "&": "&amp;", '"': "&quot;" })[char]!);
const camel = (name: string) => name.replace(/-([a-z])/g, (_, char: string) => char.toUpperCase());

function literal(path: string): { ok: true; value: unknown } | { ok: false } {
  if (path === "true") return { ok: true, value: true };
  if (path === "false") return { ok: true, value: false };
  if (path === "null") return { ok: true, value: null };
  if (path === "undefined") return { ok: true, value: undefined };
  if (/^-?\d+(\.\d+)?$/.test(path)) return { ok: true, value: Number(path) };
  const quoted = /^(['"])(.*)\1$/.exec(path);
  if (quoted) return { ok: true, value: quoted[2] };
  return { ok: false };
}

/** `{{ a.b.c }}` 的点号查找：从最内层作用域找首段，找不到时为 undefined（画布同样静默）。 */
export function lookup(scope: Scope, path: string, missing?: Set<string>): unknown {
  const fixed = literal(path);
  if (fixed.ok) return fixed.value;
  const [head = "", ...rest] = path.split(".");
  let value: unknown = undefined;
  let found = false;
  for (let index = scope.length - 1; index >= 0; index--) {
    const frame = scope[index]!;
    if (head in frame) {
      value = frame[head];
      found = true;
      break;
    }
  }
  if (!found) missing?.add(head);
  for (const key of rest) {
    if (value === null || value === undefined) return undefined;
    value = (value as Record<string, unknown>)[key];
  }
  return value;
}

/** 像 React 一样把模板值变成文本：原始值照写，数组逐项拼接，null / undefined / 布尔 / 对象不出字。 */
function stringOf(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "bigint") return String(value);
  if (Array.isArray(value)) return value.map(stringOf).join("");
  return "";
}

const interpolate = (text: string, scope: Scope, missing?: Set<string>) =>
  text.replace(HOLE, (_, path: string) => stringOf(lookup(scope, path, missing)));

/** 画板目录里一张画板的解析结果与脚本组件类，同一次渲染里只读一次。 */
type LoadedBoard = { source: BoardSource; component: new (props: Props) => unknown; lang: string };

export type BoardLoader = (name: string) => LoadedBoard;

/** 跑画板脚本，拿到 `Component` 类。脚本在独立的 vm 上下文里求值，只给它 `DCLogic`。 */
export function loadComponent(script: string, label: string): new (props: Props) => unknown {
  class DCLogic {
    props: Props;
    state: Record<string, unknown> = {};
    constructor(props: Props) {
      this.props = props;
    }
    setState() {}
    forceUpdate() {}
  }
  try {
    const component: unknown = runInNewContext(
      `${script}\n;Component`,
      { DCLogic },
      {
        filename: label,
        timeout: 1000,
      },
    );
    if (typeof component !== "function") throw new RenderError(`${label} 的脚本没有定义 Component`);
    return component as new (props: Props) => unknown;
  } catch (error) {
    if (error instanceof RenderError) throw error;
    throw new RenderError(`${label} 的脚本不能执行：${(error as Error).message}`);
  }
}

export function boardLoader(root: string): BoardLoader {
  const cache = new Map<string, LoadedBoard>();
  return (name) => {
    const cached = cache.get(name);
    if (cached) return cached;
    const file = join(root, DESIGN_DIR, `${name}.dc.html`);
    if (!existsSync(file))
      throw new RenderError(`<dc-import name="${name}"> 找不到 ${name}.dc.html`);
    const source = parseBoard(readFileSync(file, "utf8"));
    const script = source.elements.find(
      (element) => element.tagName === "script" && attr(element, "type") === "text/x-dc",
    );
    const text = script
      ? script.childNodes
          .filter(isText)
          .map((node) => node.value)
          .join("")
      : "";
    const component = text
      ? loadComponent(text, `${name}.dc.html`)
      : (class {
          renderVals() {
            return {};
          }
        } as unknown as new (props: Props) => unknown);
    const html = source.elements.find((element) => element.tagName === "html");
    const loaded = { source, component, lang: (html && attr(html, "lang")) ?? "zh-CN" };
    cache.set(name, loaded);
    return loaded;
  };
}

/** 跑 `renderVals()`，返回模板作用域的根。 */
export function renderVals(board: LoadedBoard, props: Props, label: string): Props {
  try {
    const instance = new board.component(props) as {
      renderVals?: () => unknown;
      render?: () => unknown;
    };
    // 画布只调 renderVals()；写成 render() 的画板在画布里是空白（2026-12-03 校准发现）
    if (!instance.renderVals && instance.render) {
      throw new RenderError(`${label} 把模板输入写在 render() 里，画布只认 renderVals()：改名`);
    }
    const vals = instance.renderVals?.() ?? {};
    if (typeof vals !== "object" || vals === null)
      throw new RenderError(`${label} 的 renderVals() 没有返回对象`);
    return vals as Props;
  } catch (error) {
    if (error instanceof RenderError) throw error;
    throw new RenderError(`${label} 的 renderVals() 出错：${(error as Error).message}`);
  }
}

/**
 * 画布里打开一张画板时传入的 props：属性编辑器的默认值，再覆盖指定状态。enum / boolean 轴的
 * 取值按字符串传入（如 `focused=false`），boolean 轴转回布尔。
 */
export function boardProps(html: string, state: Record<string, string>): Props {
  const definitions = readDataProps(html) as Record<
    string,
    { editor?: unknown; default?: unknown }
  >;
  const props: Props = {};
  for (const [name, definition] of Object.entries(definitions)) {
    if (name.startsWith("$") || typeof definition !== "object" || definition === null) continue;
    if ("default" in definition) props[name] = definition.default;
  }
  for (const [name, value] of Object.entries(state)) {
    const boolean = definitions[name]?.editor === "boolean";
    props[name] = boolean ? value === "true" : value;
  }
  return props;
}

type Context = {
  load: BoardLoader;
  head: Set<string>;
  depth: number;
  /** 模板洞里在任何作用域都找不到首段的名字，带画板名；多半是拼错或 renderVals 漏返回。 */
  missing: Set<string>;
  board: string;
};

function headOf(source: BoardSource): string[] {
  const out: string[] = [];
  const head = source.elements.find((element) => element.tagName === "head");
  for (const node of head ? childrenOf(head) : []) {
    if (isElement(node) && node.tagName === "link") out.push(serializeStatic(node));
  }
  const helmet = source.elements.find((element) => element.tagName === "helmet");
  for (const node of helmet ? childrenOf(helmet) : []) {
    if (isElement(node)) out.push(serializeStatic(node));
  }
  return out;
}

/** 不含模板洞的元素（`<head>`、`<helmet>` 里的 link / style）原样写回。 */
function serializeStatic(element: Element): string {
  const attrs = element.attrs.map((item) => ` ${item.name}="${escapeAttr(item.value)}"`).join("");
  if (VOID.has(element.tagName)) return `<${element.tagName}${attrs}>`;
  const inner = childrenOf(element)
    .map((node) =>
      isText(node)
        ? element.tagName === "style"
          ? node.value
          : escapeText(node.value)
        : isElement(node)
          ? serializeStatic(node)
          : "",
    )
    .join("");
  return `<${element.tagName}${attrs}>${inner}</${element.tagName}>`;
}

function renderAttrs(element: Element, scope: Scope, missing: Set<string>): string {
  let out = "";
  for (const { name, value } of element.attrs) {
    if (/^on[A-Z]/.test(name) || /^on[a-z]+$/.test(name) || name.startsWith("hint-")) continue;
    const whole = WHOLE_HOLE.exec(value);
    if (whole) {
      const raw = lookup(scope, whole[1]!, missing);
      if (raw === true) {
        out += BOOLEAN_ATTRS.has(name) ? ` ${name}` : ` ${name}="true"`;
        continue;
      }
      if (typeof raw !== "string" && typeof raw !== "number") continue;
      out += ` ${name}="${escapeAttr(String(raw))}"`;
      continue;
    }
    // 字面量的布尔属性（disabled="false" 这类）照 React 语义：非空字符串为真
    out += ` ${name}="${escapeAttr(interpolate(value, scope, missing))}"`;
  }
  return out;
}

function renderNodes(nodes: ChildNode[], scope: Scope, context: Context): string {
  return nodes.map((node) => renderNode(node, scope, context)).join("");
}

function renderNode(node: ChildNode, scope: Scope, context: Context): string {
  if (isText(node)) return escapeText(interpolate(node.value, scope, context.missing));
  if (!isElement(node)) return "";
  const tag = node.tagName;
  if (tag === "sc-if") {
    const value = WHOLE_HOLE.exec(attr(node, "value") ?? "");
    return value && lookup(scope, value[1]!, context.missing)
      ? renderNodes(childrenOf(node), scope, context)
      : "";
  }
  if (tag === "sc-for") {
    const list = WHOLE_HOLE.exec(attr(node, "list") ?? "");
    const items = list ? lookup(scope, list[1]!, context.missing) : undefined;
    if (!Array.isArray(items)) return "";
    const as = attr(node, "as") ?? "item";
    return items
      .map((item, index) =>
        renderNodes(childrenOf(node), [...scope, { [as]: item, $index: index }], context),
      )
      .join("");
  }
  if (tag === "dc-import") return renderImport(node, scope, context);
  const open = `<${tag}${renderAttrs(node, scope, context.missing)}>`;
  if (VOID.has(tag)) return open;
  const inner =
    tag === "style" || tag === "script"
      ? childrenOf(node)
          .filter(isText)
          .map((text) => text.value)
          .join("")
      : renderNodes(childrenOf(node), scope, context);
  return `${open}${inner}</${tag}>`;
}

function renderImport(element: Element, scope: Scope, context: Context): string {
  const name = attr(element, "name");
  if (!name) throw new RenderError("<dc-import> 缺少 name");
  if (context.depth > 8) throw new RenderError(`<dc-import name="${name}"> 嵌套过深`);
  const props: Props = {};
  for (const { name: key, value } of element.attrs) {
    if (key === "name" || key.startsWith("hint-")) continue;
    const whole = WHOLE_HOLE.exec(value);
    props[camel(key)] = whole
      ? lookup(scope, whole[1]!, context.missing)
      : interpolate(value, scope, context.missing);
  }
  const child = context.load(name);
  for (const line of headOf(child.source)) context.head.add(line);
  const vals = renderVals(child, props, `${name}.dc.html`);
  const nested = new Set<string>();
  const inner = renderNodes(child.source.template, [vals], {
    ...context,
    depth: context.depth + 1,
    missing: nested,
    board: name,
  });
  for (const hole of nested) context.missing.add(hole.includes(":") ? hole : `${name}:${hole}`);
  // 画布给子画板一个宿主元素；网格里它被拉伸，子画板根节点的 height: 100% 才能撑满格子
  return `<dc-import data-name="${escapeAttr(name)}">${inner}</dc-import>`;
}

/** 按指定状态展开一张画板。 */
export function renderBoard(
  load: BoardLoader,
  name: string,
  state: Record<string, string>,
): RenderedBoard {
  const board = load(name);
  const head = new Set(headOf(board.source));
  const vals = renderVals(board, boardProps(board.source.html, state), `${name}.dc.html`);
  const missing = new Set<string>();
  const body = renderNodes(board.source.template, [vals], {
    load,
    head,
    depth: 0,
    missing,
    board: name,
  });
  const holes = [...missing].map((hole) => (hole.includes(":") ? hole : `${name}:${hole}`));
  return { head: [...head], body, lang: board.lang, missing: [...new Set(holes)].toSorted() };
}
