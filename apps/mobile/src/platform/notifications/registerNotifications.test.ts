import { HTTPError } from "ky";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { NotificationInstallation } from "./installation";
import { openPushSubscription, pruneInactiveSubscriptions } from "./registerNotifications";

const mocks = vi.hoisted(() => ({
  credential: vi.fn(),
  settle: vi.fn(),
  open: vi.fn(),
  updateDevice: vi.fn(),
  status: vi.fn(),
  revoke: vi.fn(),
  installation: undefined as unknown as NotificationInstallation,
}));
vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));
vi.mock("../users/loginInstallation", () => ({ ensureLoginDevice: async () => undefined }));
vi.mock("../users/userSessionAccess", () => ({
  readUserSessionCredential: mocks.credential,
  settleRejectedUserSession: mocks.settle,
}));
vi.mock("./nativeNotifications", () => ({
  nativePushEnabled: () => true,
  getNotificationToken: () => Promise.resolve("ExpoPushToken[now]"),
  stopPushSubscriptions: (predicate: (item: { subscriptionId: string }) => boolean) =>
    mocks.installation.remove(predicate),
}));
vi.mock("./notificationApi", () => ({
  notificationApi: {
    open: mocks.open,
    updateDevice: mocks.updateDevice,
    status: mocks.status,
    revoke: mocks.revoke,
  },
}));
vi.mock("./notificationStorage", () => ({
  get notificationInstallation() {
    return mocks.installation;
  },
}));

const session = {
  status: "ready",
  apiOrigin: "https://api.testnet.sigla.pro",
  walletAddress: "0xABCDEF0000000000000000000000000000000001",
  userId: "user-1",
  sessionPresent: true,
  revision: 1,
  walletEpoch: 1,
} as unknown as Parameters<typeof openPushSubscription>[0];

function memory() {
  let value: string | null = null;
  return new NotificationInstallation({
    read: async () => value,
    write: async (next) => {
      value = next;
    },
    installationId: async () => "install-1",
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.installation = memory();
  mocks.credential.mockResolvedValue({ kind: "ok", accessToken: "session-token" });
});

describe("用 users 会话开通推送", () => {
  it("会话只用于开通请求，管理凭据存进本机订阅", async () => {
    mocks.open.mockResolvedValue({
      subscriptionId: "11111111-1111-4111-8111-111111111111",
      kind: "bot",
      managementSecret: "a".repeat(64),
    });
    await openPushSubscription(session, "bot", "en-US", "Bot notifications");
    expect(mocks.open).toHaveBeenCalledExactlyOnceWith(
      "https://api.testnet.sigla.pro",
      "session-token",
      {
        installationId: "install-1",
        token: "ExpoPushToken[now]",
        locale: "en-US",
        platform: "ios",
        kind: "bot",
      },
    );
    expect(mocks.installation.getSnapshot().subscriptions).toEqual([
      expect.objectContaining({
        kind: "bot",
        userId: "user-1",
        walletAddress: "0xabcdef0000000000000000000000000000000001",
        managementSecret: "a".repeat(64),
      }),
    ]);
    expect(JSON.stringify(mocks.installation.getSnapshot())).not.toContain("session-token");
  });

  it("server 拒绝会话（401）⇒ 只结束这条会话，本机不留订阅", async () => {
    mocks.open.mockRejectedValue(
      new HTTPError(
        new Response(null, { status: 401 }),
        new Request("https://api.testnet.sigla.pro"),
        {} as never,
      ),
    );
    await expect(
      openPushSubscription(session, "fills", "en-US", "Fill notifications"),
    ).rejects.toMatchObject({ kind: "session" });
    expect(mocks.settle).toHaveBeenCalledExactlyOnceWith(session);
    expect(mocks.installation.getSnapshot().subscriptions).toEqual([]);
  });

  it("意图已过期（切了身份）⇒ 不发请求、不动会话", async () => {
    mocks.credential.mockResolvedValue({ kind: "stale" });
    await expect(
      openPushSubscription(session, "fills", "en-US", "Fill notifications"),
    ).rejects.toThrow("notification-account-changed");
    expect(mocks.open).not.toHaveBeenCalled();
    expect(mocks.settle).not.toHaveBeenCalled();
  });
});

describe("失效订阅清理", () => {
  it("server 说已失效 / 已不存在的那几条本机停用并撤订，仍有效的保留", async () => {
    const base = {
      kind: "fills" as const,
      apiOrigin: "https://api.testnet.sigla.pro",
      managementSecret: "a".repeat(64),
      token: "ExpoPushToken[now]",
      locale: "en-US",
    };
    const ids = ["1", "2", "3"].map((n) => `${n.repeat(8)}-1111-4111-8111-111111111111`);
    for (const [index, id] of ids.entries())
      await mocks.installation.add({
        ...base,
        subscriptionId: id,
        userId: `user-${String(index)}`,
        walletAddress: `0x${String(index).repeat(40)}`,
      });
    mocks.status.mockImplementation((item: { subscriptionId: string }) => {
      if (item.subscriptionId === ids[0]) return Promise.resolve({ active: false });
      if (item.subscriptionId === ids[1])
        return Promise.reject(
          new HTTPError(
            new Response(null, { status: 404 }),
            new Request("https://api.testnet.sigla.pro"),
            {} as never,
          ),
        );
      return Promise.resolve({ active: true });
    });
    mocks.revoke.mockResolvedValue(undefined);
    await pruneInactiveSubscriptions();
    expect(
      mocks.installation.getSnapshot().subscriptions.map((item) => item.subscriptionId),
    ).toEqual([ids[2]]);
    expect(mocks.revoke).toHaveBeenCalledTimes(2);
  });
});
