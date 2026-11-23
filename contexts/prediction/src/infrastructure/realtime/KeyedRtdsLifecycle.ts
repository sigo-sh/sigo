/**
 * KeyedRtdsLifecycle — RTDS 的 context-private keyed socket 生命周期。
 *
 * 每个 key 独占一条 socket；同 key 订阅者只共享 refcount 与已解码帧。具体 key、订阅报文与 decoder
 * 仍由各 transport 注入，本层不认识 comments / crypto 等协议语义。
 */
import type { Unsubscribe } from "@sigla/shared-kernel";

import type { PolymarketSocket, PolymarketSocketFactory } from "./polymarketSocket";

export interface KeyedRtdsLifecycleOptions<Key, Frame> {
  readonly createSocket: PolymarketSocketFactory;
  readonly url: string;
  readonly channelKey: (key: Key) => string;
  readonly buildSubscribeMessage: (key: Key) => string;
  readonly decodeMessage: (data: string, key: Key) => Frame | null;
  readonly onSocketStateChange?: (key: Key, state: "open" | "closed") => void;
  readonly heartbeatMs: number;
  readonly reconnectBaseMs: number;
  readonly reconnectMaxMs: number;
}

interface KeyedChannel<Key, Frame> {
  readonly key: Key;
  readonly handlers: Set<(frame: Frame) => void>;
  socket: PolymarketSocket | undefined;
  socketOpen: boolean;
  generation: number;
  heartbeatTimer: ReturnType<typeof setInterval> | undefined;
  reconnectAttempts: number;
  reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  suspended: boolean;
}

export class KeyedRtdsLifecycle<Key, Frame> {
  private readonly options: KeyedRtdsLifecycleOptions<Key, Frame>;
  private readonly channels = new Map<string, KeyedChannel<Key, Frame>>();

  constructor(options: KeyedRtdsLifecycleOptions<Key, Frame>) {
    this.options = options;
  }

  subscribe(key: Key, handler: (frame: Frame) => void): Unsubscribe {
    const id = this.options.channelKey(key);
    let channel = this.channels.get(id);
    if (channel === undefined) {
      channel = {
        key,
        handlers: new Set(),
        socket: undefined,
        socketOpen: false,
        generation: 0,
        heartbeatTimer: undefined,
        reconnectAttempts: 0,
        reconnectTimer: undefined,
        suspended: false,
      };
      this.channels.set(id, channel);
    }
    channel.handlers.add(handler);
    this.ensureConnected(channel);

    let removed = false;
    return () => {
      if (removed) return;
      removed = true;
      const current = this.channels.get(id);
      if (current === undefined) return;
      current.handlers.delete(handler);
      if (current.handlers.size > 0) return;
      this.teardown(current);
      this.channels.delete(id);
    };
  }

  activeChannelCount(): number {
    return this.channels.size;
  }

  /** 协议帧 fail closed 后停掉该 key；直到末个 observer 离场才允许新挂载重建。 */
  suspend(key: Key): void {
    const channel = this.channels.get(this.options.channelKey(key));
    if (channel === undefined || channel.suspended) return;
    channel.suspended = true;
    this.teardown(channel);
  }

  private ensureConnected(channel: KeyedChannel<Key, Frame>): void {
    if (channel.suspended || channel.socket !== undefined || channel.reconnectTimer !== undefined) {
      return;
    }
    this.connect(channel);
  }

  private connect(channel: KeyedChannel<Key, Frame>): void {
    const socket = this.options.createSocket(this.options.url);
    const generation = channel.generation + 1;
    channel.generation = generation;
    channel.socket = socket;

    socket.onopen = () => {
      if (!this.isCurrent(channel, socket, generation)) return;
      channel.socketOpen = true;
      channel.reconnectAttempts = 0;
      socket.send(this.options.buildSubscribeMessage(channel.key));
      this.options.onSocketStateChange?.(channel.key, "open");
      this.startHeartbeat(channel);
    };
    socket.onmessage = (data) => {
      if (!this.isCurrent(channel, socket, generation)) return;
      const frame = this.options.decodeMessage(data, channel.key);
      if (frame === null) return;
      for (const currentHandler of [...channel.handlers]) currentHandler(frame);
    };
    socket.onclose = () => {
      if (!this.isCurrent(channel, socket, generation)) return;
      channel.socketOpen = false;
      channel.socket = undefined;
      channel.generation += 1;
      this.stopHeartbeat(channel);
      this.options.onSocketStateChange?.(channel.key, "closed");
      if (channel.handlers.size > 0 && !channel.suspended) this.scheduleReconnect(channel);
    };
  }

  private scheduleReconnect(channel: KeyedChannel<Key, Frame>): void {
    if (channel.reconnectTimer !== undefined) return;
    const delay = Math.min(
      this.options.reconnectBaseMs * 2 ** channel.reconnectAttempts,
      this.options.reconnectMaxMs,
    );
    channel.reconnectAttempts += 1;
    channel.reconnectTimer = setTimeout(() => {
      channel.reconnectTimer = undefined;
      if (channel.handlers.size > 0 && !channel.suspended) this.ensureConnected(channel);
    }, delay);
  }

  private teardown(channel: KeyedChannel<Key, Frame>): void {
    this.stopHeartbeat(channel);
    if (channel.reconnectTimer !== undefined) {
      clearTimeout(channel.reconnectTimer);
      channel.reconnectTimer = undefined;
    }
    channel.socketOpen = false;
    channel.generation += 1;
    const socket = channel.socket;
    channel.socket = undefined;
    socket?.close();
  }

  private startHeartbeat(channel: KeyedChannel<Key, Frame>): void {
    this.stopHeartbeat(channel);
    channel.heartbeatTimer = setInterval(() => {
      if (channel.socketOpen) channel.socket?.send("PING");
    }, this.options.heartbeatMs);
  }

  private stopHeartbeat(channel: KeyedChannel<Key, Frame>): void {
    if (channel.heartbeatTimer === undefined) return;
    clearInterval(channel.heartbeatTimer);
    channel.heartbeatTimer = undefined;
  }

  private isCurrent(
    channel: KeyedChannel<Key, Frame>,
    socket: PolymarketSocket,
    generation: number,
  ): boolean {
    return channel.socket === socket && channel.generation === generation;
  }
}
