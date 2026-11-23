import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

import {
  account,
  db,
  device,
  managed,
  open,
  opened,
  resetPushTestState,
} from "./testing/pushTestKit";

beforeEach(resetPushTestState);

describe("0001 迁移：pilot 四张表消失，只剩 push_* 四张", () => {
  it("库的形状", async () => {
    const tables = (
      await db()
        .prepare(
          "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name<>'d1_migrations' ORDER BY name",
        )
        .all<{ name: string }>()
    ).results.map((row) => row.name);
    expect(tables).toEqual([
      "push_deliveries",
      "push_delivery_tickets",
      "push_devices",
      "push_kinds",
      "push_subscriptions",
    ]);
  });
});

describe("种类：只认 push_kinds 里登记过的（SIGLA-1924）", () => {
  it("代码认识但库里没登记的种类开通回 409，不落订阅", async () => {
    const owner = await account();
    await db().prepare("DELETE FROM push_kinds WHERE kind='bot'").run();
    try {
      const response = await open(owner, device(), "bot");
      expect(response.status).toBe(409);
      expect(await db().prepare("SELECT COUNT(*) AS n FROM push_subscriptions").first("n")).toBe(0);
    } finally {
      await db()
        .prepare(
          "INSERT INTO push_kinds(kind,description,created_at) VALUES ('bot','Bot 消息与 Routine 命中（apps/bot 投意图）','2026-11-02T00:00:00.000Z')",
        )
        .run();
    }
  });
});

describe("订阅：会话开通一次，之后只认管理凭据", () => {
  it("无会话 / 坏会话 401；开通回管理凭据且库里只存哈希", async () => {
    const owner = await account();
    const target = device();
    expect((await open({ ...owner, token: "x".repeat(43) }, target)).status).toBe(401);
    const body = await opened(owner, target);
    expect(body).toMatchObject({ kind: "bot" });
    expect(body.managementSecret).toMatch(/^[a-f0-9]{64}$/);
    const row = await db()
      .prepare("SELECT * FROM push_subscriptions WHERE subscription_id=?")
      .bind(body.subscriptionId)
      .first<{ management_hash: string; user_id: string }>();
    expect(row?.user_id).toBe(owner.userId);
    expect(row?.management_hash).not.toBe(body.managementSecret);
    expect(row?.management_hash).toMatch(/^[a-f0-9]{64}$/);
  });

  it("会话撤销后凭据照样管理：查状态、换 token、续期、撤订；错凭据 401", async () => {
    const owner = await account();
    const target = device();
    const sub = await opened(owner, target);
    await env.USER_DB.prepare("DELETE FROM user_sessions").run();
    expect((await managed(sub.subscriptionId, "0".repeat(64))).status).toBe(401);
    expect(await (await managed(sub.subscriptionId, sub.managementSecret)).json()).toMatchObject({
      active: true,
      kind: "bot",
    });
    const fresh = "ExpoPushToken[rotated]";
    expect(
      (
        await managed(
          sub.subscriptionId,
          sub.managementSecret,
          { method: "POST", body: JSON.stringify({ token: fresh, locale: "zh-CN" }) },
          "/device",
        )
      ).status,
    ).toBe(200);
    expect(await db().prepare("SELECT expo_token, locale FROM push_devices").first()).toEqual({
      expo_token: fresh,
      locale: "zh-CN",
    });
    const rotated = await (
      await managed(sub.subscriptionId, sub.managementSecret, { method: "POST" }, "/credential")
    ).json<{ managementSecret: string }>();
    expect((await managed(sub.subscriptionId, sub.managementSecret)).status).toBe(401);
    expect(
      (await managed(sub.subscriptionId, rotated.managementSecret, { method: "DELETE" })).status,
    ).toBe(204);
    expect(
      await (await managed(sub.subscriptionId, rotated.managementSecret)).json(),
    ).toMatchObject({ active: false });
  });

  it("一台设备同时订阅多个账户；同设备 × 账户 × 种类再开通 = 换发，旧凭据作废", async () => {
    const [first, second] = [await account(), await account()];
    const target = device();
    const a = await opened(first, target);
    const b = await opened(second, target);
    const again = await opened(first, target);
    expect((await managed(a.subscriptionId, a.managementSecret)).status).toBe(200);
    expect(await (await managed(a.subscriptionId, a.managementSecret)).json()).toMatchObject({
      active: false,
    });
    for (const sub of [b, again])
      expect(await (await managed(sub.subscriptionId, sub.managementSecret)).json()).toMatchObject({
        active: true,
      });
  });

  it("已有订阅的设备，开通时不能顺手改投到另一个 token（要走管理凭据）", async () => {
    const [first, second] = [await account(), await account()];
    const target = device();
    await opened(first, target);
    expect((await open(second, { ...target, token: "ExpoPushToken[hijack]" })).status).toBe(409);
  });

  it("同一 Expo token 换了安装（重装）：旧安装那行连同订阅作废", async () => {
    const owner = await account();
    const old = device();
    const before = await opened(owner, old);
    await opened(owner, { ...device(), token: old.token });
    expect((await managed(before.subscriptionId, before.managementSecret)).status).toBe(404);
  });
});

describe("Expo token 归属：只能接管失效或本人的设备行", () => {
  it("别人设备上的 token 不能被另一个账户的新安装抢走；Expo 判失效后可以", async () => {
    const [victim, attacker] = [await account(), await account()];
    const target = device();
    const sub = await opened(victim, target);
    expect((await open(attacker, { ...device(), token: target.token })).status).toBe(409);
    expect(await (await managed(sub.subscriptionId, sub.managementSecret)).json()).toMatchObject({
      active: true,
    });
    await db()
      .prepare("UPDATE push_devices SET disabled_at=?")
      .bind(new Date().toISOString())
      .run();
    expect((await open(attacker, { ...device(), token: target.token })).status).toBe(201);
  });

  it("管理凭据换 token 也不能换成别人设备正在用的 token", async () => {
    const [victim, other] = [await account(), await account()];
    const held = device();
    await opened(victim, held);
    const sub = await opened(other, device());
    const response = await managed(
      sub.subscriptionId,
      sub.managementSecret,
      { method: "POST", body: JSON.stringify({ token: held.token }) },
      "/device",
    );
    expect(response.status).toBe(409);
  });
});

describe("容量触发器：每设备 ≤ 10 账户、每账户 ≤ 10 设备、fills ≤ 5 主钱包", () => {
  it("第 11 个账户上同一台设备被拒；已在设备上的账户再开一种不占名额", async () => {
    const target = device();
    const owners = await Promise.all(Array.from({ length: 11 }, () => account()));
    for (const owner of owners.slice(0, 10)) await opened(owner, target);
    expect((await open(owners[10]!, target)).status).toBe(409);
    await opened(owners[0]!, target, "fills");
  });

  it("同一账户第 11 台设备被拒", async () => {
    const owner = await account();
    for (let index = 0; index < 10; index += 1) await opened(owner, device());
    expect((await open(owner, device())).status).toBe(409);
  });

  it("并发 6 个账户开 fills 只成 5 个；bot 不受这道闸", async () => {
    const owners = await Promise.all(Array.from({ length: 6 }, () => account()));
    const results = await Promise.all(owners.map((owner) => open(owner, device(), "fills")));
    expect(results.filter((response) => response.status === 201)).toHaveLength(5);
    expect(results.filter((response) => response.status === 409)).toHaveLength(1);
    const extra = await account();
    await opened(extra, device(), "bot");
    expect((await open(extra, device(), "fills")).status).toBe(409);
    // Expo 判失效的设备不再占 fills 名额。
    await db()
      .prepare(
        "UPDATE push_devices SET disabled_at=? WHERE device_id=(SELECT device_id FROM push_subscriptions WHERE kind='fills' LIMIT 1)",
      )
      .bind(new Date().toISOString())
      .run();
    expect((await open(extra, device(), "fills")).status).toBe(201);
  });
});
