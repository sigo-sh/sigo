/**
 * PolymarketTransport — Polymarket public **market channel** 的 context 私有实时传输（ADR-0065 决策 3）。
 *
 * **独立自建、不共享 `HyperliquidTransport` 代码**，只**镜像**其 refcount fan-out + 重连 + 重订阅**形态**。
 * 与 HL 的关键差异：HL 那层是纯 refcount，socket / 重连 / 心跳都由 SDK 的 `WebSocketTransport` 托管；
 * Polymarket 无 SDK、是裸 WS，故这层**自持** socket（经注入工厂）+ 指数退避重连 + 10s PING 心跳 + 重连重订阅。
 *
 * 形态（findings/01 §4.2）：单条 socket 承载全部 token，按 `assets_ids` 动态 subscribe/unsubscribe；
 * 本层按 **clobTokenId（assetId）refcount fan-out**——同一 token 多订阅者共享一条 socket 上的一次订阅。
 * React-free（infrastructure 铁律）。ADR-0008「唯一 HyperliquidTransport」措辞限定 HL，本层在其射程外。
 */
import type { Unsubscribe } from "@sigla/shared-kernel";

import { decodeBookMessage, type PolymarketBookEvent } from "./bookFrame";
import { decodeMarketMessage, type PolymarketPriceObservation } from "./marketFrame";
import type { PolymarketSocket, PolymarketSocketFactory } from "./polymarketSocket";

/** Polymarket 公共 market channel（免鉴权；findings/01 §4.1）。 */
export const POLYMARKET_MARKET_WS_URL = "wss://ws-subscriptions-clob.polymarket.com/ws/market";

export type PriceObservationHandler = (observation: PolymarketPriceObservation) => void;
export type BookEventHandler = (event: PolymarketBookEvent) => void;

export interface PolymarketTransportOptions {
  readonly createSocket: PolymarketSocketFactory;
  readonly url?: string;
  /** 首次重连延迟（ms），指数退避基数。默认 1000。 */
  readonly reconnectBaseMs?: number;
  /** 重连延迟上限（ms）。默认 30000。 */
  readonly reconnectMaxMs?: number;
  /** 心跳 PING 间隔（ms）。默认 10000（findings/01 §4.2）。 */
  readonly heartbeatMs?: number;
}

const PING = "PING";

export class PolymarketTransport {
  private readonly createSocket: PolymarketSocketFactory;
  private readonly url: string;
  private readonly reconnectBaseMs: number;
  private readonly reconnectMaxMs: number;
  private readonly heartbeatMs: number;

  /** assetId → 实时**价**订阅者集合。 */
  private readonly channels = new Map<string, Set<PriceObservationHandler>>();
  /** assetId → **盘口深度**订阅者集合（盘口面；价与盘口共享同一条 socket 订阅）。 */
  private readonly bookChannels = new Map<string, Set<BookEventHandler>>();

  private socket: PolymarketSocket | undefined;
  private socketOpen = false;
  private reconnectAttempts = 0;
  private heartbeatTimer: ReturnType<typeof setInterval> | undefined;
  private reconnectTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(options: PolymarketTransportOptions) {
    this.createSocket = options.createSocket;
    this.url = options.url ?? POLYMARKET_MARKET_WS_URL;
    this.reconnectBaseMs = options.reconnectBaseMs ?? 1_000;
    this.reconnectMaxMs = options.reconnectMaxMs ?? 30_000;
    this.heartbeatMs = options.heartbeatMs ?? 10_000;
  }

  /**
   * 订阅一个 token（clobTokenId）的价格观测；返回幂等退订。
   * 首个订阅者到达时接线（连 socket / 发 subscribe），末个离场时退订（发 unsubscribe / 空则关连接）。
   */
  subscribe(assetId: string, handler: PriceObservationHandler): Unsubscribe {
    return this.retain(this.channels, assetId, handler);
  }

  /**
   * 订阅一个 token 的**盘口深度**事件（快照 / 增量 / 成交）；返回幂等退订。
   *
   * ⚠️ **本口不给冷启动快照**：`book` 帧只在「订阅时 initial_dump / 成交后」触发，而详情页各行的两侧 token
   * 早被 `useLiveProbability` 订上 ⇒ 此处多半命中既有 channel、一个字节都不会发，自然没有 initial_dump。
   * ⇒ **首帧必须由 REST `fetchBook` 给**，本口只负责其后的实时维护。见 fetchBook 注释。
   */
  subscribeBook(assetId: string, handler: BookEventHandler): Unsubscribe {
    return this.retain(this.bookChannels, assetId, handler);
  }

  /** 该 token 是否仍有任一类订阅者——socket 级订阅的**唯一**判据（价与盘口共享一次订阅）。 */
  private isSubscribed(assetId: string): boolean {
    return this.channels.has(assetId) || this.bookChannels.has(assetId);
  }

  /** 当前需要向服务端订阅的全部 token = 两类 channel 的**并集**。 */
  private subscribedAssets(): string[] {
    return [...new Set([...this.channels.keys(), ...this.bookChannels.keys()])];
  }

  /** socket 级是否仍有任一类活跃订阅。 */
  private hasActiveSubscriptions(): boolean {
    return this.channels.size > 0 || this.bookChannels.size > 0;
  }

  /**
   * 往某类 channel 挂 handler + 维护 socket 级订阅；返回幂等退订。
   *
   * refcount 判据是**两类的并集**：只有当某 token 的价与盘口订阅者**同时归零**才发 unsubscribe——
   * 否则关掉盘口面会把还在跑的实时价一起掐了（反之亦然）。
   */
  private retain<H>(map: Map<string, Set<H>>, assetId: string, handler: H): Unsubscribe {
    const wasSubscribed = this.isSubscribed(assetId);
    let handlers = map.get(assetId);
    if (handlers === undefined) {
      handlers = new Set();
      map.set(assetId, handlers);
    }
    handlers.add(handler);

    if (!wasSubscribed) {
      this.ensureConnected();
      // 开连接后中途加订 → 文档钦定的动态增量 op（findings/01 §4.2）。首帧全集订阅由 onopen 的
      // sendSubscribeAll 带 initial_dump 拿快照；中途新增的迟到者本条 op 不携 initial_dump，价格由
      // 随后的 price_change 补上、期间壳回退 REST 快照（冷启动占位，ticket 02 验收 #6 允许）。
      if (this.socketOpen) this.send({ operation: "subscribe", assets_ids: [assetId] });
    }

    let removed = false;
    return () => {
      if (removed) return;
      removed = true;
      const set = map.get(assetId);
      if (set === undefined) return;
      set.delete(handler);
      if (set.size > 0) return;
      map.delete(assetId);
      if (this.isSubscribed(assetId)) return; // 另一类订阅者还在 → 保持订阅
      if (this.socketOpen) this.send({ operation: "unsubscribe", assets_ids: [assetId] });
      if (!this.hasActiveSubscriptions()) this.teardownSocket();
    };
  }

  /** 活跃 channel 数（= 有任一类订阅者的 token 数）——供集成测断言 refcount。 */
  activeChannelCount(): number {
    return this.subscribedAssets().length;
  }

  // —— socket 生命周期 ——

  private ensureConnected(): void {
    // 已有 socket 或已排队重连 → 不重复连；连上后 sendSubscribeAll 会带上新 channel。
    if (this.socket !== undefined || this.reconnectTimer !== undefined) return;
    this.connect();
  }

  private connect(): void {
    const socket = this.createSocket(this.url);
    this.socket = socket;
    // 身份守卫：已被 teardown / 重连取代的旧 socket 迟到的 on* 回调直接丢弃，绝不误动当前 socket。
    socket.onopen = () => {
      if (this.socket !== socket) return;
      this.socketOpen = true;
      this.reconnectAttempts = 0;
      this.sendSubscribeAll();
      this.startHeartbeat();
    };
    socket.onmessage = (data) => {
      if (this.socket === socket) this.handleMessage(data);
    };
    socket.onclose = () => {
      if (this.socket === socket) this.handleClose();
    };
  }

  private handleClose(): void {
    this.socketOpen = false;
    this.socket = undefined;
    this.stopHeartbeat();
    // 有订阅者仍在 = 意外断线或断线期间来了新订阅 → 退避重连；无订阅者 = 我方主动关，收手。
    if (this.hasActiveSubscriptions()) this.scheduleReconnect();
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer !== undefined) return;
    const delay = Math.min(this.reconnectBaseMs * 2 ** this.reconnectAttempts, this.reconnectMaxMs);
    this.reconnectAttempts += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined;
      if (this.hasActiveSubscriptions()) this.connect();
    }, delay);
  }

  private teardownSocket(): void {
    this.stopHeartbeat();
    if (this.reconnectTimer !== undefined) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = undefined;
    }
    this.socketOpen = false;
    // 先摘引用再 close()：迟到的 onclose 经身份守卫失效；期间来的新订阅可干净新建连接。
    const socket = this.socket;
    this.socket = undefined;
    socket?.close();
  }

  // —— 帧收发 ——

  /** 连上 / 重连后：把当前全部 token 一次性重订（带 initial_dump 拿快照）。 */
  private sendSubscribeAll(): void {
    const assets = this.subscribedAssets();
    if (assets.length === 0) return;
    this.send({ assets_ids: assets, type: "market", initial_dump: true });
  }

  private send(message: unknown): void {
    this.socket?.send(JSON.stringify(message));
  }

  private handleMessage(data: string): void {
    if (data === "PONG") return;
    let payload: unknown;
    try {
      payload = JSON.parse(data);
    } catch {
      return; // 非 JSON（含意外文本）→ 丢弃，不崩。
    }
    for (const observation of decodeMarketMessage(payload)) {
      const handlers = this.channels.get(observation.assetId);
      if (handlers === undefined) continue;
      for (const handler of [...handlers]) handler(observation); // 快照后 fan-out，容忍回调内退订。
    }
    // 盘口解码是第二遍扫帧——无盘口订阅者时（常态：只有卡片/头条在跑实时价）直接跳过，不白算。
    if (this.bookChannels.size === 0) return;
    for (const event of decodeBookMessage(payload)) {
      const handlers = this.bookChannels.get(event.assetId);
      if (handlers === undefined) continue;
      for (const handler of [...handlers]) handler(event);
    }
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      if (this.socketOpen) this.socket?.send(PING);
    }, this.heartbeatMs);
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer !== undefined) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = undefined;
    }
  }
}
