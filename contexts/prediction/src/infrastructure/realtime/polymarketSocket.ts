/**
 * polymarketSocket — 本 context 各条 WS transport 与浏览器 `WebSocket` 之间的最小可测缝（ADR-0065 决策 3）。
 *
 * transport **不直接 `new WebSocket()`**——注入 `PolymarketSocketFactory`，测试塞 fake socket（对照
 * shared-kernel `FakeSubscriptionClient`：伪装底层 client、跑真 transport refcount）。生产工厂在此适配
 * 浏览器 `WebSocket`，把 `MessageEvent.data` 拆成 string 交回。React-free（infrastructure 层）。
 *
 * **协议无关**：这层只有 `send/close/on*`，不认识任何一条频道的报文形状 ⇒ CLOB market channel 与 RTDS
 * 行情频道两条 transport 共用它（ADR-0065 Addendum 9 A-9.1：两条 transport 不抽公共基类，
 * **唯一真正复用的就是这个 socket 缝**）。各频道的 URL 常量归各自的 transport，不放这里。
 */

/** transport 依赖的 socket 子集（浏览器 `WebSocket` 的最小面）。 */
export interface PolymarketSocket {
  /** 发一帧文本（订阅 JSON / `"PING"`）。 */
  send(data: string): void;
  /** 主动关闭（末个订阅离场 / 卸载）。 */
  close(): void;
  onopen: (() => void) | null;
  /** 入站文本帧（已从 `MessageEvent` 取出 `.data`）。 */
  onmessage: ((data: string) => void) | null;
  onclose: (() => void) | null;
}

export type PolymarketSocketFactory = (url: string) => PolymarketSocket;

/** 生产工厂：适配浏览器 `WebSocket`（`MessageEvent.data` → string）。 */
export function createBrowserPolymarketSocket(url: string): PolymarketSocket {
  const ws = new WebSocket(url);
  const socket: PolymarketSocket = {
    send: (data) => ws.send(data),
    close: () => ws.close(),
    onopen: null,
    onmessage: null,
    onclose: null,
  };
  ws.onopen = () => socket.onopen?.();
  ws.onmessage = (event: MessageEvent) =>
    socket.onmessage?.(typeof event.data === "string" ? event.data : String(event.data));
  ws.onclose = () => socket.onclose?.();
  return socket;
}
