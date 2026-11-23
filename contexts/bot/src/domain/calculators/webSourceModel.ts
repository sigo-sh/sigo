// 网页来源的读模型（SIGLA-1659）：线程里网页类 tool 的结果 → 来源卡片 + 外链白名单；运行详情 → 确认卡的「读过网页」标记。
// 外链白名单：bot 正文里只有**本条回答的 tool 结果里出现过**的 URL 渲染成可点链接，其余（含 markdown 图片 / 链接语法，
// 解析器不剥壳、原样显示，ADR-0211）一律纯文本——模型被网页注入时，拼出来的外链点不出去，远程图片也不会被加载（正文从不渲染图片）。
import { getToolName, isToolUIPart, type UIMessage } from "ai";

import { extractWebUrls, normalizeWebUrl, WEB_TOOL_NAMES, webDomainOf } from "@sigla/agent-tooling";
import { isOneOf, isRecord } from "@sigla/shared-kernel/server";

import type { RunView } from "../value-objects/chatProtocol";

/** 一张来源卡片：域名（加粗）+ 标题 + 发布时间。 */
export interface WebSource {
  readonly url: string;
  readonly domain: string;
  readonly title: string | null;
  readonly publishedAt: string | null;
}

function nullableText(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

/** 一条 bot 消息里网页类 tool 读过的来源（按调用顺序，同一页只留第一张）。只认 `trust: "untrusted"` 的成功输出。 */
export function webSourcesOf(message: UIMessage): WebSource[] {
  const seen = new Set<string>();
  const sources: WebSource[] = [];
  for (const part of message.parts) {
    if (!isToolUIPart(part) || !isOneOf(WEB_TOOL_NAMES, getToolName(part))) continue;
    if (part.state !== "output-available" || !isRecord(part.output)) continue;
    const { output } = part;
    if (output["trust"] !== "untrusted" || !Array.isArray(output["items"])) continue;
    for (const item of output["items"]) {
      if (!isRecord(item) || typeof item["url"] !== "string") continue;
      const key = normalizeWebUrl(item["url"]);
      const domain = webDomainOf(item["url"]);
      // 防线：只收 http(s)，域名按 URL 现算（不信 wire 上的 domain 字段）
      if (key === null || domain === null || seen.has(key)) continue;
      seen.add(key);
      sources.push({
        url: item["url"],
        domain,
        title: nullableText(item["title"]),
        publishedAt: nullableText(item["publishedAt"]),
      });
    }
  }
  return sources;
}

/** 外链白名单（规范形）：本条回答 tool 结果里的来源 URL。 */
export function allowedLinksOf(sources: readonly WebSource[]): ReadonlySet<string> {
  const allowed = new Set<string>();
  for (const source of sources) {
    const key = normalizeWebUrl(source.url);
    if (key !== null) allowed.add(key);
  }
  return allowed;
}

/** 正文的一段；`start` = 在原文里的起始下标（同一条正文内唯一，作渲染 key）。 */
export type TextSegment =
  | { readonly kind: "text"; readonly start: number; readonly text: string }
  | { readonly kind: "link"; readonly start: number; readonly text: string; readonly url: string };

/** 正文切段：白名单内的 URL 成链接段，其余原样文本（解析器已不产出链接 / 图片节点，ADR-0211）。 */
export function linkSegments(text: string, allowed: ReadonlySet<string>): TextSegment[] {
  const segments: TextSegment[] = [];
  let cursor = 0;
  for (const match of extractWebUrls(text)) {
    const key = normalizeWebUrl(match.url);
    if (key === null || !allowed.has(key)) continue;
    if (match.index > cursor)
      segments.push({ kind: "text", start: cursor, text: text.slice(cursor, match.index) });
    segments.push({ kind: "link", start: match.index, text: match.url, url: match.url });
    cursor = match.index + match.url.length;
  }
  if (cursor < text.length)
    segments.push({ kind: "text", start: cursor, text: text.slice(cursor) });
  return segments;
}

/** 一个 Run 读过的来源域名（去重、按调用顺序）：运行详情的「网页来源」。 */
export function runSourceDomains(run: RunView): string[] {
  const domains = new Set<string>();
  for (const call of run.toolCalls) {
    for (const url of call.sourceUrls ?? []) {
      const domain = webDomainOf(url);
      if (domain !== null) domains.add(domain);
    }
  }
  return [...domains];
}
