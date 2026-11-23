import { describe, expect, it } from "vitest";

import { NotificationInstallation, type PushSubscriptionRecord } from "./installation";
import { readBotNotice, readFillNotice } from "./notificationPayload";

const INSTALLATION = "22222222-2222-4222-8222-222222222222";
const ALICE = "0x1111111111111111111111111111111111111111";
const BOB = "0x2222222222222222222222222222222222222222";
function subscription(overrides: Partial<PushSubscriptionRecord> = {}): PushSubscriptionRecord {
  return {
    subscriptionId: "11111111-1111-4111-8111-111111111111",
    kind: "fills",
    userId: "user-alice",
    walletAddress: ALICE,
    apiOrigin: "https://api.testnet.sigla.pro",
    managementSecret: "a".repeat(64),
    token: "ExpoPushToken[test]",
    locale: "en-US",
    ...overrides,
  };
}
const bob = subscription({
  subscriptionId: "33333333-3333-4333-8333-333333333333",
  userId: "user-bob",
  walletAddress: BOB,
  managementSecret: "b".repeat(64),
});
function storage(installationId = INSTALLATION) {
  let value: string | null = null;
  return {
    read: async () => value,
    write: async (next: string) => {
      value = next;
    },
    installationId: async () => installationId,
  };
}

describe("notification installation", () => {
  it("一台设备同时持有多个账户的订阅，凭据跨重启保留", async () => {
    const disk = storage();
    const store = new NotificationInstallation(disk);
    await store.add(subscription());
    await store.add(bob);
    await store.add(
      subscription({ subscriptionId: "44444444-4444-4444-8444-444444444444", kind: "bot" }),
    );
    const restarted = new NotificationInstallation(disk);
    await restarted.load();
    expect(
      restarted.getSnapshot().subscriptions.map((item) => [item.walletAddress, item.kind]),
    ).toEqual([
      [ALICE, "fills"],
      [BOB, "fills"],
      [ALICE, "bot"],
    ]);
  });

  it("同槽位换发：新凭据替换旧的，旧的进撤订队列", async () => {
    const store = new NotificationInstallation(storage());
    await store.add(subscription());
    const next = subscription({
      subscriptionId: "55555555-5555-4555-8555-555555555555",
      managementSecret: "c".repeat(64),
    });
    await store.add(next);
    expect(store.getSnapshot().subscriptions).toEqual([next]);
    expect(store.getSnapshot().revocations.map((item) => item.subscriptionId)).toEqual([
      subscription().subscriptionId,
    ]);
  });

  it("移除某个账户只撤它的订阅，先落盘撤订任务再联网", async () => {
    const disk = storage();
    const store = new NotificationInstallation(disk);
    await store.add(subscription());
    await store.add(bob);
    expect(await store.remove((item) => item.walletAddress === ALICE)).toBe(1);
    const restarted = new NotificationInstallation(disk);
    await restarted.load();
    expect(restarted.getSnapshot().subscriptions).toEqual([bob]);
    expect(restarted.getSnapshot().revocations).toEqual([
      {
        subscriptionId: subscription().subscriptionId,
        apiOrigin: subscription().apiOrigin,
        managementSecret: subscription().managementSecret,
      },
    ]);
    expect(await disk.read()).not.toContain(ALICE);
    await restarted.acknowledgeRevocation(subscription().subscriptionId);
    expect(restarted.getSnapshot().revocations).toEqual([]);
  });

  it("设备同步按 origin 更新全部订阅的 token / locale；server 不认的直接忘掉", async () => {
    const store = new NotificationInstallation(storage());
    await store.add(subscription());
    await store.add(bob);
    await store.deviceSynced(subscription().apiOrigin, "ExpoPushToken[new]", "zh-CN");
    expect(
      store
        .getSnapshot()
        .subscriptions.every(
          (item) => item.token === "ExpoPushToken[new]" && item.locale === "zh-CN",
        ),
    ).toBe(true);
    await store.forget(bob.subscriptionId);
    expect(store.getSnapshot().subscriptions.map((item) => item.walletAddress)).toEqual([ALICE]);
    expect(store.getSnapshot().revocations).toEqual([]);
  });

  it("重装（安装 ID 变了）不自动启用，旧订阅只排撤订；pilot 旧形状直接丢弃", async () => {
    const disk = storage();
    const store = new NotificationInstallation(disk);
    await store.add(subscription());
    const reinstalled = new NotificationInstallation({
      ...disk,
      installationId: async () => "new-installation",
    });
    await reinstalled.load();
    expect(reinstalled.getSnapshot().subscriptions).toEqual([]);
    expect(reinstalled.getSnapshot().revocations[0]?.subscriptionId).toBe(
      subscription().subscriptionId,
    );
    const legacy = storage();
    await legacy.write(
      JSON.stringify({ binding: { bindingId: "x" }, pending: null, revocations: [] }),
    );
    const migrated = new NotificationInstallation(legacy);
    await migrated.load();
    expect(migrated.getSnapshot()).toMatchObject({
      loaded: true,
      subscriptions: [],
      revocations: [],
    });
  });

  it("SecureStore 不可用不吞错，恢复后能重新加载", async () => {
    let locked = true;
    const disk = storage();
    const store = new NotificationInstallation({
      ...disk,
      read: async () => {
        if (locked) throw new Error("locked");
        return disk.read();
      },
    });
    await expect(store.load()).rejects.toThrow("locked");
    locked = false;
    await store.load();
    expect(store.getSnapshot().loaded).toBe(true);
  });
});

describe("notification payload boundary", () => {
  const raw = {
    kind: "fills",
    v: 1,
    u: "user-alice",
    coin: "xyz:BRK.B",
    intentId: "fills-abc",
    expiresAt: 2000,
    price: "999999",
    size: "100",
    side: "buy",
  };
  const subs = [subscription(), bob];
  it("只带定位字段，恶意金融数值无法进入读模型", () => {
    expect(readFillNotice(raw, subs, ALICE, 1000)).toEqual({
      coin: "xyz:BRK.B",
      userId: "user-alice",
      notificationId: "fills-abc",
      expiresAt: 2000,
    });
  });
  it("拒绝过期、非当前账户、本机没有订阅的账户", () => {
    expect(readFillNotice(raw, subs, ALICE, 2000)).toBeNull();
    // Bob 的提醒照常进系统通知栏，但不在 Alice 的界面上弹 toast / 跳转。
    expect(readFillNotice({ ...raw, u: "user-bob" }, subs, ALICE, 1000)).toBeNull();
    expect(readFillNotice({ ...raw, u: "user-carol" }, subs, ALICE, 1000)).toBeNull();
    expect(readFillNotice(raw, [], ALICE, 1000)).toBeNull();
    expect(readFillNotice({ ...raw, kind: "bot" }, subs, ALICE, 1000)).toBeNull();
  });
  it("接纳 PURR/USDC，拒绝路径注入", () => {
    expect(readFillNotice({ ...raw, coin: "PURR/USDC" }, subs, ALICE, 1000)?.coin).toBe(
      "PURR/USDC",
    );
    expect(readFillNotice({ ...raw, coin: "../../trade" }, subs, ALICE, 1000)).toBeNull();
  });
});

describe("bot notification payload boundary（SIGLA-1663）", () => {
  const raw = {
    kind: "bot",
    v: 1,
    u: "11111111-1111-4111-8111-111111111111",
    bot: "22222222-2222-4222-8222-222222222222",
    m: "33333333-3333-4333-8333-333333333333",
    intentId: "run-1:0",
    price: "999999",
    side: "buy",
  };
  it("只带路由 ID：混进来的金融字段不进读模型", () => {
    expect(readBotNotice(raw)).toEqual({
      notificationId: "run-1:0",
      userId: raw.u,
      botId: raw.bot,
      messageId: raw.m,
      to: null,
      desktopApproval: null,
      connection: null,
    });
  });
  it("所有者级系统通知没有 bot / m；只带其一或形状不对一律拒", () => {
    expect(readBotNotice({ kind: "bot", v: 1, u: raw.u, intentId: "owner:x:1" })).toEqual({
      notificationId: "owner:x:1",
      userId: raw.u,
      botId: null,
      messageId: null,
      to: null,
      desktopApproval: null,
      connection: null,
    });
    expect(readBotNotice({ ...raw, m: undefined })).toBeNull();
    expect(readBotNotice({ ...raw, bot: "../../trade" })).toBeNull();
    expect(readBotNotice({ ...raw, kind: "fills" })).toBeNull();
  });
  it("连接待重新授权（SIGLA-2393）：to = connection 且 c 是 UUID 才带出连接 id", () => {
    const owner = { kind: "bot", v: 1, u: raw.u, intentId: "owner:connection_needs_reauth:1" };
    const id = "0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0";
    expect(readBotNotice({ ...owner, to: "connection", c: id })).toMatchObject({
      connection: id,
      to: null,
    });
    expect(readBotNotice({ ...owner, to: "connection", c: "../x" })).toMatchObject({
      connection: null,
    });
    expect(readBotNotice({ ...owner, to: "delegation", c: id })).toMatchObject({
      connection: null,
    });
  });
  it("委托授权将到期：to = delegation 原样带出，别的 to 值丢掉", () => {
    const owner = { kind: "bot", v: 1, u: raw.u, intentId: "owner:delegation_expiring:1" };
    expect(readBotNotice({ ...owner, to: "delegation" })?.to).toBe("delegation");
    expect(readBotNotice({ ...owner, to: "../trade" })?.to).toBeNull();
  });
  it("桌面节点动作确认：to = desktop_approval + r 才带出 requestId；r 形状不对丢掉（SIGLA-2253）", () => {
    const owner = { kind: "bot", v: 1, u: raw.u, intentId: "desktop_confirmation:q-1" };
    expect(readBotNotice({ ...owner, to: "desktop_approval", r: "q-1" })?.desktopApproval).toBe(
      "q-1",
    );
    expect(
      readBotNotice({ ...owner, to: "desktop_approval", r: "../x" })?.desktopApproval,
    ).toBeNull();
    expect(readBotNotice({ ...owner, r: "q-1" })?.desktopApproval).toBeNull();
  });
});

describe("私信自动开通的「关过」记录（SIGLA-2143）", () => {
  it("dm / dm_request 订阅跨重启保留；手动关过 dm 的账户记下（跨重启），开回即清", async () => {
    const disk = storage();
    const store = new NotificationInstallation(disk);
    await store.add(subscription({ kind: "dm" }));
    await store.add(
      subscription({ subscriptionId: "55555555-5555-4555-8555-555555555555", kind: "dm_request" }),
    );
    await store.setDeclined(BOB.toUpperCase(), "dm", true);
    const restarted = new NotificationInstallation(disk);
    await restarted.load();
    expect(restarted.getSnapshot().subscriptions.map((item) => item.kind)).toEqual([
      "dm",
      "dm_request",
    ]);
    expect(restarted.getSnapshot().declined).toEqual([`${BOB}:dm`]);
    await restarted.setDeclined(BOB, "dm", false);
    expect(restarted.getSnapshot().declined).toEqual([]);
  });
});
