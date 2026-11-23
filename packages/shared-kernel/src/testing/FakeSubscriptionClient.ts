/**
 * FakeSubscriptionClient — `@nktkas/hyperliquid` `SubscriptionClient` 的测试替身（集成层原语）。
 *
 * 配**真** `HyperliquidTransport` 用：伪装 SDK 客户端，按 channel 暂存 SDK 回调，
 * `push` 模拟服务端推帧 → 经真 transport refcount/fan-out → context repo 真解码。
 * 一条集成测同时覆盖 transport 生命周期 + repo decode（见 ADR-0051）。取代此前散落各
 * `*.flow.test.ts` 内联的 `makeFakeClient`。
 *
 * channel key 约定 = `method` 或 `method:<params 值按键名排序 join(":")>`，与各
 * SubscriptionRepository 传给 `transport.shared` 的 key 同构（如 `l2Book:ETH` /
 * `clearinghouseState:0x..`），故 `push(method, params, data)` 天然对上底层 handler。
 */
import { WebSocketRequestError, type SubscriptionClient } from "@nktkas/hyperliquid";

import type { HyperliquidRealtime } from "../hl-acl/HyperliquidRealtime";
import { HyperliquidTransport, type RawSubscription } from "../hl-acl/HyperliquidTransport";
import { createHlRawBookSource } from "../hl-acl/order-book/HlRawBookSource";

type Listener = (data: unknown) => void;

/** 由 SDK 方法名 + 首参推导 channel key（与 SubscriptionRepository 的 transport key 同构）。 */
export function channelKey(method: string, params?: Record<string, unknown>): string {
  if (!params) return method;
  const vals = Object.keys(params)
    .sort()
    .map((k) => String(params[k]));
  return vals.length ? `${method}:${vals.join(":")}` : method;
}

interface SdkSubscriptionOptions {
  readonly onError?: (error: unknown) => void;
}

/** 🔴 漏转 transport 给的 options = 重订失败时静默僵尸（SIGLA-1441）；在替身里当场炸出来。 */
function requireOnError(
  channel: string,
  options: SdkSubscriptionOptions | undefined,
): (error: unknown) => void {
  if (typeof options?.onError !== "function") {
    throw new Error(
      `fake SDK: ${channel} 订阅没有转交 options.onError——ChannelSpec.open / OpenSubscription 须把 options 原样传给 SDK`,
    );
  }
  return options.onError;
}

/**
 * 给 `failConfirmed` 的两类错（与 `subscriptionFailure.ts` 判据同源）：
 * 重订超时 ⇒ 值得退避重订，transport 判 `stale`；连接被永久终止 ⇒ 不重试，判 `lost`。
 * 壳测试经此取错，不必为 `WebSocketRequestError` 自己依赖 SDK。
 */
export function resubscribeTimeoutError(): WebSocketRequestError {
  return new WebSocketRequestError("Request timed out after 10000 ms", { request: {} });
}
export function connectionTerminatedError(): WebSocketRequestError {
  return new WebSocketRequestError("WebSocket connection permanently terminated", { request: {} });
}

export class FakeSubscriptionClient {
  private readonly defaultTransport = new HyperliquidTransport();
  private readonly runtimes = new WeakMap<HyperliquidTransport, HyperliquidRealtime>();
  private readonly listeners = new Map<string, Set<Listener>>();
  private readonly openRejections = new Map<string, unknown>();
  private readonly openBarriers = new Map<string, Promise<void>>();
  private readonly closeBarriers = new Map<string, Promise<void>>();
  private readonly closeRejections = new Map<string, unknown>();
  private readonly errorListeners = new Map<string, (error: unknown) => void>();
  readonly socket = new EventTarget();
  readonly rawOpened: Array<{ readonly channel: string; readonly payload: unknown }> = [];

  /** 底层订阅打开次序（含重订阅的重复项）——refcount 断言用。 */
  readonly opened: string[] = [];
  /** 底层订阅关闭次序——refcount 断言用。 */
  readonly closed: string[] = [];

  /** 同一fake/transport共用完整装配；fallback和金融full输入仍走同一refcount层。 */
  realtime(transport: HyperliquidTransport = this.defaultTransport): HyperliquidRealtime {
    const existing = this.runtimes.get(transport);
    if (existing !== undefined) return existing;
    const realtime: HyperliquidRealtime = {
      subscriptionClient: this.client,
      transport,
      rawBookSource: createHlRawBookSource({ client: this.client, transport, socket: this.socket }),
    };
    this.runtimes.set(transport, realtime);
    return realtime;
  }

  /** 转型成 `SubscriptionClient` 注入 repo；任意方法调用即按 (method, 首参) 注册 channel。 */
  readonly client: SubscriptionClient = new Proxy(
    {},
    {
      get: (_t, method: string) => {
        if (method === "config_")
          return {
            transport: {
              subscribe: (
                channel: string,
                payload: Record<string, unknown>,
                listener: (event: CustomEvent<unknown>) => void,
                options?: SdkSubscriptionOptions,
              ) => {
                const onError = requireOnError(channel, options);
                this.rawOpened.push({ channel, payload });
                const params = Object.fromEntries(
                  Object.entries(payload).filter(([key]) => key !== "type"),
                );
                return this.register(
                  channelKey(channel, params),
                  (detail) => listener(new CustomEvent(channel, { detail })),
                  onError,
                );
              },
            },
          };
        return (...args: unknown[]): Promise<RawSubscription> => {
          const index = args.findLastIndex((arg) => typeof arg === "function");
          if (index === -1) throw new Error("fake SDK缺少listener");
          const cb = args[index] as Listener;
          const params = index > 0 ? (args[0] as Record<string, unknown>) : undefined;
          const onError = requireOnError(method, args[index + 1] as SdkSubscriptionOptions);
          return this.register(channelKey(method, params), cb, onError);
        };
      },
    },
  ) as unknown as SubscriptionClient;

  /**
   * 让 (method, params) 对应 channel 的下次 open **被拒**——模拟服务端不受理该订阅
   * （HL 对未知订阅类型回 `{"channel":"error", …}`，SDK 侧表现为 open promise reject）。
   * 覆盖 transport 的 errorHandlers 通路：没有它，「订阅从没被受理」这类故障在测试里不可见。
   */
  failOpen(method: string, params: Record<string, unknown> | undefined, error: unknown): void {
    this.openRejections.set(channelKey(method, params), error);
  }

  deferOpen(
    method: string,
    params: Record<string, unknown>,
  ): { confirm(): void; reject(error: unknown): void } {
    let confirm: () => void = () => undefined;
    let reject: (error: unknown) => void = () => undefined;
    this.openBarriers.set(
      channelKey(method, params),
      new Promise<void>((resolve, fail) => {
        confirm = resolve;
        reject = fail;
      }),
    );
    return { confirm, reject };
  }

  failClose(method: string, params: Record<string, unknown>, error: unknown): void {
    this.closeRejections.set(channelKey(method, params), error);
  }

  /**
   * 模拟 SDK 丢弃**已确认**的订阅（重连后重订被拒 / 超时、连接永久终止）：与真 SDK 一致，先移除
   * listener（此后 `push` 不再投递）再经 `options.onError` 通知一次。
   */
  failConfirmed(method: string, params: Record<string, unknown> | undefined, error: unknown): void {
    const key = channelKey(method, params);
    const onError = this.errorListeners.get(key);
    this.listeners.delete(key);
    this.errorListeners.delete(key);
    onError?.(error);
  }

  /** 真SDK在ack前已移除listener；仅延迟退订promise供wire切档屏障测例使用。 */
  deferClose(method: string, params: Record<string, unknown>): () => void {
    let finish: (() => void) | undefined;
    this.closeBarriers.set(
      channelKey(method, params),
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
    );
    return () => finish?.();
  }

  /** raw SDK是channel-wide投递，不按请求descriptor替测试过滤。 */
  pushRaw(channel: string, data: unknown): void {
    for (const [key, listeners] of this.listeners) {
      if (key === channel || key.startsWith(`${channel}:`))
        for (const listener of [...listeners]) listener(data);
    }
  }

  /** 保存已注册SDK回调，模拟退订后迟到的旧generation事件。 */
  capture(method: string, params?: Record<string, unknown>): Listener {
    const listeners = [...(this.listeners.get(channelKey(method, params)) ?? [])];
    return (data) => {
      for (const listener of listeners) listener(data);
    };
  }

  private register(
    key: string,
    cb: Listener,
    onError?: (error: unknown) => void,
  ): Promise<RawSubscription> {
    if (this.openRejections.has(key)) {
      const error = this.openRejections.get(key);
      this.openRejections.delete(key);
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
    const listeners = this.listeners.get(key) ?? new Set<Listener>();
    listeners.add(cb);
    this.listeners.set(key, listeners);
    if (onError !== undefined) this.errorListeners.set(key, onError);
    this.opened.push(key);
    const subscription = {
      unsubscribe: () => {
        listeners.delete(cb);
        if (listeners.size === 0) this.listeners.delete(key);
        this.closed.push(key);
        this.errorListeners.delete(key);
        if (this.closeRejections.has(key)) {
          const error = this.closeRejections.get(key);
          this.closeRejections.delete(key);
          return Promise.reject(error instanceof Error ? error : new Error(String(error)));
        }
        return this.closeBarriers.get(key) ?? Promise.resolve();
      },
    };
    const barrier = this.openBarriers.get(key);
    this.openBarriers.delete(key);
    return barrier === undefined
      ? Promise.resolve(subscription)
      : barrier.then(
          () => subscription,
          (error: unknown) => {
            listeners.delete(cb);
            if (listeners.size === 0) this.listeners.delete(key);
            throw error;
          },
        );
  }

  /** 模拟服务端向 (method, params) 对应 channel 推一帧原始 payload。 */
  push(method: string, params: Record<string, unknown> | undefined, data: unknown): void {
    for (const listener of [...(this.listeners.get(channelKey(method, params)) ?? [])])
      listener(data);
  }

  /** 当前活跃（已注册未退订）channel key。 */
  activeKeys(): string[] {
    return [...this.listeners.keys()];
  }
}
