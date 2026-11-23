/**
 * HL SDK 客户端工厂（Shared Kernel hl-acl 基座）。
 *
 * 薄封装 `@nktkas/hyperliquid` Info / Exchange 客户端的构造（WS 订阅见 `createHyperliquidRealtime`），按 NetworkConfig 选 mainnet/testnet。
 * 零领域整形——领域 shape 转换在各 context 的 infrastructure ACL 做。
 */
import {
  ExchangeClient,
  HttpTransport,
  InfoClient,
  type IRequestTransport,
} from "@nktkas/hyperliquid";

import type { NetworkConfig } from "../network/NetworkConfig";
import { withExchangeCriticalSpans } from "./exchangeCriticalSpan";
import type { InfoTransportHealthSource } from "./InfoTransportHealth";
import { SharedInfoTransport } from "./SharedInfoTransport";
import type { SigningWallet } from "./types";

export interface ExchangeClientDeps {
  /** agent wallet 签名者（由 Account context 提供，签 /exchange action）。 */
  readonly wallet: SigningWallet;
  /** nonce 单调回调（Account context 唯一源；SDK 签名时拉取，见 D-005）。 */
  readonly nonceManager: () => number;
  /**
   * L1 action 的 `expiresAfter` 提供者（签名时刻调用；返回 `undefined` = 不带该字段）。
   * 缺省不带——只有 agent 签名的交易写路径注入 `transactionExpiry.expiresAfter`（见 transactionExpiry.ts）。
   * user-signed action 不受影响（协议不支持，SDK 不读）。
   */
  readonly expiresAfter?: () => number | undefined;
}

export interface InfoClientRuntime {
  readonly infoClient: InfoClient;
  readonly health: InfoTransportHealthSource;
}

/** 读 `/info` 的客户端与共享 transport 健康源。 */
export function createInfoClientRuntime(network: NetworkConfig): InfoClientRuntime {
  const httpTransport = new HttpTransport({
    isTestnet: network.getCurrentNetwork() === "testnet",
    apiUrl: network.getEndpoint(),
  });
  const transport = new SharedInfoTransport(httpTransport);
  return {
    infoClient: new InfoClient({ transport }),
    health: transport.health,
  };
}

/** 读 `/info` 的 InfoClient（HTTP）。 */
export function createInfoClient(network: NetworkConfig): InfoClient {
  return createInfoClientRuntime(network).infoClient;
}

/** `/info` 请求 transport（SDK `IRequestTransport` 的 info 面）：装饰器按它包一层再交给 InfoClient。 */
export type InfoRequestTransport = IRequestTransport<"info">;

/**
 * 在 SDK `HttpTransport` 外包一层装饰器再造 InfoClient（服务端缓存 / 计量用，如 apps/bot 的 colo 缓存）。
 * 不经 {@link SharedInfoTransport}：后者的进程级去重 / 退避是为浏览器多订阅方设计的，装饰器自管策略。
 */
export function createInfoClientOver(
  network: NetworkConfig,
  decorate: (inner: InfoRequestTransport) => InfoRequestTransport,
): InfoClient {
  const httpTransport = new HttpTransport({
    isTestnet: network.getCurrentNetwork() === "testnet",
    apiUrl: network.getEndpoint(),
  });
  return new InfoClient({ transport: decorate(httpTransport) });
}

/** 读未文档化 `/info` type 的最小接口（`InfoClient` 无对应具名方法时用）。 */
export interface RawInfoRequester {
  request<T>(payload: unknown, signal?: AbortSignal): Promise<T>;
}

/**
 * 读未文档化 `/info` type 的裸 requester，复用与 {@link createInfoClient} 同一条
 * `SharedInfoTransport`（按 apiUrl 共享并发去重与 429 背压窗口）。仅供 HL 官方前端依赖、
 * gitbook 未记载的 `/info` type（如 `usdcRouting`）——有 SDK 具名方法时用 `createInfoClient`。
 */
export function createRawInfoRequester(network: NetworkConfig): RawInfoRequester {
  const httpTransport = new HttpTransport({
    isTestnet: network.getCurrentNetwork() === "testnet",
    apiUrl: network.getEndpoint(),
  });
  const transport = new SharedInfoTransport(httpTransport);
  return {
    request: <T>(payload: unknown, signal?: AbortSignal) =>
      transport.request<T>("info", payload, signal),
  };
}

/**
 * 写 `/exchange` 的 ExchangeClient（自动 EIP-712 签名 + nonce）。
 * signatureChainId 取自 NetworkConfig（hex 形式）；wallet / nonceManager 由 Account context 注入；
 * expiresAfter 由交易写路径按需注入。
 */
export function createExchangeClient(
  network: NetworkConfig,
  deps: ExchangeClientDeps,
): ExchangeClient {
  // 下单 / agent 授权进关键路径 span（SIG-60）。
  const transport = withExchangeCriticalSpans(
    new HttpTransport({
      isTestnet: network.getCurrentNetwork() === "testnet",
      apiUrl: network.getEndpoint(),
    }),
  );
  return new ExchangeClient({
    transport,
    wallet: deps.wallet,
    signatureChainId: () => `0x${network.getChainId().toString(16)}`,
    nonceManager: deps.nonceManager,
    // SDK 类型只声明 `() => number`，但运行时按 `v.optional(UnsignedInteger)` 解析：
    // 返回 undefined 即省略字段（`executeL1Action`），正是「保护关闭」的 wire 语义。
    ...(deps.expiresAfter !== undefined
      ? { defaultExpiresAfter: deps.expiresAfter as () => number }
      : {}),
  });
}
