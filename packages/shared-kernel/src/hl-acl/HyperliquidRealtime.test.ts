import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { NetworkConfig } from "../network/NetworkConfig";
import { createHyperliquidRealtime } from "./HyperliquidRealtime";

/** 记录每次构造的最小 WebSocket 替身：只关心「建了几条、哪条被 close」。 */
class RecordingWebSocket extends EventTarget {
  static readonly instances: RecordingWebSocket[] = [];
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;

  readyState = RecordingWebSocket.CONNECTING;
  binaryType = "blob";
  readonly url: string;
  closed = false;

  constructor(url: string | URL) {
    super();
    this.url = String(url);
    RecordingWebSocket.instances.push(this);
  }

  close(): void {
    this.closed = true;
    this.readyState = RecordingWebSocket.CLOSED;
  }

  /** 模拟握手完成。 */
  accept(): void {
    this.readyState = RecordingWebSocket.OPEN;
    this.dispatchEvent(new Event("open"));
  }

  /** 模拟服务端 / 网络把连接断掉。 */
  drop(): void {
    this.readyState = RecordingWebSocket.CLOSED;
    this.dispatchEvent(new CloseEvent("close", { code: 1006 }));
  }
}

function testnetConfig(): NetworkConfig {
  const config = new NetworkConfig(null);
  config.seedDefaultNetwork("testnet");
  return config;
}

describe("createHyperliquidRealtime", () => {
  beforeEach(() => {
    RecordingWebSocket.instances.length = 0;
    vi.useFakeTimers();
    vi.stubGlobal("WebSocket", RecordingWebSocket);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("一个 realtime 只开一条 HL WS", async () => {
    const { close } = createHyperliquidRealtime(testnetConfig());
    // rews 在构造后的异步循环里才 new WebSocket
    await vi.advanceTimersByTimeAsync(0);

    expect(RecordingWebSocket.instances.map((socket) => socket.url)).toEqual([
      "wss://api.hyperliquid-testnet.xyz/ws",
    ]);
    close();
  });

  it("close 永久关闭底层 WS，之后不再重连新建连接", async () => {
    const { close } = createHyperliquidRealtime(testnetConfig());
    await vi.advanceTimersByTimeAsync(0);

    close();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(RecordingWebSocket.instances).toHaveLength(1);
    expect(RecordingWebSocket.instances[0]?.closed).toBe(true);
  });

  it("connection 跟随底层 rews socket：open 即 online，失联超宽限期变 offline，重连回 online", async () => {
    const { connection, close } = createHyperliquidRealtime(testnetConfig());
    await vi.advanceTimersByTimeAsync(0);
    expect(connection.getSnapshot()).toBe("reconnecting");

    RecordingWebSocket.instances[0]?.accept();
    expect(connection.getSnapshot()).toBe("online");

    RecordingWebSocket.instances[0]?.drop();
    // rews 在 lifecycle promise settle 后才派发自己的 close
    await vi.advanceTimersByTimeAsync(0);
    expect(connection.getSnapshot()).toBe("reconnecting");
    await vi.advanceTimersByTimeAsync(3_000);
    expect(connection.getSnapshot()).toBe("offline");

    // rews 退避后新建的那条 socket 握手成功
    await vi.advanceTimersByTimeAsync(10_000);
    RecordingWebSocket.instances.at(-1)?.accept();
    expect(connection.getSnapshot()).toBe("online");
    close();
  });

  it("onlineSignal 报离线立即 offline；新 runtime（HMR / 切网络重建）绑新 socket，旧 runtime close 后解绑", async () => {
    let online = true;
    const listeners = new Set<() => void>();
    const onlineSignal = {
      getSnapshot: () => online,
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    };
    const first = createHyperliquidRealtime(testnetConfig(), { onlineSignal });
    await vi.advanceTimersByTimeAsync(0);
    RecordingWebSocket.instances[0]?.accept();
    expect(first.connection.getSnapshot()).toBe("online");

    first.close();
    expect(listeners.size).toBe(0);

    const second = createHyperliquidRealtime(testnetConfig(), { onlineSignal });
    await vi.advanceTimersByTimeAsync(0);
    RecordingWebSocket.instances.at(-1)?.accept();
    expect(second.connection.getSnapshot()).toBe("online");

    online = false;
    listeners.forEach((listener) => listener());
    expect(second.connection.getSnapshot()).toBe("offline");
    second.close();
  });
});
