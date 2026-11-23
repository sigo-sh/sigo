import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createHyperliquidConnectionStatus,
  HL_RECONNECT_GRACE_MS,
  type ConnectionSocket,
  type OnlineSignal,
} from "./HyperliquidConnectionStatus";

const OPEN = 1;
const CONNECTING = 0;

/** rews 外形的最小替身：readyState + open/close 事件 + terminationSignal + reconnect。 */
class FakeSocket extends EventTarget implements ConnectionSocket {
  readyState = CONNECTING;
  readonly reconnect = vi.fn();
  private readonly termination = new AbortController();

  get terminationSignal(): AbortSignal {
    return this.termination.signal;
  }

  open(): void {
    this.readyState = OPEN;
    this.dispatchEvent(new Event("open"));
  }

  drop(): void {
    this.readyState = CONNECTING;
    this.dispatchEvent(new Event("close"));
  }

  terminate(): void {
    this.readyState = 3;
    this.termination.abort();
    this.dispatchEvent(new Event("close"));
  }
}

function createOnlineSignal(initial = true) {
  let online = initial;
  const listeners = new Set<() => void>();
  const signal: OnlineSignal = {
    getSnapshot: () => online,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  return {
    signal,
    listeners,
    set(next: boolean) {
      online = next;
      for (const listener of listeners) listener();
    },
  };
}

describe("createHyperliquidConnectionStatus", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("首次建连宽限期内为 reconnecting，open 后转 online", () => {
    const socket = new FakeSocket();
    const status = createHyperliquidConnectionStatus({ socket });

    expect(status.getSnapshot()).toBe("reconnecting");
    socket.open();
    expect(status.getSnapshot()).toBe("online");
  });

  it("socket 被关、浏览器仍在线：先 reconnecting，超宽限期变 offline，重新 open 回 online", () => {
    const socket = new FakeSocket();
    const status = createHyperliquidConnectionStatus({ socket });
    socket.open();

    socket.drop();
    expect(status.getSnapshot()).toBe("reconnecting");
    vi.advanceTimersByTime(HL_RECONNECT_GRACE_MS - 1);
    expect(status.getSnapshot()).toBe("reconnecting");
    vi.advanceTimersByTime(1);
    expect(status.getSnapshot()).toBe("offline");

    socket.open();
    expect(status.getSnapshot()).toBe("online");
  });

  it("宽限期内秒级重连抖动不进 offline；宽限期从首次失联算起，连败的 close 不续命", () => {
    const socket = new FakeSocket();
    const status = createHyperliquidConnectionStatus({ socket });
    socket.open();
    const seen: string[] = [];
    status.subscribe(() => seen.push(status.getSnapshot()));

    socket.drop();
    vi.advanceTimersByTime(1_000);
    socket.open();
    vi.advanceTimersByTime(HL_RECONNECT_GRACE_MS * 2);
    expect(seen).toEqual(["reconnecting", "online"]);

    socket.drop();
    vi.advanceTimersByTime(2_000);
    socket.drop();
    vi.advanceTimersByTime(HL_RECONNECT_GRACE_MS - 2_000);
    expect(status.getSnapshot()).toBe("offline");
  });

  it("浏览器离线立即 offline（即便 socket 仍报 open），恢复在线且 socket open 回 online", () => {
    const socket = new FakeSocket();
    const online = createOnlineSignal();
    const status = createHyperliquidConnectionStatus({ socket, onlineSignal: online.signal });
    socket.open();

    online.set(false);
    expect(status.getSnapshot()).toBe("offline");

    online.set(true);
    expect(status.getSnapshot()).toBe("online");
  });

  it("浏览器恢复在线时 socket 未连上：保持 offline 直到 open，并催 rews 跳过退避立即重连", () => {
    const socket = new FakeSocket();
    const online = createOnlineSignal();
    const status = createHyperliquidConnectionStatus({ socket, onlineSignal: online.signal });
    socket.open();

    online.set(false);
    socket.drop();
    vi.advanceTimersByTime(HL_RECONNECT_GRACE_MS * 2);
    expect(socket.reconnect).not.toHaveBeenCalled();

    online.set(true);
    expect(socket.reconnect).toHaveBeenCalledTimes(1);
    expect(status.getSnapshot()).toBe("offline");

    socket.open();
    expect(status.getSnapshot()).toBe("online");
  });

  it("初始即离线：直接 offline", () => {
    const socket = new FakeSocket();
    const online = createOnlineSignal(false);
    const status = createHyperliquidConnectionStatus({ socket, onlineSignal: online.signal });

    expect(status.getSnapshot()).toBe("offline");
  });

  it("rews 永久终止（重连上限 / 被关）立即 offline，不等宽限期", () => {
    const socket = new FakeSocket();
    const status = createHyperliquidConnectionStatus({ socket });
    socket.open();

    socket.terminate();
    expect(status.getSnapshot()).toBe("offline");
  });

  it("状态不变时不通知订阅者", () => {
    const socket = new FakeSocket();
    const online = createOnlineSignal();
    const status = createHyperliquidConnectionStatus({ socket, onlineSignal: online.signal });
    socket.open();
    const listener = vi.fn();
    status.subscribe(listener);

    online.set(true);
    socket.open();
    expect(listener).not.toHaveBeenCalled();
  });

  it("dispose 解绑 socket / onlineSignal / 计时器，之后不再变化", () => {
    const socket = new FakeSocket();
    const online = createOnlineSignal();
    const status = createHyperliquidConnectionStatus({ socket, onlineSignal: online.signal });
    socket.open();
    socket.drop();
    const listener = vi.fn();
    status.subscribe(listener);

    status.dispose();
    expect(online.listeners.size).toBe(0);
    vi.advanceTimersByTime(HL_RECONNECT_GRACE_MS * 2);
    socket.open();
    online.set(false);
    expect(listener).not.toHaveBeenCalled();
    expect(status.getSnapshot()).toBe("reconnecting");
  });
});
