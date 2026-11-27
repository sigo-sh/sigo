import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { tokTypes, tokenizer } from "acorn";
import { parse, type DefaultTreeAdapterTypes } from "parse5";

import { DESIGN_DIR } from "./boards.ts";

export type Element = DefaultTreeAdapterTypes.Element;
export type ChildNode = DefaultTreeAdapterTypes.ChildNode;
export type TextNode = DefaultTreeAdapterTypes.TextNode;

/** 一段带起始行号的源码片段：`<style>` 正文、脚本里的字符串字面量或属性值。 */
export type Snippet = { text: string; line: number };

/** 解析后的画板源码。画板是画布运行时（Claude Design）的模板：`<x-dc>` 模板 + `text/x-dc` 脚本。 */
export type BoardSource = {
  html: string;
  /** `sha256:` + 源码字节 sha256 的前 16 位十六进制，导出物用它判断是否过期。 */
  hash: string;
  /** `<x-dc>` 里除 `<helmet>` 以外的模板根节点。 */
  template: ChildNode[];
  /** `<style>` 正文（含 `<helmet>` 里的）。 */
  styles: Snippet[];
  /** 内联脚本里的字符串与模板字符串片段，按出现顺序。 */
  scriptStrings: Snippet[];
  /** 全部元素，文档顺序。 */
  elements: Element[];
};

export function hashSource(content: string | Uint8Array): string {
  return `sha256:${createHash("sha256").update(content).digest("hex").slice(0, 16)}`;
}

export function isElement(node: ChildNode): node is Element {
  return "tagName" in node;
}

export function isText(node: ChildNode): node is TextNode {
  return node.nodeName === "#text";
}

export function attr(element: Element, name: string): string | undefined {
  return element.attrs.find((attribute) => attribute.name === name)?.value;
}

/** 属性值所在行；parse5 只给属性起始行，值里的换行由调用方自己加。 */
export function attrLine(element: Element, name: string): number {
  return (
    element.sourceCodeLocation?.attrs?.[name]?.startLine ??
    element.sourceCodeLocation?.startLine ??
    1
  );
}

export function childrenOf(node: ChildNode): ChildNode[] {
  if (!isElement(node)) return [];
  // `<template>` 的子节点挂在 content 上。
  return "content" in node && node.content ? node.content.childNodes : node.childNodes;
}

function walk(nodes: ChildNode[], visit: (element: Element) => void) {
  for (const node of nodes) {
    if (!isElement(node)) continue;
    visit(node);
    walk(childrenOf(node), visit);
  }
}

function textOf(element: Element): Snippet {
  const text = element.childNodes
    .filter(isText)
    .map((node) => node.value)
    .join("");
  const line = element.childNodes[0]?.sourceCodeLocation?.startLine ?? attrLine(element, "");
  return { text, line };
}

/** 脚本里的字符串字面量和模板字符串片段；脚本读不懂时返回空，由检查项照常报告其余问题。 */
function scriptStrings(script: Snippet): Snippet[] {
  const strings: Snippet[] = [];
  try {
    for (const token of tokenizer(script.text, { ecmaVersion: "latest", locations: true })) {
      if (token.type !== tokTypes.string && token.type !== tokTypes.template) continue;
      // acorn 的类型声明没写 Token.value，字符串与模板片段的值是解码后的文本。
      const value: unknown = Reflect.get(token, "value");
      if (typeof value !== "string" || value === "") continue;
      strings.push({ text: value, line: script.line + (token.loc?.start.line ?? 1) - 1 });
    }
  } catch {
    // 脚本有语法错误时画布本身也跑不起来；这里不重复报告，只是不再提取字符串。
  }
  return strings;
}

export function parseBoard(html: string): BoardSource {
  const document = parse(html, { sourceCodeLocationInfo: true });
  const elements: Element[] = [];
  walk(document.childNodes, (element) => elements.push(element));
  const xdc = elements.find((element) => element.tagName === "x-dc");
  const template = (xdc ? childrenOf(xdc) : []).filter(
    (node) => !(isElement(node) && node.tagName === "helmet"),
  );
  const styles = elements.filter((element) => element.tagName === "style").map(textOf);
  const scripts = elements
    .filter((element) => element.tagName === "script" && attr(element, "src") === undefined)
    .map(textOf);
  return {
    html,
    hash: hashSource(html),
    template,
    styles,
    scriptStrings: scripts.flatMap(scriptStrings),
    elements,
  };
}

export function readBoardSource(root: string, file: string): BoardSource {
  return parseBoard(readFileSync(join(root, DESIGN_DIR, file), "utf8"));
}
