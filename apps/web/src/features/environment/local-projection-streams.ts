import { useSyncExternalStore } from "react";

const channelName = "sigo:local-workbench-windows";
const lockPrefix = channelName + "/";
let singleWindow = true;
const listeners = new Set<() => void>();

export function localProjectionStreams() {
  return singleWindow;
}

export function subscribeProjectionStreams(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useLocalProjectionStreams() {
  return useSyncExternalStore(subscribeProjectionStreams, localProjectionStreams);
}

function publish(single: boolean) {
  if (singleWindow === single) return;
  singleWindow = single;
  for (const listener of listeners) listener();
}

function announce(channel: BroadcastChannel, leaving: string | null = null) {
  // oxlint-disable-next-line unicorn/require-post-message-target-origin -- BroadcastChannel 只在同源内广播，API 只接收消息一个参数。
  channel.postMessage(leaving);
}

/** 每个本机浏览器窗口持有一把标识存活期的锁。多窗口在 HTTP/1.1 同源连接池中给终端画面、控制及输入保留连接。 */
export function registerLocalWindow() {
  if (!navigator.locks || typeof BroadcastChannel === "undefined") return;
  const channel = new BroadcastChannel(channelName);
  let revision = 0;
  const watched = new Set<string>();
  let current: { lock: string; lifetime: AbortController } | undefined;
  async function refresh(leaving?: string) {
    const check = ++revision;
    const { held } = await navigator.locks.query();
    if (!current || check !== revision) return;
    const peers = (held ?? []).flatMap(({ name, mode }) =>
      mode === "exclusive" &&
      name?.startsWith(lockPrefix) &&
      name !== current?.lock &&
      name !== leaving
        ? [name]
        : [],
    );
    publish(peers.length === 0);
    // 浏览器直接关闭标签页时，离开广播可能还没送达。共享锁在对方的存活锁释放后才取得。
    for (const peer of peers) {
      if (watched.has(peer)) continue;
      watched.add(peer);
      void navigator.locks
        .request(peer, { mode: "shared", signal: current.lifetime.signal }, () => {})
        .then(
          () => refresh(),
          () => {},
        )
        .finally(() => watched.delete(peer));
    }
  }
  const check = () => void refresh();
  function start() {
    if (current) return;
    const lock = lockPrefix + crypto.randomUUID();
    const lifetime = new AbortController();
    current = { lock, lifetime };
    void navigator.locks
      .request(lock, async () => {
        if (lifetime.signal.aborted) return;
        announce(channel);
        check();
        await new Promise<void>((resolve) =>
          lifetime.signal.addEventListener("abort", () => resolve(), { once: true }),
        );
      })
      .then(() => {
        // 锁管理器已确认释放。路由卸载后原通道可能已经关闭。
        const notification = new BroadcastChannel(channelName);
        announce(notification);
        notification.close();
      });
  }
  function stop() {
    if (!current) return;
    const { lock, lifetime } = current;
    current = undefined;
    lifetime.abort();
    // 页面进后退缓存时，已释放的锁回调可被浏览器冻结，先让其他窗口排除这一次存活期。
    announce(channel, lock);
  }
  channel.addEventListener(
    "message",
    ({ data }) => void refresh(typeof data === "string" ? data : undefined),
  );
  window.addEventListener("focus", check);
  window.addEventListener("pageshow", start);
  window.addEventListener("pagehide", stop);
  start();
  return () => {
    stop();
    channel.close();
    window.removeEventListener("focus", check);
    window.removeEventListener("pageshow", start);
    window.removeEventListener("pagehide", stop);
    publish(true);
  };
}
