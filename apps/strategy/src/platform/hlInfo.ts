import {
  createInfoClientOver,
  NetworkConfig,
  type InfoRequestTransport,
} from "@sigla/shared-kernel/server";
import {
  createHlMarketData,
  infoRequestWeight,
  type HlMarketDataPort,
} from "@sigla/strategy/server";

import type { HlUpstreamRequest } from "./metrics";

// 采集用的 HL `/info` 读（SIGLA-1871）：行情在所有环境都只用 mainnet（spec §6），与部署 Worker 的环境无关。
// 节流在采集 DO 里按 HL 权重预算做（`@sigla/strategy/server` 的 drainCollection），这里不加缓存 / 去重装饰。
// 计量（SIGLA-1886，ADR-0231 §3）：每个打到上游的请求交给 `onRequest`（采集 DO 写进 Bot 的 dataset，并累计到本轮采集）。

function infoType(payload: unknown): string {
  if (typeof payload !== "object" || payload === null || !("type" in payload)) return "unknown";
  return typeof payload.type === "string" ? payload.type : "unknown";
}

/** 这次请求的权重：列表类按返回条目数（失败按 0 条，即基础权重），权重表在 `@sigla/strategy/server`。 */
function weightOf(endpoint: string, response: unknown): number {
  return infoRequestWeight(endpoint, Array.isArray(response) ? response.length : 0);
}

/** SDK 的传输层错误把原生 `Response` 挂在 `response` 上（429 / 5xx）；拿不到就是没有响应。 */
export function upstreamStatus(error: unknown): number {
  if (typeof error !== "object" || error === null || !("response" in error)) return 0;
  const response = (error as { response?: unknown }).response;
  return typeof Response === "function" && response instanceof Response ? response.status : 0;
}

/** 在 SDK 传输层外包一层计量：成功按返回条目计权重，失败按基础权重计并原样抛出。 */
export function meteredInfoTransport(
  inner: InfoRequestTransport,
  onRequest: (request: HlUpstreamRequest) => void,
): InfoRequestTransport {
  return {
    isTestnet: inner.isTestnet,
    async request<T>(endpoint: "info", payload: unknown, signal?: AbortSignal): Promise<T> {
      const type = infoType(payload);
      try {
        const value = await inner.request<T>(endpoint, payload, signal);
        onRequest({ endpoint: type, weight: weightOf(type, value), status: 200 });
        return value;
      } catch (error) {
        onRequest({
          endpoint: type,
          weight: weightOf(type, undefined),
          status: upstreamStatus(error),
        });
        throw error;
      }
    },
  };
}

export function createMainnetMarketData(
  onRequest: (request: HlUpstreamRequest) => void,
): HlMarketDataPort {
  const network = new NetworkConfig(null);
  network.lockNetwork("mainnet");
  return createHlMarketData(
    createInfoClientOver(network, (transport) => meteredInfoTransport(transport, onRequest)),
  );
}
