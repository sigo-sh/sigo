import type { WebPage } from "@sigla/agent-tooling";

import type { WebSearchBackend } from "../../application/web/WebResearchService";
import {
  FETCH_URL_MAX_CHARS,
  WEB_SEARCH_ITEM_MAX_CHARS,
  WEB_SEARCH_MAX_RESULTS,
} from "../../domain/tools/core/webTools";

// 检索供应商适配（SIGLA-1645 / 1659）：Exa 主（https://exa.ai/docs/reference/search、/get-contents），
// Tavily 备（https://docs.tavily.com/documentation/api-reference/endpoint/search、/extract）。
// 只做 HTTP + 字段映射；任何非 2xx / 网络错 / 形状不对都抛 `WebSearchBackendError`，由服务切下一家。
// key 只在 apps/bot 的 Secrets 里，经这里的请求头出站；错误信息不带 key、查询或 URL。

export const EXA_API_ORIGIN = "https://api.exa.ai";
export const TAVILY_API_ORIGIN = "https://api.tavily.com";

const SEARCH_TIMEOUT_MS = 15_000;
/** 抓取可能现爬（Exa livecrawl 缺省 10 s），多留余量。 */
const CONTENTS_TIMEOUT_MS = 25_000;

export class WebSearchBackendError extends Error {
  readonly backend: string;
  readonly status: number | null;

  constructor(backend: string, status: number | null, message: string) {
    super(`${backend}: ${message}`);
    this.backend = backend;
    this.status = status;
  }
}

export interface SearchBackendOptions {
  readonly apiKey: string;
  /** API 根的部署期覆盖（本地替身 / 代理），永不来自用户输入；缺省官方根。 */
  readonly origin?: string;
  readonly fetch?: typeof fetch;
}

type Json = Record<string, unknown>;

function isRecord(value: unknown): value is Json {
  return typeof value === "object" && value !== null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

/** 供应商给的发布时间（Exa `YYYY-MM-DD` / ISO，Tavily 任意日期串）→ ISO；解析不出 → null。 */
export function publishedAtOf(value: unknown): string | null {
  const raw = text(value);
  if (raw === null) return null;
  const time = Date.parse(raw);
  return Number.isNaN(time) ? null : new Date(time).toISOString();
}

async function postJson(
  backend: string,
  doFetch: typeof fetch,
  url: string,
  headers: Record<string, string>,
  body: unknown,
  timeoutMs: number,
): Promise<Json> {
  let response: Response;
  try {
    response = await doFetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    throw new WebSearchBackendError(
      backend,
      null,
      error instanceof Error && error.name === "TimeoutError" ? "timeout" : "network error",
    );
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new WebSearchBackendError(backend, response.status, `HTTP ${String(response.status)}`);
  }
  const json: unknown = await response.json().catch(() => null);
  if (!isRecord(json)) throw new WebSearchBackendError(backend, response.status, "bad response");
  return json;
}

function resultsOf(backend: string, json: Json): Json[] {
  const results = json["results"];
  if (!Array.isArray(results)) throw new WebSearchBackendError(backend, null, "bad response");
  return results.filter(isRecord);
}

/** Exa：新闻 = `type: auto` + `category: news`，参考 = `type: auto`；抓取 = `/contents`（compact，≤ 8000 字）。 */
export function createExaBackend(options: SearchBackendOptions): WebSearchBackend {
  const doFetch = options.fetch ?? fetch;
  const origin = options.origin ?? EXA_API_ORIGIN;
  const headers = { "x-api-key": options.apiKey };
  return {
    name: "exa",
    async search(query, mode) {
      const json = await postJson(
        "exa",
        doFetch,
        `${origin}/search`,
        headers,
        {
          query,
          type: "auto",
          ...(mode === "news" ? { category: "news" } : {}),
          numResults: WEB_SEARCH_MAX_RESULTS,
          contents: { text: { maxCharacters: WEB_SEARCH_ITEM_MAX_CHARS, verbosity: "compact" } },
        },
        SEARCH_TIMEOUT_MS,
      );
      return resultsOf("exa", json).flatMap((result): WebPage[] => {
        const url = text(result["url"]);
        return url === null
          ? []
          : [
              {
                url,
                title: text(result["title"]),
                publishedAt: publishedAtOf(result["publishedDate"]),
                text: text(result["text"]) ?? "",
              },
            ];
      });
    },
    async contents(url) {
      const json = await postJson(
        "exa",
        doFetch,
        `${origin}/contents`,
        headers,
        { urls: [url], text: { maxCharacters: FETCH_URL_MAX_CHARS, verbosity: "compact" } },
        CONTENTS_TIMEOUT_MS,
      );
      // 逐页失败在 `statuses[]` 里（HTTP 仍 200）。
      const statuses = Array.isArray(json["statuses"]) ? json["statuses"].filter(isRecord) : [];
      if (statuses.some((status) => status["status"] === "error")) return null;
      const [result] = resultsOf("exa", json);
      const body = result === undefined ? null : text(result["text"]);
      if (result === undefined || body === null) return null;
      return {
        url: text(result["url"]) ?? url,
        title: text(result["title"]),
        publishedAt: publishedAtOf(result["publishedDate"]),
        text: body,
      };
    },
  };
}

/** Tavily：新闻 = `topic: news`（自带发布时间），参考 = `topic: general`；抓取 = `/extract`（纯文本）。 */
export function createTavilyBackend(options: SearchBackendOptions): WebSearchBackend {
  const doFetch = options.fetch ?? fetch;
  const origin = options.origin ?? TAVILY_API_ORIGIN;
  const headers = { authorization: `Bearer ${options.apiKey}` };
  return {
    name: "tavily",
    async search(query, mode) {
      const json = await postJson(
        "tavily",
        doFetch,
        `${origin}/search`,
        headers,
        {
          query,
          topic: mode === "news" ? "news" : "general",
          search_depth: "basic",
          max_results: WEB_SEARCH_MAX_RESULTS,
        },
        SEARCH_TIMEOUT_MS,
      );
      return resultsOf("tavily", json).flatMap((result): WebPage[] => {
        const url = text(result["url"]);
        return url === null
          ? []
          : [
              {
                url,
                title: text(result["title"]),
                publishedAt: publishedAtOf(result["published_date"]),
                text: text(result["content"]) ?? "",
              },
            ];
      });
    },
    async contents(url) {
      const json = await postJson(
        "tavily",
        doFetch,
        `${origin}/extract`,
        headers,
        { urls: [url], format: "text", extract_depth: "basic" },
        CONTENTS_TIMEOUT_MS,
      );
      // 读不出的页在 `failed_results[]` 里（HTTP 仍 200，`results` 为空）；`/extract` 不回标题。
      const [result] = resultsOf("tavily", json);
      const body = result === undefined ? null : text(result["raw_content"]);
      if (result === undefined || body === null) return null;
      return { url: text(result["url"]) ?? url, title: null, publishedAt: null, text: body };
    },
  };
}
