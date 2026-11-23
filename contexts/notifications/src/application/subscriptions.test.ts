import { describe, expect, it } from "vitest";

import {
  MAX_ACCOUNTS_PER_DEVICE,
  MAX_DEVICES_PER_ACCOUNT,
  MAX_FILLS_ACCOUNTS,
} from "../domain/pushKinds";
import { harness, NOW } from "./__fixtures__/harness";
import { NotificationError } from "./notificationError";

async function outcome(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof NotificationError) return `${error.status} ${error.message}`;
    throw error;
  }
  return "ok";
}

describe("订阅开通：种类登记、会话与容量", () => {
  it("库里没登记的种类给可读的 409；登记过的开通成功，管理凭据只存哈希", async () => {
    const h = harness({ kinds: ["bot"] });
    const owner = h.account();
    const target = h.device();
    const { subscriptions } = h.notifications;
    expect(
      await outcome(subscriptions.open({ ...target, kind: "strategy" }, owner.bearer, NOW)),
    ).toBe("409 kind unavailable");
    const opened = await subscriptions.open({ ...target, kind: "bot" }, owner.bearer, NOW);
    expect(opened.managementSecret).toMatch(/^[a-f0-9]{64}$/);
    expect((await h.store.subscription(opened.subscriptionId))?.management_hash).not.toBe(
      opened.managementSecret,
    );
    expect(
      await subscriptions.authenticate(opened.subscriptionId, opened.managementSecret),
    ).toMatchObject({ kind: "bot", subscriptionId: opened.subscriptionId });
    expect(await outcome(subscriptions.authenticate(opened.subscriptionId, "0".repeat(64)))).toBe(
      "401 invalid subscription credential",
    );
  });

  it("没有有效 users 会话 = 401", async () => {
    const h = harness();
    expect(
      await outcome(
        h.notifications.subscriptions.open({ ...h.device(), kind: "bot" }, "nope", NOW),
      ),
    ).toBe("401 session invalid");
  });

  it("请求入口收未解析的 body：非法 body / 非法订阅 ID = 400，不漏 zod 错误；有效 body 开通并返回句柄可用的凭据", async () => {
    const h = harness({ kinds: ["bot"] });
    const owner = h.account();
    const { subscriptions } = h.notifications;
    const defer = () => undefined;
    expect(await outcome(subscriptions.openRequest({ junk: 1 }, owner.bearer, NOW, defer))).toBe(
      "400 invalid notification request",
    );
    expect(() => subscriptions.parseSubscriptionId("not-a-uuid")).toThrow(
      new NotificationError(400, "invalid notification request"),
    );
    const opened = await subscriptions.openRequest(
      { ...h.device(), kind: "bot" },
      owner.bearer,
      NOW,
      defer,
    );
    const handle = await subscriptions.authenticate(opened.subscriptionId, opened.managementSecret);
    expect(await outcome(subscriptions.updateDevice(handle, { token: 42 }, NOW))).toBe(
      "400 invalid notification request",
    );
    expect(await subscriptions.status(handle)).toEqual({
      subscriptionId: opened.subscriptionId,
      kind: "bot",
      active: true,
    });
  });

  it(`一台设备至多 ${MAX_ACCOUNTS_PER_DEVICE} 个账户`, async () => {
    const h = harness();
    const target = h.device();
    for (let i = 0; i < MAX_ACCOUNTS_PER_DEVICE; i += 1)
      await h.notifications.subscriptions.open({ ...target, kind: "bot" }, h.account().bearer, NOW);
    expect(
      await outcome(
        h.notifications.subscriptions.open({ ...target, kind: "bot" }, h.account().bearer, NOW),
      ),
    ).toBe("409 capacity reached");
  });

  it(`一个账户至多 ${MAX_DEVICES_PER_ACCOUNT} 台设备；已在名单里的设备开新种类不占额度`, async () => {
    const h = harness();
    const owner = h.account();
    const first = h.device();
    const { subscriptions } = h.notifications;
    await subscriptions.open({ ...first, kind: "bot" }, owner.bearer, NOW);
    for (let i = 1; i < MAX_DEVICES_PER_ACCOUNT; i += 1)
      await subscriptions.open({ ...h.device(), kind: "bot" }, owner.bearer, NOW);
    expect(
      await outcome(subscriptions.open({ ...h.device(), kind: "bot" }, owner.bearer, NOW)),
    ).toBe("409 capacity reached");
    expect(
      await outcome(subscriptions.open({ ...first, kind: "strategy" }, owner.bearer, NOW)),
    ).toBe("ok");
  });

  it(`fills 至多 ${MAX_FILLS_ACCOUNTS} 个账户`, async () => {
    const h = harness();
    const { subscriptions } = h.notifications;
    for (let i = 0; i < MAX_FILLS_ACCOUNTS; i += 1)
      await subscriptions.open({ ...h.device(), kind: "fills" }, h.account().bearer, NOW);
    expect(
      await outcome(subscriptions.open({ ...h.device(), kind: "fills" }, h.account().bearer, NOW)),
    ).toBe("409 capacity reached");
  });

  it("同设备 × 账户 × 种类再开通 = 换发凭据，旧订阅撤销", async () => {
    const h = harness();
    const owner = h.account();
    const target = h.device();
    const { subscriptions } = h.notifications;
    const first = await subscriptions.open({ ...target, kind: "bot" }, owner.bearer, NOW);
    const second = await subscriptions.open({ ...target, kind: "bot" }, owner.bearer, NOW);
    expect((await h.store.subscription(first.subscriptionId))?.revoked_at).not.toBeNull();
    expect(second.subscriptionId).not.toBe(first.subscriptionId);
    expect(await h.store.countActiveSubscriptions(owner.userId, "bot")).toBe(1);
  });

  it("别人设备上的 token 不能抢（409）；只挂着自己订阅的旧设备可接管", async () => {
    const h = harness();
    const alice = h.account();
    const bob = h.account();
    const aliceDevice = h.device();
    const { subscriptions } = h.notifications;
    await subscriptions.open({ ...aliceDevice, kind: "bot" }, alice.bearer, NOW);
    expect(
      await outcome(
        subscriptions.open(
          { ...h.device(), token: aliceDevice.token, kind: "bot" },
          bob.bearer,
          NOW,
        ),
      ),
    ).toBe("409 token in use");
    expect(
      await outcome(
        subscriptions.open(
          { ...h.device(), token: aliceDevice.token, kind: "bot" },
          alice.bearer,
          NOW,
        ),
      ),
    ).toBe("ok");
  });
});
