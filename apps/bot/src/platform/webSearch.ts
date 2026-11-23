import {
  createExaBackend,
  createTavilyBackend,
  WebResearchService,
  WebSearchBackendError,
  type WebSearchBackend,
} from "@sigla/bot/server";

import type { Env } from "../bindings";
import type { BotMetrics } from "./metrics";

/**
 * 网页检索供应商装配（SIGLA-1659）：Exa 主、Tavily 备，只装配了 key 的那几家（Worker secret，见 `bindings.ts`）。
 * 降级时记一条结构化事件（只有供应商名 / tool / HTTP 状态，不含查询、URL 或 key）。每次供应商调用记一条 `search_call`
 * 指标（供应商 + tool + 成败，SIGLA-1665）。
 */
export function createWebResearchService(env: Env, metrics: BotMetrics): WebResearchService {
  const backends: WebSearchBackend[] = [];
  if (env.EXA_API_KEY) {
    backends.push(
      createExaBackend({
        apiKey: env.EXA_API_KEY,
        ...(env.EXA_BASE_URL ? { origin: env.EXA_BASE_URL } : {}),
      }),
    );
  }
  if (env.TAVILY_API_KEY) {
    backends.push(
      createTavilyBackend({
        apiKey: env.TAVILY_API_KEY,
        ...(env.TAVILY_BASE_URL ? { origin: env.TAVILY_BASE_URL } : {}),
      }),
    );
  }
  return new WebResearchService({
    backends: backends.map((backend) => meteredBackend(backend, metrics)),
    nonce: () => crypto.randomUUID().replaceAll("-", ""),
    onBackendError: (backend, tool, error) => {
      console.warn(
        JSON.stringify({
          event: "web_search_failover",
          backend,
          tool,
          status: error instanceof WebSearchBackendError ? error.status : null,
        }),
      );
    },
  });
}

/** 供应商调用计量：抛错 = 失败（含 HTTP 错误与超时）；`contents` 回 null（抓不到）仍算一次成功调用。 */
function meteredBackend(backend: WebSearchBackend, metrics: BotMetrics): WebSearchBackend {
  const observe = async <T>(tool: "web_search" | "fetch_url", call: () => Promise<T>) => {
    try {
      const result = await call();
      metrics.searchCall({ provider: backend.name, tool, ok: true });
      return result;
    } catch (error) {
      metrics.searchCall({ provider: backend.name, tool, ok: false });
      throw error;
    }
  };
  return {
    name: backend.name,
    search: (query, mode) => observe("web_search", () => backend.search(query, mode)),
    contents: (url) => observe("fetch_url", () => backend.contents(url)),
  };
}
