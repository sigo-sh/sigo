/**
 * SDK 未覆盖 / 被 SDK schema 卡住的 L1 action 的唯一直发出口（ADR-0154）。
 *
 * 组好的 action → 公开低阶 `signL1Action` 签名 → POST `/exchange` → 调用方解析响应。
 * 用户：perps `twapOrder` / `trailingStop`、spot `twapOrder`。有 SDK 具名方法且 schema
 * 不挡路的 action 仍走 `createExchangeClient`。
 *
 * 🔴 L1 action hash 按对象 insertion order msgpack 编码——键序即签名的一部分，由调用方按
 * 协议构造器顺序组 action，本出口原样签名、原样发送，不做任何 canonicalize / 重排。
 *
 * 低阶 transport 不做 runtime schema 校验（这正是绕过口的目的），协议拒绝以 body 形式返回，
 * 由各 action 的响应解析器在 ACL 边界区分「明确拒绝」与「畸形响应」。
 *
 * @see https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint
 */
import {
  AbstractWalletError,
  ApiRequestError,
  HttpRequestError,
  HttpTransport,
  ValidationError,
} from "@nktkas/hyperliquid";
import { signL1Action } from "@nktkas/hyperliquid/signing";

import type { NetworkConfig } from "../network/NetworkConfig";
import { withExchangeCriticalSpans } from "./exchangeCriticalSpan";
import type { SigningWallet } from "./types";

/**
 * 写失败三分：
 * - `preDispatch`：请求确定没发出（签名失败 / 本地校验 / 明确未发送）
 * - `rejected`：HL 明确拒绝（协议 err / 429）
 * - `ambiguous`：传输态不明——调用方**不得**据此自动重发
 */
export type L1ActionFailureKind = "preDispatch" | "rejected" | "ambiguous";

export class L1ActionError extends Error {
  readonly kind: L1ActionFailureKind;

  constructor(kind: L1ActionFailureKind, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "L1ActionError";
    this.kind = kind;
  }
}

/** 直发 `/exchange` 的最小 transport 接口（测试注入缝；缺省按 NetworkConfig 建 `HttpTransport`）。 */
export interface RawExchangeTransport {
  request<T>(endpoint: "exchange", payload: unknown): Promise<T>;
}

export interface L1ActionDispatcherDeps {
  readonly network: NetworkConfig;
  /** agent wallet 签名者（Account context 注入，同 `ExchangeClientDeps.wallet`）。 */
  readonly wallet: SigningWallet;
  /** nonce 单调回调（Account context 唯一源）；每次 dispatch 取一次。 */
  readonly nonceManager: () => number;
  /** 缺省 `expiresAfter` 提供者（同 `ExchangeClientDeps.expiresAfter`）；dispatch 显式传值优先。 */
  readonly expiresAfter?: () => number | undefined;
  readonly transport?: RawExchangeTransport;
}

export interface L1ActionDispatchOptions {
  /** 代 vault / 子账户下单；缺省不带（与 `createExchangeClient` 一致：无默认 vault）。 */
  readonly vaultAddress?: `0x${string}`;
  /** action 过期时间（ms epoch）；缺省取 `deps.expiresAfter`，都没有则不带。 */
  readonly expiresAfter?: number;
}

export interface L1ActionDispatcher {
  /**
   * 签名并发送；resolve 原始响应 body（未解析）。
   * 签名失败抛 `L1ActionError("preDispatch")`；transport 异常原样抛出，交 {@link classifyL1ActionFailure} 分类。
   */
  dispatch(action: Record<string, unknown>, options?: L1ActionDispatchOptions): Promise<unknown>;
}

/**
 * 按当前网络建一个直发 `/exchange` 的 SDK transport：提交**别处已签好**的请求体（配对手机签的 user-signed action，
 * ADR-0207）。不签名、不改写 body；HL 的 `status: "err"` 由调用方判。
 */
export function createRawExchangeTransport(network: NetworkConfig): RawExchangeTransport {
  return withExchangeCriticalSpans(
    new HttpTransport({
      isTestnet: network.getCurrentNetwork() === "testnet",
      apiUrl: network.getEndpoint(),
    }),
  );
}

export function createL1ActionDispatcher(deps: L1ActionDispatcherDeps): L1ActionDispatcher {
  const isTestnet = () => deps.network.getCurrentNetwork() === "testnet";
  return {
    async dispatch(action, options = {}) {
      // 先取过期时刻再取 nonce，与 SDK `executeL1Action` 同序。
      const expiresAfter = options.expiresAfter ?? deps.expiresAfter?.();
      const nonce = deps.nonceManager();
      const extras = {
        ...(options.vaultAddress !== undefined ? { vaultAddress: options.vaultAddress } : {}),
        ...(expiresAfter !== undefined ? { expiresAfter } : {}),
      };
      let signature;
      try {
        signature = await signL1Action({
          wallet: deps.wallet,
          action,
          nonce,
          isTestnet: isTestnet(),
          ...extras,
        });
      } catch (error) {
        throw new L1ActionError(
          "preDispatch",
          error instanceof Error ? error.message : "L1 action signing failed",
          { cause: error },
        );
      }
      const transport =
        deps.transport ??
        withExchangeCriticalSpans(
          new HttpTransport({ isTestnet: isTestnet(), apiUrl: deps.network.getEndpoint() }),
        );
      return transport.request<unknown>("exchange", { action, signature, nonce, ...extras });
    },
  };
}

/** `/exchange` 写失败的唯一分类点（perps 下单 writer 与本出口的所有用户共用同一语义）。 */
export function classifyL1ActionFailure(error: unknown): L1ActionFailureKind {
  if (error instanceof L1ActionError) return error.kind;
  if (error instanceof ValidationError || error instanceof AbstractWalletError) {
    return "preDispatch";
  }
  if (error instanceof HttpRequestError && error.response?.status === 429) return "rejected";
  if (error instanceof ApiRequestError) return "rejected";
  if (isRecord(error) && error["requestSent"] === false) return "preDispatch";
  return "ambiguous";
}

/**
 * `twapOrder` 响应 → 权威 `twapId`（perps / spot 同一 wire）。
 * 受理：`{status:"ok",response:{type:"twapOrder",data:{status:{running:{twapId}}}}}`；
 * 拒绝：`data.status.error` 或顶层 `{status:"err",response:"<原句>"}` → `rejected` 保留 HL 原句；
 * 其余形状 → `ambiguous`（结果未知，不得重发）。
 *
 * @see https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#place-a-twap-order
 */
export function parseTwapOrderResponse(value: unknown): number {
  if (!isRecord(value)) throw malformedTwapResponse();
  if (value["status"] === "err" && typeof value["response"] === "string") {
    throw new L1ActionError("rejected", value["response"]);
  }
  if (value["status"] !== "ok" || !isRecord(value["response"])) {
    throw malformedTwapResponse();
  }
  const data = value["response"]["data"];
  if (!isRecord(data) || !isRecord(data["status"])) throw malformedTwapResponse();
  const status = data["status"];
  if (typeof status["error"] === "string") {
    throw new L1ActionError("rejected", status["error"]);
  }
  const running = status["running"];
  if (!isRecord(running) || typeof running["twapId"] !== "number") {
    throw malformedTwapResponse();
  }
  return running["twapId"];
}

function malformedTwapResponse(): L1ActionError {
  return new L1ActionError("ambiguous", "Malformed TWAP response");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
