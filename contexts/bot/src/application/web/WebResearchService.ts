import {
  toUntrustedResult,
  type WebPage,
  type WebSearchMode,
  type WebToolErrorCode,
  type WebToolName,
  type WebToolResult,
} from "@sigla/agent-tooling";

import {
  FETCH_URL_MAX_CHARS,
  FetchUrlInputSchema,
  WEB_SEARCH_ITEM_MAX_CHARS,
  WEB_SEARCH_MAX_RESULTS,
  WebSearchInputSchema,
  webToolError,
} from "../../domain/tools/core/webTools";
import type { FetchAllowlist } from "../../domain/value-objects/web/fetchAllowlist";

/**
 * 检索供应商端口（Exa 主、Tavily 备）。实现只做 HTTP + 字段映射；失败一律抛错（服务据此切下一家）。
 * `contents` 读不出这一页（供应商回了逐页失败）→ null。
 */
export interface WebSearchBackend {
  readonly name: string;
  search(query: string, mode: WebSearchMode): Promise<readonly WebPage[]>;
  contents(url: string): Promise<WebPage | null>;
}

/** 一次网页类 tool 调用所需的 Run 上下文（由 harness 现给，服务不碰存储）。 */
export interface WebToolRunContext {
  /** `fetch_url` 的来源白名单（本 Run 检索结果 + 用户本人消息里的 URL）；只在抓取时取。 */
  readonly fetchAllowlist: () => Promise<FetchAllowlist>;
  /** 消耗一次今日检索配额；false = 已用完（这次不调供应商）。 */
  readonly consumeSearchQuota: () => Promise<boolean>;
}

/** 调用结果：给模型的输出 + harness 落 `run_tool_calls` / `runs` 要的元数据。 */
export interface WebToolOutcome {
  readonly output: WebToolResult;
  readonly errorCode: WebToolErrorCode | null;
  /** 真的调了供应商（耗了一次配额，`runs.search_count` +1）。 */
  readonly searched: boolean;
  /** 返回给模型的来源 URL（`source_urls_json`）；失败时为空。 */
  readonly sourceUrls: readonly string[];
}

export interface WebResearchServiceDeps {
  /** 按优先级排好、只含配了 key 的供应商；空 = 检索不可用。 */
  readonly backends: readonly WebSearchBackend[];
  /** 每次调用一个新 nonce（untrusted 分隔标记）。 */
  readonly nonce: () => string;
  /** 某家失败、切下一家时（运营日志；不含查询 / URL）。 */
  readonly onBackendError?: (backend: string, tool: WebToolName, error: unknown) => void;
}

/**
 * 网页检索 + 抓取（SIGLA-1645 / 1659）：入参校验 → 来源白名单（抓取）→ 检索配额 → 供应商逐家降级 → untrusted 包装。
 * 配额每次 tool 调用只扣一次（不论降级试了几家）；白名单拒掉的不扣。
 */
export class WebResearchService {
  private readonly deps: WebResearchServiceDeps;

  constructor(deps: WebResearchServiceDeps) {
    this.deps = deps;
  }

  async run(
    name: WebToolName,
    input: unknown,
    context: WebToolRunContext,
  ): Promise<WebToolOutcome> {
    if (name === "web_search") {
      const { query, mode } = WebSearchInputSchema.parse(input);
      return this.withQuota(context, async () => {
        let answered = false;
        const pages = await this.firstAvailable(name, async (backend) => {
          const result = await backend.search(query, mode);
          answered = true;
          // 这家没搜到：换下一家再试；都没搜到才回空结果（不是「不可用」）。
          if (result.length === 0) throw new PageUnreadableError();
          return result;
        });
        if (pages !== undefined || answered) {
          return succeed(
            pages ?? [],
            WEB_SEARCH_ITEM_MAX_CHARS,
            WEB_SEARCH_MAX_RESULTS,
            this.deps.nonce(),
          );
        }
        return fail("search_unavailable", true);
      });
    }
    const { url } = FetchUrlInputSchema.parse(input);
    if (!(await context.fetchAllowlist()).allows(url)) return fail("url_not_allowed", false);
    return this.withQuota(context, async () => {
      let unreadable = false;
      const page = await this.firstAvailable(name, async (backend) => {
        const result = await backend.contents(url);
        // 这家读不出这一页：换下一家再试；都读不出才算 page_unreadable。
        if (result === null) {
          unreadable = true;
          throw new PageUnreadableError();
        }
        return result;
      });
      if (page === undefined)
        return fail(unreadable ? "page_unreadable" : "search_unavailable", true);
      return succeed([page], FETCH_URL_MAX_CHARS, 1, this.deps.nonce());
    });
  }

  private async withQuota(
    context: WebToolRunContext,
    call: () => Promise<WebToolOutcome>,
  ): Promise<WebToolOutcome> {
    if (this.deps.backends.length === 0) return fail("search_unavailable", false);
    if (!(await context.consumeSearchQuota())) return fail("search_quota_exceeded", false);
    return call();
  }

  /** 逐家尝试，第一家成功的结果；全失败 → undefined。 */
  private async firstAvailable<T>(
    tool: WebToolName,
    attempt: (backend: WebSearchBackend) => Promise<T>,
  ): Promise<T | undefined> {
    for (const backend of this.deps.backends) {
      try {
        return await attempt(backend);
      } catch (error) {
        if (!(error instanceof PageUnreadableError))
          this.deps.onBackendError?.(backend.name, tool, error);
      }
    }
    return undefined;
  }
}

/** 某家答了但没有可用内容（检索零条 / 这一页读不出）：换下一家，不算供应商故障、不记降级日志。 */
class PageUnreadableError extends Error {}

function fail(code: WebToolErrorCode, searched: boolean): WebToolOutcome {
  return { output: webToolError(code), errorCode: code, searched, sourceUrls: [] };
}

function succeed(
  pages: readonly WebPage[],
  maxChars: number,
  maxItems: number,
  nonce: string,
): WebToolOutcome {
  const output = toUntrustedResult(pages, { nonce, maxChars, maxItems });
  return {
    output,
    errorCode: null,
    searched: true,
    sourceUrls: output.items.map((item) => item.url),
  };
}
