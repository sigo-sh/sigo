// 私信推送 payload 白名单与后台 task 解包（SIGLA-2143）。
import { describe, expect, it, vi } from "vitest";

import { dmTaskData } from "./dmBackgroundTask";
import { readDmNotice, readDmReadSync } from "./notificationPayload";

vi.mock("expo-notifications", () => ({
  registerTaskAsync: vi.fn(() => Promise.resolve()),
  dismissNotificationAsync: vi.fn(),
  getPresentedNotificationsAsync: vi.fn(() => Promise.resolve([])),
  setBadgeCountAsync: vi.fn(() => Promise.resolve(true)),
}));
vi.mock("expo-task-manager", () => ({ defineTask: vi.fn() }));
vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));

const conversationId = "dm_" + "b".repeat(52);
const sync = { v: 1, kind: "dm_read", u: "user-1", c: [conversationId], badge: 2 };

describe("readDmNotice", () => {
  it("只取路由用的不透明 ID；会话 ID 形状不对就不认", () => {
    expect(
      readDmNotice({
        v: 1,
        kind: "dm",
        u: "user-1",
        conversationId,
        peer: "peer-1",
        intentId: `dm:${conversationId}:3`,
        body: "secret",
      }),
    ).toEqual({
      kind: "dm",
      notificationId: `dm:${conversationId}:3`,
      userId: "user-1",
      conversationId,
      peerId: "peer-1",
    });
    expect(
      readDmNotice({ v: 1, kind: "dm", u: "user-1", conversationId: "group_x", intentId: "i" }),
    ).toBeNull();
    expect(
      readDmNotice({ v: 1, kind: "bot", u: "user-1", conversationId, intentId: "i" }),
    ).toBeNull();
  });
});

describe("readDmReadSync", () => {
  it("校验会话 ID 与角标；超过 30 个会话不认", () => {
    expect(readDmReadSync(sync)).toEqual({
      userId: "user-1",
      conversationIds: [conversationId],
      badge: 2,
    });
    expect(readDmReadSync({ ...sync, badge: -1 })).toBeNull();
    expect(readDmReadSync({ ...sync, c: ["nope"] })).toBeNull();
    expect(
      readDmReadSync({ ...sync, c: Array.from({ length: 31 }, () => conversationId) }),
    ).toBeNull();
  });
});

describe("dmTaskData：后台 task 入参按平台解包", () => {
  it("Android dataString / iOS body / 平铺 data 都认；认不出 → null", () => {
    expect(dmTaskData({ data: { dataString: JSON.stringify(sync) } })).toEqual(sync);
    expect(dmTaskData({ data: { body: sync }, aps: {} })).toEqual(sync);
    expect(dmTaskData({ data: { body: JSON.stringify(sync) } })).toEqual(sync);
    expect(dmTaskData({ data: sync })).toEqual(sync);
    expect(dmTaskData({ data: { dataString: "{" } })).toBeNull();
    expect(dmTaskData(null)).toBeNull();
  });
});
