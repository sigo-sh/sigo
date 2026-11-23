/**
 * isTransientSubscriptionFailure：订阅被拒收的错误二分——断线（换条连接再订就好）vs
 * 显式拒收 / 限额 / 永久断开 / 超时（重订只会刷同一个错）。
 *
 * 用 SDK 真 error 类 + 源码里的原文 message 造样本，SDK 升级改文案时这里先红。
 */
import { WebSocketRequestError } from "@nktkas/hyperliquid";
import { describe, expect, it } from "vitest";

import { isTransientSubscriptionFailure } from "./subscriptionFailure";

const request = { method: "subscribe", subscription: { type: "spotState" } };

describe("isTransientSubscriptionFailure", () => {
  it.each([
    "WebSocket connection closed",
    "WebSocket connection closed before the request was sent",
  ])("断线可重订：%s", (message) => {
    expect(isTransientSubscriptionFailure(new WebSocketRequestError(message, { request }))).toBe(
      true,
    );
  });

  it.each([
    "WebSocket connection permanently terminated",
    // 超时请求已发出，晚到的 ack 留下孤儿订阅，重订只会撞 "Already subscribed"。
    "Request timed out after 10000 ms",
    "Cannot track more than 15 total users.",
    "Cannot subscribe to more than 1000 channels.",
    "Subscription was aborted",
    'Error parsing JSON into valid websocket request: {"method":"subscribe"}',
  ])("显式拒收 / 限额 / 永久断开 / 超时不重订：%s", (message) => {
    expect(isTransientSubscriptionFailure(new WebSocketRequestError(message, { request }))).toBe(
      false,
    );
  });

  it("非 SDK 传输错误一律不重订（文案撞上也不算）", () => {
    expect(isTransientSubscriptionFailure(new Error("WebSocket connection closed"))).toBe(false);
    expect(isTransientSubscriptionFailure("WebSocket connection closed")).toBe(false);
    expect(isTransientSubscriptionFailure(undefined)).toBe(false);
  });
});
