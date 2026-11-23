import { extractWebUrls, normalizeWebUrl } from "@sigla/agent-tooling";

/**
 * `fetch_url` 的来源白名单（SIGLA-1645 / 1659）：只能抓**本 Run 检索结果**里或**用户本人消息**里出现过的 URL，
 * 其余返回 `url_not_allowed`——模型没法把画像 / 对话内容拼进任意 URL 带出去。比对用规范形（`normalizeWebUrl`）。
 * routine 的输入消息不是用户本人发言，由调用方排除。
 */
export class FetchAllowlist {
  private readonly urls: ReadonlySet<string>;

  private constructor(urls: ReadonlySet<string>) {
    this.urls = urls;
  }

  static of(sources: {
    readonly searchResultUrls: Iterable<string>;
    readonly userMessages: Iterable<string>;
  }): FetchAllowlist {
    const urls = new Set<string>();
    const add = (raw: string) => {
      const key = normalizeWebUrl(raw);
      if (key !== null) urls.add(key);
    };
    for (const url of sources.searchResultUrls) add(url);
    for (const text of sources.userMessages) {
      for (const match of extractWebUrls(text)) add(match.url);
    }
    return new FetchAllowlist(urls);
  }

  allows(url: string): boolean {
    const key = normalizeWebUrl(url);
    return key !== null && this.urls.has(key);
  }
}
