/**
 * TradingSignerRegistry — 每 (accountAddress, agentAddress) 一份 TradingSigner（ADR-0323 §4，非 React）。
 *
 * - 身份 key `${account}:${agent}`（小写）；网络是页面常量（ADR-0019），不进 key。
 * - 内部唯一 nonce 源 `max(prev+1, now)`：同一身份的所有写共享它，同毫秒两次取号也不重复。
 * - `createExchangeClient` / `createL1ActionDispatcher` 各建一次；两者每个 L1 写都包
 *   「nonce 冲突 ⇒ 重新取 nonce 重签重发一次」。nonce 冲突意味着 HL 未执行，重放安全；
 *   `TransportError`（请求态不明，错误文本可能带 nonce 上下文）一律不重发。多标签页各持一个计数器的
 *   冲突靠这层重试兜底，不做跨标签页协调。
 * - signer 构建是异步的（agent wallet 要先取 EIP-1193 provider）：`ensure` 发起构建，
 *   `get` 同步读已建好的实例，`subscribe` 通知构建完成 / 失败（供 `useSyncExternalStore`）。
 * - 构建失败不缓存实例，记连续失败次数并由 registry 自己按退避排重试（1s 起翻倍，至多
 *   `maxRetries` 次；用尽停在 `failed`，换身份 / 重登 / 显式 `ensure` 再来）。重试不经 React：
 *   读 signer 的组件只在 signer 真建好时重渲染。`status` 让 UI 区分「构建中」与「构建失败」。
 */
import { TransportError, type ExchangeClient } from "@nktkas/hyperliquid";

import {
  createExchangeClient,
  createL1ActionDispatcher,
  type Address,
  type L1ActionDispatcher,
  type NetworkConfig,
  type SigningWallet,
} from "@sigla/shared-kernel";

import { classifyWalletError } from "../domain/walletError";
import type { TradingSigner } from "../TradingSigner";

export interface TradingSignerRegistryDeps {
  readonly network: NetworkConfig;
  /** L1 action 的 `expiresAfter` 提供者（平台 runtime 的 `TransactionExpiry`）。 */
  readonly expiresAfter: () => number | undefined;
  /** 时钟（测试缝）；缺省 `Date.now`。 */
  readonly now?: () => number;
  /** SDK client 工厂（测试缝）；缺省 shared-kernel `createExchangeClient`。 */
  readonly createExchange?: typeof createExchangeClient;
  /** L1 直发出口工厂（测试缝）；缺省 shared-kernel `createL1ActionDispatcher`。 */
  readonly createDispatcher?: typeof createL1ActionDispatcher;
  /** 构建失败后的自动重试上限；缺省 4。 */
  readonly maxRetries?: number;
  /** 首次重试延迟（之后翻倍）；缺省 1000ms。 */
  readonly retryBaseDelayMs?: number;
}

export interface TradingSignerIdentity {
  readonly accountAddress: Address;
  readonly agentAddress: Address;
  /** 取 agent 签名 wallet（异步：provider 适配）。只在该身份首次构建时调用。 */
  readonly loadWallet: () => Promise<SigningWallet>;
  readonly isCurrent: () => boolean;
}

type Entry =
  | { readonly status: "pending"; readonly promise: Promise<TradingSigner | undefined> }
  | { readonly status: "ready"; readonly signer: TradingSigner };

/** 某身份 signer 的构建状态：无条目 / 构建中 / 已就绪 / 最近一次构建失败。 */
export type TradingSignerStatus = "idle" | "building" | "ready" | "failed";

export function tradingSignerKey(accountAddress: Address, agentAddress: Address): string {
  return `${accountAddress.toLowerCase()}:${agentAddress.toLowerCase()}`;
}

export class TradingSignerRegistry {
  private readonly entries = new Map<string, Entry>();
  /** 每个身份最近一次 `ensure` 带来的身份租约：会话对象换了（地址未变）也按最新的判。 */
  private readonly leases = new Map<string, () => boolean>();
  /** 每个身份自上次成功以来的连续构建失败次数。 */
  private readonly failures = new Map<string, number>();
  /** 每个身份待触发的退避重试。 */
  private readonly retryTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly listeners = new Set<() => void>();
  private readonly deps: TradingSignerRegistryDeps;

  constructor(deps: TradingSignerRegistryDeps) {
    this.deps = deps;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** 已建好的 signer；未构建 / 构建中 / 构建失败 → undefined。 */
  get(key: string | undefined): TradingSigner | undefined {
    if (key === undefined) return undefined;
    const entry = this.entries.get(key);
    return entry?.status === "ready" ? entry.signer : undefined;
  }

  /**
   * 该身份的构建状态（原始值，可直接作 `useSyncExternalStore` 快照）：已就绪 / 自上次成功以来失败过
   * （自动重试中或已用尽）/ 首次构建中 / 无条目。
   */
  status(key: string | undefined): TradingSignerStatus {
    if (key === undefined) return "idle";
    const entry = this.entries.get(key);
    if (entry?.status === "ready") return "ready";
    if ((this.failures.get(key) ?? 0) > 0) return "failed";
    return entry?.status === "pending" ? "building" : "idle";
  }

  /** 该身份自上次成功以来的连续构建失败次数。 */
  failureCount(key: string | undefined): number {
    return key === undefined ? 0 : (this.failures.get(key) ?? 0);
  }

  /**
   * 确保该身份有一份 signer：已有（含构建中）直接复用，否则发起构建（显式调用会提前触发待排的重试）。
   * 构建失败不缓存、resolve `undefined`、不抛，并按退避自动重试。
   *
   * 页面同一时刻只有一个交易身份：`ensure` 新身份即淘汰其它身份的条目（含构建中的），
   * A→B→A 不经无身份态也会按 A 的新 provider 重建，不复用绑旧 provider / 旧 nonce 计数的 signer；
   * 被淘汰的 signer 不再被引用，按 signer 实例挂的写面缓存（perps bundle / OrderSession）随之释放。
   */
  ensure(identity: TradingSignerIdentity): Promise<TradingSigner | undefined> {
    const key = tradingSignerKey(identity.accountAddress, identity.agentAddress);
    this.evictOthers(key);
    this.cancelRetry(key);
    this.leases.set(key, identity.isCurrent);
    const existing = this.entries.get(key);
    if (existing?.status === "ready") return Promise.resolve(existing.signer);
    if (existing?.status === "pending") return existing.promise;

    const pending: { status: "pending"; promise: Promise<TradingSigner | undefined> } = {
      status: "pending",
      promise: identity.loadWallet().then(
        (wallet) => {
          // 构建期间被 `clear` 清掉（已登出）：不复活旧身份。
          if (this.entries.get(key) !== pending) return undefined;
          const signer = this.build(identity, wallet);
          this.entries.set(key, { status: "ready", signer });
          this.failures.delete(key);
          this.notify();
          return signer;
        },
        () => {
          // 构建期间被淘汰 / 清空：失败不记到已不在场的身份上。
          if (this.entries.get(key) !== pending) return undefined;
          this.entries.delete(key);
          const failures = (this.failures.get(key) ?? 0) + 1;
          this.failures.set(key, failures);
          this.scheduleRetry(key, identity, failures);
          this.notify();
          return undefined;
        },
      ),
    };
    this.entries.set(key, pending);
    return pending.promise;
  }

  /**
   * 直接放入一份已建好的 signer（测试缝，经 `@sigla/account/testing` 的 `TestAccountProvider` 用）：
   * 之后同身份的 `ensure` 复用它，不再走 `loadWallet` 构建。
   */
  seed(signer: TradingSigner): void {
    const key = tradingSignerKey(signer.accountAddress, signer.agentAddress);
    this.entries.set(key, { status: "ready", signer });
    this.failures.delete(key);
    this.notify();
  }

  /**
   * 会话已无交易身份（登出 / 断开）时清空：同一 agent 重登要按新的 provider / 会话重建，
   * 不复用绑在旧 provider 上的 wallet。
   */
  clear(): void {
    if (this.entries.size === 0 && this.leases.size === 0 && this.failures.size === 0) return;
    for (const key of [...this.retryTimers.keys()]) this.cancelRetry(key);
    this.entries.clear();
    this.leases.clear();
    this.failures.clear();
    this.notify();
  }

  /** 淘汰 `key` 以外的身份条目与租约；有淘汰才通知。 */
  private evictOthers(key: string): void {
    let evicted = false;
    for (const other of [...this.entries.keys()]) {
      if (other === key) continue;
      this.entries.delete(other);
      evicted = true;
    }
    for (const other of [...this.leases.keys()]) {
      if (other !== key) this.leases.delete(other);
    }
    for (const other of [...this.failures.keys()]) {
      if (other === key) continue;
      this.failures.delete(other);
      evicted = true;
    }
    for (const other of [...this.retryTimers.keys()]) {
      if (other !== key) this.cancelRetry(other);
    }
    if (evicted) this.notify();
  }

  private scheduleRetry(key: string, identity: TradingSignerIdentity, failures: number): void {
    const maxRetries = this.deps.maxRetries ?? 4;
    if (failures > maxRetries) return;
    const delay = (this.deps.retryBaseDelayMs ?? 1_000) * 2 ** (failures - 1);
    this.retryTimers.set(
      key,
      setTimeout(() => {
        this.retryTimers.delete(key);
        // 期间已被淘汰 / 清空（租约不在）或已有条目：不再重试。
        if (!this.leases.has(key) || this.entries.has(key)) return;
        void this.ensure(identity);
      }, delay),
    );
  }

  private cancelRetry(key: string): void {
    const timer = this.retryTimers.get(key);
    if (timer === undefined) return;
    clearTimeout(timer);
    this.retryTimers.delete(key);
  }

  private notify(): void {
    for (const listener of this.listeners) listener();
  }

  private build(identity: TradingSignerIdentity, wallet: SigningWallet): TradingSigner {
    const key = tradingSignerKey(identity.accountAddress, identity.agentAddress);
    const now = this.deps.now ?? Date.now;
    let last = 0;
    const nonceManager = (): number => {
      const current = now();
      last = current > last ? current : last + 1;
      return last;
    };
    const createExchange = this.deps.createExchange ?? createExchangeClient;
    const createDispatcher = this.deps.createDispatcher ?? createL1ActionDispatcher;
    const exchange = createExchange(this.deps.network, {
      wallet,
      nonceManager,
      expiresAfter: this.deps.expiresAfter,
    });
    const dispatcher = createDispatcher({
      network: this.deps.network,
      wallet,
      nonceManager,
      expiresAfter: this.deps.expiresAfter,
    });
    return {
      accountAddress: identity.accountAddress,
      agentAddress: identity.agentAddress,
      exchange: withNonceConflictRetry(exchange),
      dispatchL1: withDispatchNonceConflictRetry(dispatcher),
      isCurrent: () => (this.leases.get(key) ?? identity.isCurrent)(),
    };
  }
}

/** 可重发的 nonce 冲突：分类为 nonceConflict 且不是传输异常。 */
function isRetryableNonceConflict(error: unknown): boolean {
  return !(error instanceof TransportError) && classifyWalletError(error) === "nonceConflict";
}

async function retryOnNonceConflict<T>(send: () => Promise<T>): Promise<T> {
  try {
    return await send();
  } catch (error) {
    if (!isRetryableNonceConflict(error)) throw error;
    // SDK 每次调用都重新取 nonce 重签，第二次 nonce 必然更大。
    return send();
  }
}

/**
 * 对外类型仍是 SDK `ExchangeClient`；每个方法（SDK 的每个 action 都是一次签名 + 发送）包一层重试。
 * user-signed action 同样以 nonce 去重，冲突即未执行，包进来也安全。
 */
function withNonceConflictRetry(client: ExchangeClient): ExchangeClient {
  const wrapped = new Map<PropertyKey, unknown>();
  return new Proxy(client, {
    get(target, property, receiver) {
      const value: unknown = Reflect.get(target, property, receiver);
      if (typeof value !== "function" || property === "constructor") return value;
      let fn = wrapped.get(property);
      if (fn === undefined) {
        const method = value as (...args: unknown[]) => Promise<unknown>;
        fn = (...args: unknown[]) => retryOnNonceConflict(() => method.apply(target, args));
        wrapped.set(property, fn);
      }
      return fn;
    },
  });
}

/**
 * 直发出口 resolve 原始 body：nonce 冲突既可能抛错，也可能是 `{status:"err", response:"…nonce…"}`。
 * 两种都重新取 nonce 重签重发一次；第二次结果原样交调用方解析。
 */
function withDispatchNonceConflictRetry(dispatcher: L1ActionDispatcher): L1ActionDispatcher {
  return {
    async dispatch(action, options) {
      const send = () => dispatcher.dispatch(action, options);
      let first: unknown;
      try {
        first = await send();
      } catch (error) {
        if (!isRetryableNonceConflict(error)) throw error;
        return send();
      }
      return isNonceConflictBody(first) ? send() : first;
    },
  };
}

function isNonceConflictBody(body: unknown): boolean {
  if (typeof body !== "object" || body === null) return false;
  const record = body as Record<string, unknown>;
  return (
    record["status"] === "err" &&
    typeof record["response"] === "string" &&
    classifyWalletError(record["response"]) === "nonceConflict"
  );
}
