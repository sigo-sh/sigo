import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { platformRuntime } from "../../boot/platformRuntime";
import {
  getNotificationToken,
  installNotificationHandler,
  nativePushEnabled,
  stopAccountNotifications,
} from "./nativeNotifications";
import { showBotThread } from "./visibleBotThread";
import { showDmConversation } from "./visibleDmConversation";

const mocks = vi.hoisted(() => ({
  permissions: vi.fn(),
  request: vi.fn(),
  token: vi.fn(),
  handler: vi.fn(),
  subscriptions: [] as { walletAddress: string; kind: string }[],
  unregister: vi.fn(),
}));
vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));
vi.mock("expo-constants", () => ({ default: { easConfig: { projectId: "test-project" } } }));
vi.mock("./notificationStorage", () => ({
  notificationInstallation: {
    remove: (predicate: (item: { walletAddress: string }) => boolean) => {
      mocks.subscriptions = mocks.subscriptions.filter((item) => !predicate(item));
      return Promise.resolve();
    },
    getSnapshot: () => ({ subscriptions: mocks.subscriptions }),
  },
}));
vi.mock("expo-notifications", () => ({
  AndroidImportance: { DEFAULT: 3 },
  getPermissionsAsync: mocks.permissions,
  requestPermissionsAsync: mocks.request,
  getExpoPushTokenAsync: mocks.token,
  setNotificationHandler: mocks.handler,
  setNotificationChannelAsync: vi.fn(),
  cancelAllScheduledNotificationsAsync: vi.fn(),
  dismissAllNotificationsAsync: vi.fn(),
  unregisterForNotificationsAsync: mocks.unregister,
}));
beforeEach(() => {
  vi.clearAllMocks();
  mocks.permissions.mockResolvedValue({ granted: false, canAskAgain: true });
  mocks.request.mockResolvedValue({ granted: false });
  mocks.token.mockResolvedValue({ data: "ExpoPushToken[test]" });
  mocks.subscriptions = [];
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});
describe("native notifications", () => {
  it("未配置平台开关时默认关闭，主网即使显式配置也关闭", () => {
    vi.spyOn(platformRuntime.network, "getCurrentNetwork").mockReturnValue("testnet");
    vi.stubEnv("EXPO_PUBLIC_FILL_NOTIFICATIONS_IOS", undefined);
    vi.stubEnv("EXPO_PUBLIC_FILL_NOTIFICATIONS_ANDROID", undefined);
    expect(nativePushEnabled()).toBe(false);
    vi.stubEnv("EXPO_PUBLIC_FILL_NOTIFICATIONS_IOS", "true");
    expect(nativePushEnabled()).toBe(true);
    vi.mocked(platformRuntime.network.getCurrentNetwork).mockReturnValue("mainnet");
    expect(nativePushEnabled()).toBe(false);
  });
  it("移除账户撤它的 fills 与 bot 两种订阅，保留其他账户；本机一条不剩才注销平台 token", async () => {
    mocks.subscriptions = [
      { walletAddress: "0xabc", kind: "fills" },
      { walletAddress: "0xabc", kind: "bot" },
      { walletAddress: "0xdef", kind: "bot" },
    ];
    await stopAccountNotifications("0xABC");
    expect(mocks.subscriptions).toEqual([{ walletAddress: "0xdef", kind: "bot" }]);
    expect(mocks.unregister).not.toHaveBeenCalled();
    await stopAccountNotifications("0xdef");
    expect(mocks.subscriptions).toEqual([]);
    expect(mocks.unregister).toHaveBeenCalledOnce();
  });
  it("恢复与 token 刷新不弹权限；只有显式开启才请求，拒绝不获取 token", async () => {
    await expect(getNotificationToken(false, "Fill notifications")).rejects.toMatchObject({
      kind: "permission",
    });
    expect(mocks.request).not.toHaveBeenCalled();
    await expect(getNotificationToken(true, "Fill notifications")).rejects.toMatchObject({
      kind: "permission",
    });
    expect(mocks.request).toHaveBeenCalledExactlyOnceWith({
      ios: { allowAlert: true, allowBadge: true, allowSound: true },
    });
    expect(mocks.token).not.toHaveBeenCalled();
  });
  it("已允许时获取 Expo project token，不重新请求权限", async () => {
    mocks.permissions.mockResolvedValue({ granted: true });
    expect(await getNotificationToken(false, "Fill notifications")).toBe("ExpoPushToken[test]");
    expect(mocks.token).toHaveBeenCalledExactlyOnceWith({ projectId: "test-project" });
    expect(mocks.request).not.toHaveBeenCalled();
  });
  it("前台：成交提醒不出系统横幅；bot 推送出横幅，正停在那条线程时静默（SIGLA-1663）", async () => {
    installNotificationHandler();
    const handler: unknown = mocks.handler.mock.calls[0]?.[0];
    if (
      typeof handler !== "object" ||
      handler === null ||
      !("handleNotification" in handler) ||
      typeof handler.handleNotification !== "function"
    )
      throw new Error("missing handler");
    const handle = handler.handleNotification as (notification: unknown) => Promise<unknown>;
    const withData = (data: unknown) => ({ request: { content: { data } } });
    const silent = {
      shouldShowBanner: false,
      shouldShowList: false,
      shouldPlaySound: false,
      shouldSetBadge: false,
    };
    const bot = { kind: "bot", v: 1, u: "user-1", bot: "bot-1", m: "msg-1", intentId: "run-1:0" };
    expect(await handle(withData({ kind: "fills", v: 1 }))).toEqual(silent);
    expect(await handle(withData(bot))).toEqual({
      ...silent,
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
    });
    const hide = showBotThread({ userId: "user-1", botId: "bot-1" });
    expect(await handle(withData(bot))).toEqual(silent);
    expect(await handle(withData({ ...bot, bot: "bot-2" }))).toMatchObject({
      shouldShowBanner: true,
    });
    hide();
    expect(await handle(withData(bot))).toMatchObject({ shouldShowBanner: true });
  });
  it("前台私信：出横幅出声；正停在该会话时静默；消息请求只进列表（SIGLA-2143）", async () => {
    installNotificationHandler();
    const handle = (
      mocks.handler.mock.calls[0]?.[0] as {
        handleNotification: (notification: unknown) => Promise<unknown>;
      }
    ).handleNotification;
    const withData = (data: unknown) => ({ request: { content: { data } } });
    const conversationId = "dm_" + "a".repeat(52);
    const dm = {
      kind: "dm",
      v: 1,
      u: "user-1",
      conversationId,
      intentId: `dm:${conversationId}:1`,
    };
    expect(await handle(withData(dm))).toEqual({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    });
    expect(await handle(withData({ ...dm, kind: "dm_request" }))).toEqual({
      shouldShowBanner: false,
      shouldShowList: true,
      shouldPlaySound: false,
      shouldSetBadge: false,
    });
    const hide = showDmConversation({ userId: "user-1", conversationId });
    expect(await handle(withData(dm))).toMatchObject({
      shouldShowBanner: false,
      shouldShowList: false,
    });
    expect(await handle(withData({ ...dm, u: "user-2" }))).toMatchObject({
      shouldShowBanner: true,
    });
    hide();
    expect(await handle(withData(dm))).toMatchObject({ shouldShowBanner: true });
  });
});
