import type { WebSocketRoute } from "@playwright/test";

import type { WsFrame } from "./recordings";

/**
 * 记录每条 mock WebSocket 已订阅的 HL channel，并允许用例在首帧后主动推送更新。
 * 只按 channel 分发；coin / interval 的过滤仍由真实 HL SDK 完成。
 */
export function createWsFixtureBus() {
  const subscriptions = new Map<WebSocketRoute, Map<string, number>>();

  return {
    subscribe(socket: WebSocketRoute, type: string) {
      const channels = subscriptions.get(socket) ?? new Map<string, number>();
      channels.set(type, (channels.get(type) ?? 0) + 1);
      subscriptions.set(socket, channels);
    },
    unsubscribe(socket: WebSocketRoute, type: string) {
      const channels = subscriptions.get(socket);
      const count = channels?.get(type) ?? 0;
      if (count <= 1) channels?.delete(type);
      else channels?.set(type, count - 1);
    },
    emit(type: string, frame: WsFrame) {
      const payload = JSON.stringify(frame);
      for (const [socket, channels] of subscriptions) {
        if ((channels.get(type) ?? 0) > 0) socket.send(payload);
      }
    },
    subscriberCount(type: string): number {
      let count = 0;
      for (const channels of subscriptions.values()) {
        count += channels.get(type) ?? 0;
      }
      return count;
    },
  };
}
