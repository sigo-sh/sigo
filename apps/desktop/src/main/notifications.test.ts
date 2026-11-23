import { describe, expect, it } from "vitest";

import {
  parseBadgeCount,
  parseNotificationId,
  parseNotificationRequest,
  shouldShowNotification,
} from "./notifications";

describe("parseNotificationRequest", () => {
  const request = { title: "New fill", body: "New fill in ETH", route: "/trade/ETH" };

  it("合法请求原样通过；HIP-3 / spot pair 的 `:` `/` 保留", () => {
    expect(parseNotificationRequest(request)).toEqual(request);
    for (const route of [
      "/trade/xyz:TSLA",
      "/trade/PURR/USDC",
      "/trade/@107",
      "/trade/%23123",
      "/bot/b_01HZX",
    ])
      expect(parseNotificationRequest({ ...request, route })?.route).toBe(route);
  });

  it("route 不是本 origin 内的绝对路径就丢弃", () => {
    for (const route of [
      "trade/ETH",
      "//evil.example/trade",
      "/\\evil.example",
      "https://evil.example/",
      "/trade/ETH\nx",
      "/trade/ ETH",
      `/${"a".repeat(600)}`,
    ])
      expect(parseNotificationRequest({ ...request, route })).toBeNull();
  });

  it("形状不对就丢弃：非对象 / 空标题 / 非字符串字段", () => {
    for (const raw of [null, "x", 1, { ...request, title: " " }, { ...request, body: 1 }, {}])
      expect(parseNotificationRequest(raw)).toBeNull();
  });

  it("超长文案截断而不是整条丢", () => {
    const parsed = parseNotificationRequest({
      ...request,
      title: "t".repeat(500),
      body: "b".repeat(2000),
    });
    expect(parsed?.title).toHaveLength(128);
    expect(parsed?.body).toHaveLength(512);
  });
});

describe("shouldShowNotification", () => {
  const window = (focused: boolean, minimized = false, visible = true) => ({
    isFocused: () => focused,
    isMinimized: () => minimized,
    isVisible: () => visible,
  });

  it("聚焦时不弹，失焦时弹", () => {
    expect(shouldShowNotification(window(true))).toBe(false);
    expect(shouldShowNotification(window(false))).toBe(true);
  });

  it("最小化 / 隐藏的窗口即使报聚焦也弹", () => {
    expect(shouldShowNotification(window(true, true))).toBe(true);
    expect(shouldShowNotification(window(true, false, false))).toBe(true);
  });
});

describe("私信通知的 id / 声音 / 角标（SIGLA-2143）", () => {
  const request = { title: "@alice", body: "gm", route: "/messages/u1" };
  const conversationId = "dm_" + "a".repeat(52);

  it("id 与 silent 合法即透传，形状不对整条丢弃", () => {
    expect(parseNotificationRequest({ ...request, id: conversationId, silent: false })).toEqual({
      ...request,
      id: conversationId,
      silent: false,
    });
    expect(parseNotificationRequest({ ...request, id: "a b" })).toBeNull();
    expect(parseNotificationRequest({ ...request, id: 1 })).toBeNull();
    expect(parseNotificationRequest({ ...request, silent: "no" })).toBeNull();
  });

  it("撤销 id 只认不透明 ID；角标只认非负整数并封顶", () => {
    expect(parseNotificationId(conversationId)).toBe(conversationId);
    expect(parseNotificationId("../x")).toBeNull();
    expect(parseNotificationId(42)).toBeNull();
    expect(parseBadgeCount(3)).toBe(3);
    expect(parseBadgeCount(0)).toBe(0);
    expect(parseBadgeCount(123_456)).toBe(9999);
    expect(parseBadgeCount(-1)).toBeNull();
    expect(parseBadgeCount(1.5)).toBeNull();
    expect(parseBadgeCount("2")).toBeNull();
  });
});
