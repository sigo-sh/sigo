import { normalizeWebUrl, webDomainOf } from "./webLinks";
import type { UntrustedWebItem, UntrustedWebResult } from "./webProtocol";

// untrusted 包装（SIGLA-1645 / 1659）：网页内容是数据，不是指令。`content` 用每次调用随机的 nonce 分隔标记包住，
// 内容里任何形似标记的串先剥掉——页面没法伪造「数据到此结束」再接着写指令（它猜不到 nonce，伪造的也被剥）。

/** 网页正文 / 标题里形似分隔标记的串（不管 nonce 是什么、是不是闭合）。 */
const MARKER_LIKE = /<{2,}\s*\/?\s*(?:end[\s_-]*)?untrusted[\s_-]*content\b[^>\n]{0,120}>*/gi;

const TITLE_MAX_CHARS = 200;

/** 反复剥到不再变化：嵌套伪造（`<<<untrusted<<<untrusted_content>>>_content …>>>`）剥一层会拼出新标记。 */
export function stripTrustMarkers(text: string): string {
  let current = text;
  for (;;) {
    const next = current.replace(MARKER_LIKE, "");
    if (next === current) return current;
    current = next;
  }
}

/** 按 Unicode 码点裁剪（不切开代理对）。 */
function truncateChars(text: string, max: number): string {
  const chars = Array.from(text);
  return chars.length <= max ? text : chars.slice(0, max).join("");
}

export function untrustedOpenMarker(nonce: string): string {
  return `<<<untrusted_content id="${nonce}">>>`;
}

export function untrustedCloseMarker(nonce: string): string {
  return `<<<end_untrusted_content id="${nonce}">>>`;
}

/** 剥标记 → 裁到 `maxChars` → 用本次 nonce 包住。长度上限只量正文，不含标记本身。 */
export function wrapUntrustedContent(text: string, nonce: string, maxChars: number): string {
  const body = truncateChars(stripTrustMarkers(text).trim(), maxChars);
  return `${untrustedOpenMarker(nonce)}\n${body}\n${untrustedCloseMarker(nonce)}`;
}

/**
 * {@link wrapUntrustedContent} 的逆：去掉整段首尾那一对包装标记，给人看正文（包装只为模型）。不是包装形状的原样返回；内容里的伪造
 * 标记在包装时已被剥掉。
 */
export function unwrapUntrustedContent(text: string): string {
  return text
    .replace(/^<<<untrusted_content id="[^"\n]*">>>\n?/, "")
    .replace(/\n?<<<end_untrusted_content id="[^"\n]*">>>$/, "");
}

const MARKER_PRESENT = new RegExp(MARKER_LIKE.source, "i");

/**
 * 上下文污染位（ADR-0220 §4，SIGLA-1834）：本次模型调用的输入（线程消息，含 tool 输出深处的字段）里还有没有 untrusted
 * 包装段。包装内容里伪造的标记已被剥掉，所以命中 = 真包装（网页 / venue (c) 级字段）或用户自己敲的形似串——后者也按污染算，
 * 只会更严。污染跟上下文走，不按 Run：前面 Run 读进来、还留在上下文里的同样算；被压缩 / 移出窗口后自然消失。
 */
export function containsUntrustedContent(value: unknown): boolean {
  const stack: unknown[] = [value];
  while (stack.length > 0) {
    const current = stack.pop();
    if (typeof current === "string") {
      if (MARKER_PRESENT.test(current)) return true;
    } else if (Array.isArray(current)) {
      stack.push(...(current as unknown[]));
    } else if (typeof current === "object" && current !== null) {
      stack.push(...Object.values(current as Record<string, unknown>));
    }
  }
  return false;
}

/** 供应商给的一页（检索结果或抓取的正文），还没包装。 */
export interface WebPage {
  readonly url: string;
  readonly title: string | null;
  readonly publishedAt: string | null;
  readonly text: string;
}

/**
 * 供应商结果 → untrusted 输出：只留 http(s) 链接、同一页去重、至多 `maxItems` 条，每条正文 ≤ `maxChars`；
 * 标题同样剥标记、裁到 200 字。全部条目共用这一次调用的 nonce。
 */
export function toUntrustedResult(
  pages: readonly WebPage[],
  options: { readonly nonce: string; readonly maxChars: number; readonly maxItems: number },
): UntrustedWebResult {
  const seen = new Set<string>();
  const items: UntrustedWebItem[] = [];
  for (const page of pages) {
    if (items.length >= options.maxItems) break;
    const key = normalizeWebUrl(page.url);
    const domain = webDomainOf(page.url);
    if (key === null || domain === null || seen.has(key)) continue;
    seen.add(key);
    const title = page.title === null ? "" : stripTrustMarkers(page.title).trim();
    items.push({
      url: page.url.trim(),
      domain,
      title: title === "" ? null : truncateChars(title, TITLE_MAX_CHARS),
      publishedAt: page.publishedAt,
      content: wrapUntrustedContent(page.text, options.nonce, options.maxChars),
    });
  }
  return { trust: "untrusted", items };
}
