import type { HttpTransport, IRequestTransport } from "@nktkas/hyperliquid";

import { createAbortError } from "../abort";
import type { Unsubscribe } from "./HyperliquidTransport";
import type { InfoTransportHealth, InfoTransportHealthSource } from "./InfoTransportHealth";

const BASE_BACKOFF_MS = 1_000;
const DEDUP_GRACE_MS = 1_000;
const MAX_CACHED_RESPONSES = 32;
const MAX_BACKOFF_MS = 30_000;
const HEALTHY: InfoTransportHealth = { kind: "healthy" };
const MUTATION_SENSITIVE_INFO_TYPES = new Set([
  "userAbstraction",
  "userFillsByTime",
  "extraAgents",
  "approvedBuilders",
  "maxBuilderFee",
  "allBorrowLendReserveStates",
  "borrowLendUserState",
  "spotClearinghouseState",
]);

function canReuseRecentResponse(payload: unknown): boolean {
  if (typeof payload !== "object" || payload === null || !("type" in payload)) return true;
  return !MUTATION_SENSITIVE_INFO_TYPES.has(String(payload.type));
}

class InfoTransportHealthStore implements InfoTransportHealthSource {
  private snapshot: InfoTransportHealth = HEALTHY;
  private readonly listeners = new Set<() => void>();

  readonly getSnapshot = (): InfoTransportHealth => this.snapshot;

  readonly subscribe = (listener: () => void): Unsubscribe => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  setRateLimited(retryAt: number): void {
    if (this.snapshot.kind === "rate-limited" && this.snapshot.retryAt === retryAt) return;
    this.snapshot = { kind: "rate-limited", retryAt };
    this.notify();
  }

  setHealthy(): void {
    if (this.snapshot.kind === "healthy") return;
    this.snapshot = HEALTHY;
    this.notify();
  }

  private notify(): void {
    for (const listener of this.listeners) listener();
  }
}

interface CachedResponse {
  readonly receivedAt: number;
  readonly value: unknown;
}

interface InfoRequestPolicy {
  blockedUntil: number;
  readonly retryingRequests: Set<AbortSignal>;
  readonly health: InfoTransportHealthStore;
  readonly inFlight: Map<string, SharedRequest<unknown>>;
  readonly lastSuccessful: Map<string, CachedResponse>;
}

interface SharedRequest<T> {
  readonly controller: AbortController;
  readonly promise: Promise<T>;
  activeSignalObservers: number;
  hasUnabortableObserver: boolean;
}

const policies = new Map<string, InfoRequestPolicy>();

/** @internal 仅供本模块测试隔离进程级共享状态。 */
export function resetSharedInfoTransportForTests(): void {
  policies.clear();
}

function policyFor(apiUrl: string | URL): InfoRequestPolicy {
  const key = String(apiUrl);
  const existing = policies.get(key);
  if (existing) return existing;
  const policy: InfoRequestPolicy = {
    blockedUntil: 0,
    retryingRequests: new Set(),
    health: new InfoTransportHealthStore(),
    inFlight: new Map(),
    lastSuccessful: new Map(),
  };
  policies.set(key, policy);
  return policy;
}

function rememberSuccessful(
  policy: InfoRequestPolicy,
  key: string,
  response: CachedResponse,
): void {
  policy.lastSuccessful.delete(key);
  policy.lastSuccessful.set(key, response);
  if (policy.lastSuccessful.size <= MAX_CACHED_RESPONSES) return;
  const oldestKey = policy.lastSuccessful.keys().next().value;
  if (oldestKey !== undefined) policy.lastSuccessful.delete(oldestKey);
}

interface ResponseError {
  readonly response?: Response;
}

function retryAfterMs(error: ResponseError, now: number): number | null {
  const value = error.response?.headers.get("Retry-After")?.trim();
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1_000;
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - now) : null;
}

function isRateLimited(error: unknown): error is ResponseError {
  return (
    typeof error === "object" &&
    error !== null &&
    "response" in error &&
    (error as ResponseError).response?.status === 429
  );
}

function abortReason(signal: AbortSignal): Error {
  // RN 的 AbortSignal 来自 abort-controller@3，停在 2019 版 spec：没有 `reason`，
  // 于是每次撤销都会走到右分支——右分支必须与 DOM 全局解耦，见 createAbortError。
  return signal.reason instanceof Error ? signal.reason : createAbortError();
}

function wait(delayMs: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(abortReason(signal));
  if (delayMs <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timeout = globalThis.setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, delayMs);
    const abort = () => {
      globalThis.clearTimeout(timeout);
      signal.removeEventListener("abort", abort);
      reject(abortReason(signal));
    };
    signal.addEventListener("abort", abort, { once: true });
  });
}

function observeWithSignal<T>(
  request: SharedRequest<T>,
  signal: AbortSignal,
  /** 共享请求被最后一个观察者撤销时调用；同步腾位，见下方注释。 */
  onCanceled: () => void,
): Promise<T> {
  if (signal.aborted) return Promise.reject(abortReason(signal));
  request.activeSignalObservers += 1;
  return new Promise<T>((resolve, reject) => {
    let active = true;
    const finish = () => {
      if (!active) return;
      active = false;
      request.activeSignalObservers -= 1;
      signal.removeEventListener("abort", abort);
    };
    const abort = () => {
      finish();
      if (request.activeSignalObservers === 0 && !request.hasUnabortableObserver) {
        request.controller.abort(abortReason(signal));
        // `promise` 的 finally 腾位是微任务，同一 tick 内到达的下一个观察者会挂到
        // 这条已撤销的共享请求上、当场拿到 "Request aborted"。故撤销时同步腾位。
        onCanceled();
      }
      reject(abortReason(signal));
    };
    signal.addEventListener("abort", abort, { once: true });
    void request.promise.then(
      (value) => {
        finish();
        resolve(value);
      },
      (error: unknown) => {
        finish();
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

/** 同 endpoint 的 InfoClient 实例共享并发请求与 429 背压窗口。 */
export class SharedInfoTransport implements IRequestTransport<"info"> {
  readonly isTestnet: boolean;
  readonly health: InfoTransportHealthSource;
  private readonly transport: HttpTransport;
  private readonly policy: InfoRequestPolicy;

  constructor(transport: HttpTransport) {
    this.transport = transport;
    this.isTestnet = transport.isTestnet;
    this.policy = policyFor(transport.apiUrl);
    this.health = this.policy.health;
  }

  request<T>(endpoint: "info", payload: unknown, signal?: AbortSignal): Promise<T> {
    if (signal?.aborted) return Promise.reject(abortReason(signal));
    const key = JSON.stringify(payload);
    const existing = this.policy.inFlight.get(key) as SharedRequest<T> | undefined;
    if (existing) {
      if (!signal) existing.hasUnabortableObserver = true;
      return signal
        ? observeWithSignal(existing, signal, () => this.evict(key, existing))
        : existing.promise;
    }
    const cached = this.policy.lastSuccessful.get(key);
    if (
      cached &&
      canReuseRecentResponse(payload) &&
      (this.policy.blockedUntil > Date.now() || Date.now() - cached.receivedAt < DEDUP_GRACE_MS)
    ) {
      rememberSuccessful(this.policy, key, cached);
      return Promise.resolve(cached.value as T);
    }

    const controller = new AbortController();
    const promise = this.execute<T>(endpoint, payload, key, controller.signal).finally(() => {
      if (this.policy.inFlight.get(key)?.controller === controller) {
        this.policy.inFlight.delete(key);
      }
    });
    const request: SharedRequest<T> = {
      controller,
      activeSignalObservers: 0,
      hasUnabortableObserver: signal === undefined,
      promise,
    };
    this.policy.inFlight.set(key, request);
    return signal
      ? observeWithSignal(request, signal, () => this.evict(key, request))
      : request.promise;
  }

  /** 从 in-flight 表移除这一条共享请求（仅当仍是同一条，避免误删后继请求）。 */
  private evict(key: string, request: SharedRequest<unknown>): void {
    if (this.policy.inFlight.get(key) === request) this.policy.inFlight.delete(key);
  }

  private async execute<T>(
    endpoint: "info",
    payload: unknown,
    key: string,
    signal: AbortSignal,
  ): Promise<T> {
    try {
      for (let retry = 0; ; retry += 1) {
        if (this.policy.blockedUntil > Date.now()) {
          // 后继请求继承背压也算真实等待者，缓存复用不会进入 execute。
          this.policy.retryingRequests.add(signal);
          this.policy.health.setRateLimited(this.policy.blockedUntil);
        }
        await wait(this.policy.blockedUntil - Date.now(), signal);
        try {
          const result = await this.transport.request<T>(endpoint, payload, signal);
          rememberSuccessful(this.policy, key, { receivedAt: Date.now(), value: result });
          return result;
        } catch (error) {
          if (!isRateLimited(error)) throw error;
          const now = Date.now();
          const delay =
            retryAfterMs(error, now) ?? Math.min(BASE_BACKOFF_MS * 2 ** retry, MAX_BACKOFF_MS);
          this.policy.blockedUntil = Math.max(this.policy.blockedUntil, now + delay);
          this.policy.retryingRequests.add(signal);
          this.policy.health.setRateLimited(this.policy.blockedUntil);
        }
      }
    } finally {
      this.policy.retryingRequests.delete(signal);
      if (this.policy.retryingRequests.size === 0) this.policy.health.setHealthy();
    }
  }
}
