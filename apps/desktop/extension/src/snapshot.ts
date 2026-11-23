/**
 * 页面快照（规格 `docs/bot/desktop-node.md` §5.1，SIGLA-2250）：在页面里跑（`chrome.scripting.executeScript` 序列化注入），
 * 所以**必须自包含**——不引用模块里的任何东西，辅助函数都写在函数体内。
 *
 * - 剥掉不可见内容：`script` / `style` / `noscript` / `template`（及 svg / canvas / iframe 这类无文本的）、
 *   `hidden` / `aria-hidden="true"`、`display:none` / `visibility:hidden` / `content-visibility:hidden`、`checkVisibility()` 为假、零尺寸；
 * - 可交互元素（链接 / 按钮 / 输入框 / 选择框 / 可编辑区 / 常见 role）编号 `⟦ref⟧`，附角色与可读名，供 `desktop__browser_act` 引用：
 *   `⟦3⟧ button "Follow"`；链接带 `→ href`，输入框带当前值（密码框不读值），选择框带选项值；
 * - 编号写进 DOM 的 `data-sigla-ref` 属性，下一次快照先清掉旧的再重编——旧 ref 因此失效；
 * - 链接写成 `[文字](href)`（绝对 URL）；块级元素换行；空白折叠；
 * - 不自动滚动；上限在 DO 侧截断（16,000 字符），这里先按 `maxChars` 粗裁，免得大页面把消息撑爆。
 *
 * `geometry` 只给单测关掉（jsdom 没有布局，所有元素都是 0×0）。
 */

/** 一个可交互元素在快照里的编号与描述（`[ref, role, name]`；不进 DOM，回给扩展记表）。 */
export type SnapshotRef = readonly [ref: string, role: string, name: string];

export function snapshotPage(options: { maxChars: number; geometry: boolean }): {
  url: string;
  title: string;
  text: string;
  refs: SnapshotRef[];
} {
  const SKIP = new Set([
    "SCRIPT",
    "STYLE",
    "NOSCRIPT",
    "TEMPLATE",
    "SVG",
    "CANVAS",
    "IFRAME",
    "OBJECT",
    "EMBED",
    "HEAD",
  ]);
  const BLOCK = new Set([
    "ADDRESS",
    "ARTICLE",
    "ASIDE",
    "BLOCKQUOTE",
    "DD",
    "DIV",
    "DL",
    "DT",
    "FIELDSET",
    "FIGCAPTION",
    "FIGURE",
    "FOOTER",
    "FORM",
    "H1",
    "H2",
    "H3",
    "H4",
    "H5",
    "H6",
    "HEADER",
    "HR",
    "LI",
    "MAIN",
    "NAV",
    "OL",
    "P",
    "PRE",
    "SECTION",
    "TABLE",
    "TR",
    "UL",
    "DETAILS",
    "SUMMARY",
  ]);
  const INTERACTIVE_ROLES = new Set([
    "button",
    "link",
    "checkbox",
    "radio",
    "switch",
    "tab",
    "menuitem",
    "option",
    "textbox",
    "searchbox",
    "combobox",
    "slider",
    "spinbutton",
  ]);
  const INPUT_ROLES: Readonly<Record<string, string>> = {
    checkbox: "checkbox",
    radio: "radio",
    button: "button",
    submit: "button",
    reset: "button",
    file: "file",
    range: "slider",
    search: "searchbox",
    text: "textbox",
    email: "textbox",
    number: "textbox",
    password: "textbox",
    tel: "textbox",
    url: "textbox",
    date: "textbox",
  };
  const MAX_REFS = 300;
  const MAX_NAME = 80;
  const MAX_OPTIONS = 20;
  const MAX_VALUE = 100;

  function collapse(text: string): string {
    return text.replace(/\s+/g, " ").trim();
  }

  function clip(text: string, max: number): string {
    return text.length <= max ? text : `${text.slice(0, max)}…`;
  }

  function hidden(element: Element): boolean {
    if (element.getAttribute("aria-hidden") === "true") return true;
    if (element instanceof HTMLElement && element.hidden) return true;
    const style = getComputedStyle(element);
    if (
      style.display === "none" ||
      style.visibility === "hidden" ||
      style.visibility === "collapse"
    )
      return true;
    // `content-visibility: hidden`：元素自己的盒子还在，内容不渲染——整棵子树不读。
    if (style.getPropertyValue("content-visibility") === "hidden") return true;
    const withVisibility = element as Element & {
      checkVisibility?: (options: Record<string, boolean>) => boolean;
    };
    if (
      typeof withVisibility.checkVisibility === "function" &&
      !withVisibility.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
    )
      return true;
    if (options.geometry && style.display !== "contents") {
      const rect = element.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return true;
    }
    return false;
  }

  /** 元素的可交互角色；null = 不可交互。 */
  function roleOf(element: Element, tag: string): string | null {
    const explicit = (element.getAttribute("role") ?? "").trim().toLowerCase();
    if (explicit !== "" && INTERACTIVE_ROLES.has(explicit)) return explicit;
    if (tag === "A" && element.getAttribute("href") !== null) return "link";
    if (tag === "BUTTON" || tag === "SUMMARY") return "button";
    if (tag === "SELECT") return "combobox";
    if (tag === "TEXTAREA") return "textbox";
    if (tag === "INPUT") {
      const type = ((element as HTMLInputElement).type || "text").toLowerCase();
      if (type === "hidden") return null;
      return INPUT_ROLES[type] ?? "textbox";
    }
    if ((element as HTMLElement).isContentEditable === true) return "textbox";
    return null;
  }

  function nameOf(element: Element, tag: string): string {
    const aria = element.getAttribute("aria-label");
    if (aria !== null && collapse(aria) !== "") return clip(collapse(aria), MAX_NAME);
    const labelledBy = element.getAttribute("aria-labelledby");
    if (labelledBy !== null) {
      const joined = collapse(
        labelledBy
          .split(/\s+/)
          .map((id) => {
            const labelled = document.getElementById(id);
            if (labelled === null) return "";
            const inner = labelled.innerText;
            return typeof inner === "string" ? inner : (labelled.textContent ?? "");
          })
          .join(" "),
      );
      if (joined !== "") return clip(joined, MAX_NAME);
    }
    const attributes = ["placeholder", "title", "alt", "name", "value"];
    // 表单控件：属性（placeholder / name / title）比子树文本更像名字（select 的文本是选项）。
    if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") {
      const fromAttribute = firstAttribute(element, attributes);
      if (fromAttribute !== null) return fromAttribute;
    }
    const element_ = element as HTMLElement;
    const inner =
      typeof element_.innerText === "string" && element_.innerText !== ""
        ? element_.innerText
        : (element.textContent ?? "");
    const text = collapse(inner);
    if (text !== "") return clip(text, MAX_NAME);
    return firstAttribute(element, attributes) ?? "";
  }

  function firstAttribute(element: Element, attributes: readonly string[]): string | null {
    for (const attribute of attributes) {
      const value = element.getAttribute(attribute);
      if (value !== null && collapse(value) !== "") return clip(collapse(value), MAX_NAME);
    }
    return null;
  }

  /** 输入框的当前值（密码框不读，§5.1 隐私）。 */
  function valueOf(element: Element, tag: string): string | null {
    if (tag === "TEXTAREA")
      return clip(collapse((element as HTMLTextAreaElement).value), MAX_VALUE);
    if (tag !== "INPUT") return null;
    const input = element as HTMLInputElement;
    if (input.type === "password" || input.type === "hidden" || input.type === "file") return null;
    if (input.value === "") return null;
    return clip(collapse(input.value), MAX_VALUE);
  }

  /** 选择框的选项（值 + 是否选中）。 */
  function optionsOf(element: Element): string | null {
    const select = element as HTMLSelectElement;
    if (select.options === undefined) return null;
    const options = Array.from(select.options)
      .slice(0, MAX_OPTIONS)
      .map((option) => `${option.value}${option.selected ? "*" : ""}`);
    return options.length === 0 ? null : options.join("|");
  }

  const refs: SnapshotRef[] = [];
  let nextRef = 1;

  function tokenOf(element: Element, role: string, tag: string): string {
    const ref = String(nextRef);
    nextRef += 1;
    element.setAttribute("data-sigla-ref", ref);
    const name = nameOf(element, tag);
    refs.push([ref, role, name]);
    const parts = [`⟦${ref}⟧ ${role}`, name === "" ? "" : `"${name}"`].filter(
      (part) => part !== "",
    );
    if (tag === "A") {
      const href = (element as HTMLAnchorElement).href;
      if (href !== "" && !href.startsWith("javascript:")) parts.push(`→ ${href}`);
    }
    const value = valueOf(element, tag);
    if (value !== null) parts.push(`= "${value}"`);
    const options = tag === "SELECT" ? optionsOf(element) : null;
    if (options !== null) parts.push(`options: ${options}`);
    return parts.join(" ");
  }

  function render(node: Node, out: string[]): void {
    if (node.nodeType === Node.TEXT_NODE) {
      out.push(collapse(node.textContent ?? ""));
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const element = node as Element;
    const tag = element.tagName.toUpperCase();
    if (SKIP.has(tag) || hidden(element)) return;
    if (tag === "BR") {
      out.push("\n");
      return;
    }
    const role = refs.length < MAX_REFS ? roleOf(element, tag) : null;
    // 可交互元素：整棵子树收成一行编号（名字已含其中内容），不再单独展开。
    if (role !== null) {
      out.push(`\n${tokenOf(element, role, tag)}\n`);
      return;
    }
    const block = BLOCK.has(tag);
    if (block) out.push("\n");
    for (const child of Array.from(element.childNodes)) render(child, out);
    if (block) out.push("\n");
  }

  // 上一次快照的编号作废：先清掉属性，再按本次遍历重编。
  for (const stale of Array.from(document.querySelectorAll("[data-sigla-ref]")))
    stale.removeAttribute("data-sigla-ref");

  const parts: string[] = [];
  if (document.body !== null) render(document.body, parts);
  const text = parts
    .join("")
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .filter((line) => line !== "")
    .join("\n")
    .trim();
  return {
    url: location.href,
    title: document.title,
    text: text.length > options.maxChars ? text.slice(0, options.maxChars) : text,
    refs,
  };
}
