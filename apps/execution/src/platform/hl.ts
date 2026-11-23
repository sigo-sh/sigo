import type { ToolNetwork } from "@sigla/agent-tooling";
import {
  createInfoClientOver,
  NetworkConfig,
  type InfoRequestTransport,
  type KekRing,
} from "@sigla/shared-kernel/server";
import {
  createHlAgentApprovalGateway,
  createHlOrderGateway,
  createHyperliquidReaders,
  deriveDelegationKek,
  hlInfoTypeOf,
  hlInfoWeight,
  meteredHlOrderGateway,
  parseAttestationKey,
  type AgentApprovalGateway,
  type AttestationSigner,
  type HlOrderGateway,
  type HlReaders,
  type HyperliquidInfoClient,
} from "@sigla/trade-execution/server";

import type { Env } from "../bindings";
import type { HlRequestMeter } from "./metrics";

// 交易执行环境的 HL 出站与密钥装配（SIG-88，原 apps/bot 的 platform/delegation.ts）：委托根与 attestation key 从 Secrets Store 现读
// （不缓存，轮换无需发版）；`/info` 与 `/exchange` 每次请求计入 `hl_request`。写管线要的是现价，读口不走 colo 缓存。

/** 部署 Worker 的 HL 网络（`vars.HL_NETWORK`）。配置坏了 fail-closed：直接抛。 */
export function deploymentNetworkOf(env: { readonly HL_NETWORK: string }): ToolNetwork {
  if (env.HL_NETWORK === "mainnet" || env.HL_NETWORK === "testnet") return env.HL_NETWORK;
  throw new Error(`invalid HL_NETWORK var: ${env.HL_NETWORK}`);
}

/** 一批下单至多几笔（`vars.HL_PLACE_ORDERS_MAX`，缺省 / 坏值 10，docs/bot/computer.md §10）。 */
export function placeOrdersMaxOf(env: { readonly HL_PLACE_ORDERS_MAX?: string }): number {
  const value = Number(env.HL_PLACE_ORDERS_MAX);
  return Number.isSafeInteger(value) && value > 0 ? value : 10;
}

/** 委托 KEK 钥匙圈：由委托根 `DELEGATION_KEK`（含轮换窗口的旧值）经 HKDF 派生（SIG-82，ADR-0320 §9）。读失败 / 格式不对直接抛。 */
export async function readDelegationKekRing(env: Env): Promise<KekRing> {
  const current = await deriveDelegationKek(await env.DELEGATION_KEK.get());
  if (env.DELEGATION_KEK_PREVIOUS === undefined) return { current };
  const previous = await deriveDelegationKek(await env.DELEGATION_KEK_PREVIOUS.get());
  return previous.version === current.version ? { current } : { current, previous };
}

/** attestation 签名器：Secrets Store 现读，格式不对直接抛（`AttestationKeyError`）。 */
export async function readAttestationSigner(env: Env): Promise<AttestationSigner> {
  return parseAttestationKey(await env.DELEGATION_ATTESTATION_KEY.get());
}

/** SDK 的传输层错误把原生 `Response` 挂在 `response` 上（429 / 5xx）；拿不到就是没有响应。 */
function upstreamStatus(error: unknown): number {
  if (typeof error !== "object" || error === null || !("response" in error)) return 0;
  const response = (error as { response?: unknown }).response;
  return typeof Response === "function" && response instanceof Response ? response.status : 0;
}

/** `/info` 传输层装饰：每次上游请求按官方权重计量。 */
class MeteredInfoTransport implements InfoRequestTransport {
  readonly isTestnet: boolean;
  private readonly inner: InfoRequestTransport;
  private readonly meter: HlRequestMeter;

  constructor(inner: InfoRequestTransport, meter: HlRequestMeter, network: ToolNetwork) {
    this.inner = inner;
    this.meter = meter;
    this.isTestnet = network === "testnet";
  }

  async request<T>(endpoint: "info", payload: unknown, signal?: AbortSignal): Promise<T> {
    const type = hlInfoTypeOf(payload) ?? "unknown";
    try {
      const value = await this.inner.request<T>(endpoint, payload, signal);
      this.meter.record({ endpoint: type, weight: hlInfoWeight(payload, value), status: 200 });
      return value;
    } catch (error) {
      this.meter.record({
        endpoint: type,
        weight: hlInfoWeight(payload, undefined),
        status: upstreamStatus(error),
      });
      throw error;
    }
  }
}

export function createExecutionInfoClient(
  meter: HlRequestMeter,
  network: ToolNetwork,
): HyperliquidInfoClient {
  const config = new NetworkConfig(null);
  config.lockNetwork(network);
  return createInfoClientOver(config, (inner) => new MeteredInfoTransport(inner, meter, network));
}

export function createExecutionReaders(
  meter: () => Promise<HlRequestMeter>,
): (network: ToolNetwork) => Promise<HlReaders> {
  return async (network) =>
    createHyperliquidReaders(createExecutionInfoClient(await meter(), network));
}

/** 写管线的执行网关：`/exchange` 每个 L1 action 计入 `hl_request`（SIGLA-2041，spec §12 第 8 条）。 */
export function createExecutionOrderGateway(meter: () => Promise<HlRequestMeter>): HlOrderGateway {
  return meteredHlOrderGateway(createHlOrderGateway(), meter);
}

/**
 * 只 POST `/exchange` 的 fetch：每次请求计入 `hl_request`（`exchange:<action>`，权重 1 = 单个 action，同写管线，SIGLA-2041，spec §12
 * 第 8 条）。没拿到响应记 status 0、原样抛。
 */
export function meteredExchangeFetch(
  meter: () => Promise<Pick<HlRequestMeter, "record">>,
  action: string,
  inner: typeof fetch,
): typeof fetch {
  return async (input, init) => {
    const record = async (status: number) =>
      (await meter()).record({ endpoint: `exchange:${action}`, weight: 1, status });
    let response: Response;
    try {
      response = await inner(input, init);
    } catch (error) {
      await record(0);
      throw error;
    }
    await record(response.status);
    return response;
  };
}

/** approveAgent 网关：`/exchange` 走全局 fetch（计入 `hl_request`），`userRole` 走计量的 InfoClient（权重 60）。 */
export function createExecutionApprovalGateway(
  meter: () => Promise<HlRequestMeter>,
): AgentApprovalGateway {
  return createHlAgentApprovalGateway({
    // 这个 fetch 只用来 POST `/exchange`（approveAgent）；全局 fetch 包一层箭头（脱离 this 调用会 Illegal invocation）
    fetch: meteredExchangeFetch(meter, "approveAgent", (input, init) => fetch(input, init)),
    info: async (network) => createExecutionInfoClient(await meter(), network),
  });
}
