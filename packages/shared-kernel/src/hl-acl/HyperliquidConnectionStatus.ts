import type { Unsubscribe } from "./HyperliquidTransport";

/**
 * 壳内那条 HL WS 的连接态（SIGLA-1086）。
 *
 * - `online`：socket open 且宿主报在线；
 * - `reconnecting`：socket 未 open、仍在宽限期内（首连 / 秒级重连抖动）；
 * - `offline`：宿主报离线，或 socket 失联超过宽限期，或 rews 已永久终止。
 *
 * 只表达传输连通性，与 `/info` 限流（{@link InfoTransportHealth}）是两根独立的轴。
 */
export type HyperliquidConnectionStatus = "online" | "reconnecting" | "offline";

export interface HyperliquidConnectionStatusSource {
  readonly getSnapshot: () => HyperliquidConnectionStatus;
  readonly subscribe: (listener: () => void) => Unsubscribe;
}

/**
 * 宿主的网络在线信号。kernel 两壳共用、不碰 `navigator`：web 壳注入 window online/offline，
 * RN 壳可注入 NetInfo；不注入视为恒在线，只看 socket。
 */
export interface OnlineSignal {
  readonly getSnapshot: () => boolean;
  readonly subscribe: (listener: () => void) => Unsubscribe;
}

/** rews `ReconnectingWebSocket` 上本 store 依赖的那一小块。 */
export interface ConnectionSocket {
  readonly readyState: number;
  readonly terminationSignal: AbortSignal;
  addEventListener(
    type: "open" | "close",
    listener: () => void,
    options?: { signal?: AbortSignal },
  ): void;
  reconnect(): void;
}

/** 失联宽限期：吸收秒级重连抖动，避免指示在 offline 与 online 间闪（参见 SIGLA-954）。 */
export const HL_RECONNECT_GRACE_MS = 3_000;

const SOCKET_OPEN = 1;

export interface HyperliquidConnectionStatusStore extends HyperliquidConnectionStatusSource {
  readonly dispose: () => void;
}

interface CreateConnectionStatusOptions {
  readonly socket: ConnectionSocket;
  readonly onlineSignal?: OnlineSignal | undefined;
}

export function createHyperliquidConnectionStatus({
  socket,
  onlineSignal,
}: CreateConnectionStatusOptions): HyperliquidConnectionStatusStore {
  const listeners = new Set<() => void>();
  const lifetime = new AbortController();
  let graceTimer: ReturnType<typeof setTimeout> | undefined;
  let graceExpired = false;

  const isSocketOpen = () => socket.readyState === SOCKET_OPEN;
  const isHostOnline = () => onlineSignal?.getSnapshot() ?? true;

  const derive = (): HyperliquidConnectionStatus => {
    if (!isHostOnline()) return "offline";
    if (isSocketOpen()) return "online";
    if (graceExpired || socket.terminationSignal.aborted) return "offline";
    return "reconnecting";
  };

  let snapshot = derive();

  const sync = () => {
    if (lifetime.signal.aborted) return;
    const next = derive();
    if (next === snapshot) return;
    snapshot = next;
    for (const listener of listeners) listener();
  };

  // 宽限期从首次失联算起：失联期间 rews 每次失败的 close 不重新计时。
  const armGrace = () => {
    if (graceTimer !== undefined || graceExpired) return;
    graceTimer = setTimeout(() => {
      graceTimer = undefined;
      graceExpired = true;
      sync();
    }, HL_RECONNECT_GRACE_MS);
  };

  const resetGrace = () => {
    clearTimeout(graceTimer);
    graceTimer = undefined;
    graceExpired = false;
  };

  socket.addEventListener(
    "open",
    () => {
      resetGrace();
      sync();
    },
    { signal: lifetime.signal },
  );
  socket.addEventListener(
    "close",
    () => {
      armGrace();
      sync();
    },
    { signal: lifetime.signal },
  );
  socket.terminationSignal.addEventListener("abort", sync, { signal: lifetime.signal });

  const unsubscribeOnline = onlineSignal?.subscribe(() => {
    // 网络恢复时 rews 可能正睡在指数退避（最长 10s）里：催它立即重连，别让用户干等。
    if (isHostOnline() && !isSocketOpen()) socket.reconnect();
    sync();
  });

  if (!isSocketOpen()) armGrace();

  return {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispose: () => {
      lifetime.abort();
      clearTimeout(graceTimer);
      unsubscribeOnline?.();
      listeners.clear();
    },
  };
}
