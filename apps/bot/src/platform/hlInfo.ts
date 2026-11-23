import type { ToolNetwork } from "@sigla/agent-tooling";
import {
  createInfoClientOver,
  NetworkConfig,
  type InfoRequestTransport,
} from "@sigla/shared-kernel/server";
import {
  hlInfoWeight,
  hlInfoTypeOf as infoType,
  type HyperliquidInfoClient,
} from "@sigla/trade-execution/server";

export { hlInfoWeight };

// bot 的 HL `/info` 读层（SIGLA-1643 / 1657）：按网络构造的 InfoClient + colo Cache API 装饰器 + HL 权重计量。
// 部署相关（Cache API 是 Workers 平台能力），故住 apps/bot 而不进 contexts；venue 读 tool、研究 tool 与条件检查共用。

/**
 * 部署 Worker 的 HL 网络（`vars.HL_NETWORK`：staging / 本地 = testnet、生产 = mainnet，SIGLA-1821）。`hl__*` 读 tool 无委托
 * 授权时读这个网。配置坏了 fail-closed：直接抛，不默认到任何一个网。
 */
export function deploymentNetworkOf(env: { readonly HL_NETWORK: string }): ToolNetwork {
  if (env.HL_NETWORK === "mainnet" || env.HL_NETWORK === "testnet") return env.HL_NETWORK;
  throw new Error(`invalid HL_NETWORK var: ${env.HL_NETWORK}`);
}

/** Cache API 的最小端口（`caches.default`；DOM lib 的 `CacheStorage` 没有 `default`）。 */
export interface EdgeCachePort {
  match(key: string): Promise<Response | undefined>;
  put(key: string, response: Response): Promise<void>;
}

/** 当前运行时的 colo 缓存；拿不到（node 池 / workers.dev）就是 undefined，装饰器透明直连。 */
export function defaultEdgeCache(): EdgeCachePort | undefined {
  return (globalThis as { caches?: { default?: EdgeCachePort } }).caches?.default;
}

/** 市场级读的 colo 缓存 TTL（PRD「TTL 30 s」）。 */
export const HL_INFO_CACHE_TTL_SECONDS = 30;

/**
 * 只缓存**市场级**读（与用户无关、30 s 内复用不改变答案）：行情 ctx、mids、K 线、资金费率历史、spot 估值。
 * 用户级（clearinghouseState / 挂单 / 成交…）一律直连——由各所有者 DO 自己读。
 */
const CACHEABLE_INFO_TYPES: ReadonlySet<string> = new Set([
  "metaAndAssetCtxs",
  "allMids",
  "candleSnapshot",
  "fundingHistory",
  "spotMetaAndAssetCtxs",
]);

/** 一次真打到 HL 上游的 `/info` 请求（缓存命中不算）：`hl_request` 指标的原料（SIGLA-1665）。 */
export interface HlUpstreamRequest {
  /** info `type`（如 `clearinghouseState`）；不含请求体里的地址 / 币种。 */
  readonly endpoint: string;
  readonly weight: number;
  /** HTTP 状态；200 = 成功，0 = 没拿到响应（网络 / 超时 / 解码失败）。 */
  readonly status: number;
}

/**
 * 同层累计：一次 tool 调用（或一次检查）打到上游的 HL 权重；缓存命中不计。失败的请求也按基础权重计（HL 照样记它的
 * 账）。每次上游请求另交给 `onRequest`（运营指标）。
 */
export class HlWeightMeter {
  private weight = 0;
  private readonly onRequest: ((request: HlUpstreamRequest) => void) | undefined;

  constructor(onRequest?: (request: HlUpstreamRequest) => void) {
    this.onRequest = onRequest;
  }

  record(request: HlUpstreamRequest): void {
    this.weight += request.weight;
    this.onRequest?.(request);
  }

  get total(): number {
    return this.weight;
  }
}

/** SDK 的传输层错误把原生 `Response` 挂在 `response` 上（429 / 5xx）；拿不到就是没有响应。 */
function upstreamStatus(error: unknown): number {
  if (typeof error !== "object" || error === null || !("response" in error)) return 0;
  const response = (error as { response?: unknown }).response;
  return typeof Response === "function" && response instanceof Response ? response.status : 0;
}

/** 打一次上游并计量：成功按响应条目计权重，失败按基础权重计并原样抛出。 */
async function meteredRequest<T>(
  inner: InfoRequestTransport,
  meter: HlWeightMeter,
  payload: unknown,
  signal: AbortSignal | undefined,
): Promise<T> {
  const endpoint = infoType(payload) ?? "unknown";
  try {
    const value = await inner.request<T>("info", payload, signal);
    meter.record({ endpoint, weight: hlInfoWeight(payload, value), status: 200 });
    return value;
  } catch (error) {
    meter.record({
      endpoint,
      weight: hlInfoWeight(payload, undefined),
      status: upstreamStatus(error),
    });
    throw error;
  }
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** 缓存键只在本 colo 的 Cache API 里有意义；主机名不可解析，免得被误当真请求发出。 */
const CACHE_KEY_ORIGIN = "https://hl-info.bot-cache.invalid";

export interface ColoCachedInfoTransportOptions {
  /** 上游所在网络：进缓存键（两网请求体相同，不分键会跨网串缓存）。 */
  readonly network: ToolNetwork;
  readonly cache: EdgeCachePort | undefined;
  readonly meter: HlWeightMeter;
  readonly ttlSeconds?: number;
}

/**
 * colo 缓存装饰器：市场级 `/info` 按**请求体**（SDK 组装的 payload，键序稳定）做缓存键，TTL 30 s；同层把每次
 * 真打上游的请求按官方权重表计入 `meter`。缓存读写失败一律当未命中直连，不让缓存把读打挂。
 *
 * 另做在途合并（single-flight）：同一请求体并发在途时共用一次上游（用户级读也算——实例按一次 tool 调用造，在途窗口
 * 内答案不变）。perps / spot 两道 `/server` 门各读各的市场、发出的请求体相同（`historicalOrders` / `twapHistory` /
 * `frontendOpenOrders` …，SIGLA-1823），HL 只计一次权重。落定即出表，之后的读照常打（失败可重试）。
 */
export class ColoCachedInfoTransport implements InfoRequestTransport {
  readonly isTestnet: boolean;
  private readonly inner: InfoRequestTransport;
  private readonly options: ColoCachedInfoTransportOptions;
  private readonly inFlight = new Map<string, Promise<unknown>>();

  constructor(inner: InfoRequestTransport, options: ColoCachedInfoTransportOptions) {
    this.inner = inner;
    this.options = options;
    this.isTestnet = options.network === "testnet";
  }

  request<T>(_endpoint: "info", payload: unknown, signal?: AbortSignal): Promise<T> {
    const key = JSON.stringify(payload);
    const pending = this.inFlight.get(key);
    if (pending !== undefined) return pending as Promise<T>;
    const request = this.requestOnce<T>(payload, signal).finally(() => {
      this.inFlight.delete(key);
    });
    this.inFlight.set(key, request);
    return request;
  }

  private async requestOnce<T>(payload: unknown, signal: AbortSignal | undefined): Promise<T> {
    const { cache, meter } = this.options;
    const type = infoType(payload);
    if (cache === undefined || type === undefined || !CACHEABLE_INFO_TYPES.has(type)) {
      return meteredRequest<T>(this.inner, meter, payload, signal);
    }

    const key = `${CACHE_KEY_ORIGIN}/${this.options.network}/${type}/${await sha256Hex(JSON.stringify(payload))}`;
    const hit = await cache.match(key).catch(() => undefined);
    if (hit !== undefined) return await hit.json();

    const value = await meteredRequest<T>(this.inner, meter, payload, signal);
    const ttl = this.options.ttlSeconds ?? HL_INFO_CACHE_TTL_SECONDS;
    await cache
      .put(
        key,
        new Response(JSON.stringify(value), {
          headers: {
            "content-type": "application/json",
            "cache-control": `public, max-age=${ttl}`,
          },
        }),
      )
      .catch(() => undefined);
    return value;
  }
}

/**
 * bot 的 HL InfoClient：网络由调用方显式给（`hl__*` 读 tool = 委托 / 部署网络；旧名研究 tool 与条件检查迁移前仍传
 * mainnet），不读全局网络状态。每次 tool 调用 / 检查各造一个，带自己的 meter。
 */
export function createBotInfoClient(
  meter: HlWeightMeter,
  network: ToolNetwork,
  cache: EdgeCachePort | undefined = defaultEdgeCache(),
): HyperliquidInfoClient {
  const config = new NetworkConfig(null);
  config.lockNetwork(network);
  return createInfoClientOver(
    config,
    (inner) => new ColoCachedInfoTransport(inner, { network, cache, meter }),
  );
}
