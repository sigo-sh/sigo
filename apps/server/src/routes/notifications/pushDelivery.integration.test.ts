import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { FillPushIntent } from "@sigla/notifications/contract";
import { exportNotificationWindows, recordNotificationFills } from "@sigla/notifications/server";

import {
  acceptPushIntent,
  account,
  botIntent,
  clock,
  collectPushReceipts,
  consumeNotificationBatch,
  db,
  deliverPushIntent,
  delivery,
  device,
  expoAccepts,
  loginPhone,
  maintainNotifications,
  managed,
  opened,
  outboxEnvelope,
  queueBatch,
  resetPushTestState,
  runtime,
  sentBodies,
  strategyIntent,
} from "./testing/pushTestKit";

beforeEach(resetPushTestState);

describe("投递：intentId 去重、过期丢弃、逐台设备、回执", () => {
  it("同 intentId 投两次只发一次；每台活跃设备各一次；锁屏只有 bot 名 + 事件类型 + 币种", async () => {
    const owner = await account();
    await opened(owner, device());
    await opened(owner, { ...device(), locale: "zh-CN" });
    const send = expoAccepts();
    const intent = botIntent(owner);
    await acceptPushIntent(runtime, intent, clock.now);
    await acceptPushIntent(runtime, intent, clock.now);
    await Promise.all([
      deliverPushIntent(runtime, intent.intentId, clock.now),
      deliverPushIntent(runtime, intent.intentId, clock.now),
    ]);
    await deliverPushIntent(runtime, intent.intentId, clock.now);
    expect(send).toHaveBeenCalledTimes(2);
    const bodies = sentBodies(send);
    for (const body of bodies) {
      expect(body["title"]).toBe("Risk Watch");
      expect(Object.keys(body["data"] as object).sort()).toEqual(
        ["bot", "intentId", "kind", "m", "u", "v"].sort(),
      );
    }
    expect(bodies.map((body) => body["body"]).sort()).toEqual(
      ["Liquidation risk · BTC", "强平风险 · BTC"].sort(),
    );
    expect((await delivery(intent.intentId))?.status).toBe("sent");
    expect(await db().prepare("SELECT COUNT(*) AS n FROM push_delivery_tickets").first("n")).toBe(
      2,
    );
  });

  it("所有者级系统通知：无线程目标，标题用产品名，data 不带 bot / m", async () => {
    const owner = await account();
    await opened(owner, device());
    const send = expoAccepts();
    const intent = botIntent(owner, {
      thread: null,
      template: { key: "credential_invalid", provider: "DeepSeek", scope: "both" },
    });
    await acceptPushIntent(runtime, intent, clock.now);
    await deliverPushIntent(runtime, intent.intentId, clock.now);
    const [body] = sentBodies(send);
    expect(body?.["title"]).toBe("Sigla Bot");
    expect(Object.keys(body?.["data"] as object).sort()).toEqual(
      ["intentId", "kind", "u", "v"].sort(),
    );
  });

  it("委托授权将到期：data 带 to = delegation（点开进授权卡，SIGLA-1829）", async () => {
    const owner = await account();
    await opened(owner, device());
    const send = expoAccepts();
    const intent = botIntent(owner, { thread: null, template: { key: "delegation_expiring" } });
    await acceptPushIntent(runtime, intent, clock.now);
    await deliverPushIntent(runtime, intent.intentId, clock.now);
    const [body] = sentBodies(send);
    expect(body?.["data"]).toMatchObject({ kind: "bot", to: "delegation" });
    expect(body?.["data"]).not.toHaveProperty("bot");
  });

  it("Channel 开始对话：data 带 to = connection 与 c = 连接 id（点开进该连接、可当场解绑，SIGLA-2472）", async () => {
    const owner = await account();
    await opened(owner, device());
    const send = expoAccepts();
    const connectionId = "0b0c3e3a-6c39-4a52-9f7e-1f0e2d3c4b5a";
    const intent = botIntent(owner, {
      thread: null,
      template: { key: "channel_started", channel: "telegram", connectionId },
    });
    await acceptPushIntent(runtime, intent, clock.now);
    await deliverPushIntent(runtime, intent.intentId, clock.now);
    const [body] = sentBodies(send);
    expect(body?.["data"]).toMatchObject({ kind: "bot", to: "connection", c: connectionId });
    expect(body?.["data"]).not.toHaveProperty("bot");
  });

  it("桌面节点动作确认：data 带 to = desktop_approval 与 r = requestId（点开进手机批准卡，SIGLA-2253）", async () => {
    const owner = await account();
    await opened(owner, device());
    const send = expoAccepts();
    const intent = botIntent(owner, {
      thread: null,
      template: { key: "desktop_confirmation", requestId: "q-1" },
    });
    await acceptPushIntent(runtime, intent, clock.now);
    await deliverPushIntent(runtime, intent.intentId, clock.now);
    const [body] = sentBodies(send);
    expect(body?.["data"]).toMatchObject({ kind: "bot", to: "desktop_approval", r: "q-1" });
    expect(body?.["data"]).not.toHaveProperty("bot");
  });

  it("动作确认带审批手机会话：只投这些手机（任意推送种类、不看 Bot 通知开关），别的手机收不到（SIGLA-2261）", async () => {
    const owner = await account();
    const approver = await loginPhone(owner);
    const other = await loginPhone(owner);
    // 审批手机只开了待签推送、没开 Bot 通知；另一部手机开了 Bot 通知但不是审批手机
    await opened(approver.session, approver.device, "sign");
    await opened(other.session, other.device, "bot");
    const send = expoAccepts();
    const intent = botIntent(owner, {
      thread: null,
      template: { key: "desktop_confirmation", requestId: "q-2", sessions: [approver.sessionId] },
    });
    await acceptPushIntent(runtime, intent, clock.now);
    await deliverPushIntent(runtime, intent.intentId, clock.now);
    const bodies = sentBodies(send);
    expect(bodies).toHaveLength(1);
    expect(bodies[0]?.["to"]).toBe(approver.device.token);
    expect(bodies[0]?.["data"]).toMatchObject({ to: "desktop_approval", r: "q-2" });
    expect((await delivery(intent.intentId))?.status).toBe("sent");
  });

  it("审批手机开了多种推送只投一次；会话已结束的审批手机不投", async () => {
    const owner = await account();
    const approver = await loginPhone(owner);
    const ended = await loginPhone(owner);
    await opened(approver.session, approver.device, "sign");
    await opened(approver.session, approver.device, "bot");
    await opened(ended.session, ended.device, "sign");
    await env.USER_DB.prepare("UPDATE user_sessions SET ended_at=? WHERE session_id=?")
      .bind("2026-10-02T00:00:00.000Z", ended.sessionId)
      .run();
    const send = expoAccepts();
    const intent = botIntent(owner, {
      thread: null,
      template: {
        key: "desktop_confirmation",
        requestId: "q-3",
        sessions: [approver.sessionId, ended.sessionId],
      },
    });
    await acceptPushIntent(runtime, intent, clock.now);
    await deliverPushIntent(runtime, intent.intentId, clock.now);
    expect(sentBodies(send).map((body) => body["to"])).toEqual([approver.device.token]);
  });

  it("过 expiresAt 丢弃并标 expired，不调 Expo", async () => {
    const owner = await account();
    await opened(owner, device());
    const send = expoAccepts();
    const intent = botIntent(owner, { expiresAt: new Date(clock.now - 1).toISOString() });
    await acceptPushIntent(runtime, intent, clock.now);
    await deliverPushIntent(runtime, intent.intentId, clock.now);
    expect(send).not.toHaveBeenCalled();
    expect((await delivery(intent.intentId))?.status).toBe("expired");
  });

  it("只发本账户本种类的活跃订阅；撤订后不发", async () => {
    const [owner, other] = [await account(), await account()];
    const sub = await opened(owner, device());
    await opened(owner, device(), "fills");
    await opened(other, device());
    await managed(sub.subscriptionId, sub.managementSecret, { method: "DELETE" });
    const send = expoAccepts();
    const intent = botIntent(owner);
    await acceptPushIntent(runtime, intent, clock.now);
    await deliverPushIntent(runtime, intent.intentId, clock.now);
    expect(send).not.toHaveBeenCalled();
  });

  it("Expo DeviceNotRegistered 停用设备；之后的意图不再发给它，换 token 后恢复", async () => {
    const owner = await account();
    const sub = await opened(owner, device());
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({ data: { status: "error", details: { error: "DeviceNotRegistered" } } }),
    );
    const first = botIntent(owner);
    await acceptPushIntent(runtime, first, clock.now);
    await deliverPushIntent(runtime, first.intentId, clock.now);
    expect(
      await db().prepare("SELECT disabled_at FROM push_devices").first("disabled_at"),
    ).not.toBeNull();
    expect((await delivery(first.intentId))?.status).toBe("failed");
    expect(await (await managed(sub.subscriptionId, sub.managementSecret)).json()).toMatchObject({
      active: false,
    });
    await managed(
      sub.subscriptionId,
      sub.managementSecret,
      { method: "POST", body: JSON.stringify({ token: "ExpoPushToken[fresh]" }) },
      "/device",
    );
    expect(await (await managed(sub.subscriptionId, sub.managementSecret)).json()).toMatchObject({
      active: true,
    });
  });

  it("429 只退回没占到的设备，重试不重发已受理的那台", async () => {
    const owner = await account();
    await opened(owner, device());
    await opened(owner, device());
    let calls = 0;
    const send = vi.spyOn(globalThis, "fetch").mockImplementation(() => {
      calls += 1;
      return Promise.resolve(
        calls === 1
          ? Response.json({ data: { status: "ok", id: "ticket-1" } })
          : new Response(null, { status: 429 }),
      );
    });
    const intent = botIntent(owner);
    await acceptPushIntent(runtime, intent, clock.now);
    expect(await deliverPushIntent(runtime, intent.intentId, clock.now)).toBe("retry");
    expect((await delivery(intent.intentId))?.status).toBe("pending");
    send.mockImplementation(() =>
      Promise.resolve(Response.json({ data: { status: "ok", id: "ticket-2" } })),
    );
    expect(await deliverPushIntent(runtime, intent.intentId, clock.now)).toBe("ack");
    expect(send).toHaveBeenCalledTimes(3);
    expect((await delivery(intent.intentId))?.status).toBe("sent");
  });

  it("回执写 push_delivery_tickets；DeviceNotRegistered 回执停用设备，但发送后换过 token 的不停", async () => {
    const owner = await account();
    const keep = await opened(owner, device());
    await opened(owner, device());
    expoAccepts();
    // 发送时间取在两台设备开通之后（开通走真时钟）。
    clock.now = Date.now() + 1;
    const intent = botIntent(owner);
    await acceptPushIntent(runtime, intent, clock.now);
    await deliverPushIntent(runtime, intent.intentId, clock.now);
    const tickets = (
      await db()
        .prepare(
          "SELECT device_id, expo_ticket_id FROM push_delivery_tickets ORDER BY expo_ticket_id",
        )
        .all<{ device_id: string; expo_ticket_id: string }>()
    ).results;
    // 第一台在发送之后换了 token（updated_at 晚于发送时间）。
    await managed(
      keep.subscriptionId,
      keep.managementSecret,
      { method: "POST", body: JSON.stringify({ token: "ExpoPushToken[renewed]" }) },
      "/device",
    );
    await db()
      .prepare("UPDATE push_devices SET updated_at=? WHERE expo_token='ExpoPushToken[renewed]'")
      .bind(new Date(clock.now + 1000).toISOString())
      .run();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({
        data: Object.fromEntries(
          tickets.map((ticket) => [
            ticket.expo_ticket_id,
            { status: "error", details: { error: "DeviceNotRegistered" } },
          ]),
        ),
      }),
    );
    await collectPushReceipts(runtime, clock.now + 16 * 60_000);
    expect(
      (await db().prepare("SELECT receipt_status, receipt_error FROM push_delivery_tickets").all())
        .results,
    ).toEqual([
      { receipt_status: "error", receipt_error: "DeviceNotRegistered" },
      { receipt_status: "error", receipt_error: "DeviceNotRegistered" },
    ]);
    expect(
      (
        await db()
          .prepare(
            "SELECT expo_token, disabled_at IS NOT NULL AS disabled FROM push_devices ORDER BY expo_token",
          )
          .all<{ expo_token: string; disabled: number }>()
      ).results.map((row) => [row.expo_token === "ExpoPushToken[renewed]", row.disabled]),
    ).toEqual(
      expect.arrayContaining([
        [true, 0],
        [false, 1],
      ]),
    );
  });

  it("Queue 消费：同一批里同 intentId 两条只发一次；畸形消息直接 ack", async () => {
    const owner = await account();
    await opened(owner, device());
    const send = expoAccepts();
    const intent = botIntent(owner);
    const acks: string[] = [];
    const message = (id: string, body: unknown) => ({
      id,
      body,
      attempts: 1,
      timestamp: new Date(clock.now),
      ack: () => acks.push(id),
      retry: () => acks.push(`${id}:retry`),
    });
    await consumeNotificationBatch(
      {
        queue: "sigla-notifications-local",
        messages: [
          message("a", outboxEnvelope(intent)),
          message("b", outboxEnvelope(intent)),
          message("c", { intentId: 1 }),
        ],
        ackAll: () => undefined,
        retryAll: () => undefined,
      } as unknown as MessageBatch<unknown>,
      runtime,
    );
    expect(send).toHaveBeenCalledTimes(1);
    expect(acks).toEqual(["a", "b", "c"]);
  });

  it("Queue 并发消费：同一意图两份同时投（txn 车道不设并发上限）→ 每台设备只提交一次 Expo，投递记 sent（SIG-131）", async () => {
    const owner = await account();
    await opened(owner, device());
    await opened(owner, device());
    // Expo 慢半拍：两份消费都在对方的提交在途时走到逐设备占位。
    let ticket = 0;
    const send = vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      ticket += 1;
      const id = `ticket-${ticket}`;
      await new Promise((resolve) => setTimeout(resolve, 50));
      return Response.json({ data: { status: "ok", id } });
    });
    const intent = botIntent(owner);
    const acks: string[] = [];
    await Promise.all([
      consumeNotificationBatch(queueBatch([outboxEnvelope(intent)], acks), runtime),
      consumeNotificationBatch(queueBatch([outboxEnvelope(intent)], acks), runtime),
    ]);
    expect(send).toHaveBeenCalledTimes(2);
    expect(acks).toEqual(["m0", "m0"]);
    expect((await delivery(intent.intentId))?.status).toBe("sent");
  });

  it("Queue 并发消费：只有一台设备时，没占到的那份不把投递记成失败（占到的那份记 sent）", async () => {
    const owner = await account();
    await opened(owner, device());
    const send = vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
      return Response.json({ data: { status: "ok", id: "ticket-1" } });
    });
    const intent = botIntent(owner);
    await Promise.all([
      consumeNotificationBatch(queueBatch([outboxEnvelope(intent)]), runtime),
      consumeNotificationBatch(queueBatch([outboxEnvelope(intent)]), runtime),
    ]);
    expect(send).toHaveBeenCalledTimes(1);
    expect((await delivery(intent.intentId))?.status).toBe("sent");
  });

  it("Queue 消费：DO outbox 的信封拆出 payload 照常投（SIG-122）", async () => {
    const owner = await account();
    await opened(owner, device(), "strategy");
    const send = expoAccepts();
    const intent = strategyIntent(owner);
    const acks: string[] = [];
    await consumeNotificationBatch(
      {
        queue: "sigla-notifications-local",
        messages: [
          {
            id: "a",
            body: { id: crypto.randomUUID(), topic: "strategy_push", payload: intent, trace: null },
            attempts: 1,
            timestamp: new Date(clock.now),
            ack: () => acks.push("a"),
            retry: () => acks.push("a:retry"),
          },
        ],
        ackAll: () => undefined,
        retryAll: () => undefined,
      } as unknown as MessageBatch<unknown>,
      runtime,
    );
    expect(acks).toEqual(["a"]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(await delivery(intent.intentId)).not.toBeNull();
  });

  it("过渡期旧推送队列（sigla-push-<net>）：未升级生产方投的裸意图照旧形状投；信封照拆（SIG-52 review #3）", async () => {
    const owner = await account();
    await opened(owner, device());
    await opened(owner, device(), "strategy");
    const send = expoAccepts();
    const bare = botIntent(owner);
    const bareStrategy = strategyIntent(owner);
    const enveloped = botIntent(owner);
    const acks: string[] = [];
    await consumeNotificationBatch(
      queueBatch([bare, bareStrategy, outboxEnvelope(enveloped)], acks, "sigla-push-testnet"),
      runtime,
    );
    expect(acks).toEqual(["m0", "m1", "m2"]);
    expect(send).toHaveBeenCalledTimes(3);
    for (const intent of [bare, bareStrategy, enveloped])
      expect((await delivery(intent.intentId))?.status).toBe("sent");
  });

  it("新车道只收信封：裸意图丢弃（ack、不落投递）", async () => {
    const owner = await account();
    await opened(owner, device());
    const send = expoAccepts();
    const bare = botIntent(owner);
    const acks: string[] = [];
    await consumeNotificationBatch(queueBatch([bare], acks, "sigla-push-txn-testnet"), runtime);
    expect(acks).toEqual(["m0"]);
    expect(send).not.toHaveBeenCalled();
    expect(await delivery(bare.intentId)).toBeNull();
  });

  it("Queue 消费：库里没登记的种类直接 ack、不落投递；push_kinds 每批只读一次", async () => {
    const owner = await account();
    await opened(owner, device());
    const send = expoAccepts();
    const acks: string[] = [];
    const message = (id: string, body: unknown) => ({
      id,
      body,
      attempts: 1,
      timestamp: new Date(clock.now),
      ack: () => acks.push(id),
      retry: () => acks.push(`${id}:retry`),
    });
    const strategy = strategyIntent(owner);
    const bot = botIntent(owner);
    await db().prepare("DELETE FROM push_kinds WHERE kind='strategy'").run();
    // 计数代理：只数读 push_kinds 的语句，验证「每批读一次」。
    let kindReads = 0;
    const database = runtime.NOTIFICATION_DB!;
    const counted = {
      ...runtime,
      NOTIFICATION_DB: {
        withSession: (constraint: D1SessionConstraint) => {
          const session = database.withSession(constraint);
          return new Proxy(session, {
            get(target, key) {
              if (key === "prepare")
                return (sql: string) => {
                  if (sql.includes("FROM push_kinds")) kindReads += 1;
                  return target.prepare(sql);
                };
              const value: unknown = Reflect.get(target, key);
              return typeof value === "function" ? value.bind(target) : value;
            },
          });
        },
      } as unknown as D1Database,
    };
    try {
      await consumeNotificationBatch(
        {
          queue: "sigla-notifications-local",
          messages: [
            message("a", outboxEnvelope(strategy, "strategy_push")),
            message("b", outboxEnvelope(bot)),
            message("c", outboxEnvelope(strategyIntent(owner), "strategy_push")),
          ],
          ackAll: () => undefined,
          retryAll: () => undefined,
        } as unknown as MessageBatch<unknown>,
        counted,
      );
      expect(kindReads).toBe(1);
    } finally {
      await db()
        .prepare(
          "INSERT INTO push_kinds(kind,description,created_at) VALUES ('strategy','模拟部署的开平仓 / 出错 / 自动暂停 / 自动停止（SIGLA-1879）','2026-11-02T00:00:00.000Z')",
        )
        .run();
    }
    expect(acks).toEqual(["a", "b", "c"]);
    expect(await delivery(strategy.intentId)).toBeNull();
    expect(await delivery(bot.intentId)).not.toBeNull();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("7 天清理：旧投递连同回执删除；未到期的保留", async () => {
    const owner = await account();
    await opened(owner, device());
    expoAccepts();
    const old = botIntent(owner);
    await acceptPushIntent(runtime, old, clock.now - 8 * 86_400_000);
    await deliverPushIntent(runtime, old.intentId, clock.now - 8 * 86_400_000 + 1);
    const recent = botIntent(owner);
    await acceptPushIntent(runtime, recent, clock.now);
    const { NOTIFICATION_STREAM: _stream, ...withoutStream } = runtime;
    await maintainNotifications(withoutStream, clock.now);
    expect(await delivery(old.intentId)).toBeNull();
    expect(await db().prepare("SELECT COUNT(*) AS n FROM push_delivery_tickets").first("n")).toBe(
      0,
    );
    expect(await delivery(recent.intentId)).not.toBeNull();
  });
});

describe("strategy 并入同一条投递路径（SIGLA-1879）", () => {
  it("只发给 strategy 订阅；标题 = 脚本名、正文只有币种；data 只带部署 id", async () => {
    const owner = await account();
    await opened(owner, device(), "strategy");
    await opened(owner, device(), "bot");
    const send = expoAccepts();
    const intent = strategyIntent(owner, { notice: "error", coin: "ETH" });
    await acceptPushIntent(runtime, intent, clock.now);
    await deliverPushIntent(runtime, intent.intentId, clock.now);
    expect(send).toHaveBeenCalledTimes(1);
    const [body] = sentBodies(send);
    expect(body).toMatchObject({
      title: "BTC trend",
      body: "The script failed on the latest ETH candle.",
      data: {
        v: 1,
        kind: "strategy",
        u: owner.userId,
        deployment: intent.deploymentId,
        intentId: intent.intentId,
      },
    });
    expect(Object.keys(body?.["data"] as object).sort()).toEqual(
      ["deployment", "intentId", "kind", "u", "v"].sort(),
    );
  });
});

describe("fills 并入同一条投递路径", () => {
  it("合并窗口到期投一条 fills 意图；开通晚于成交的订阅不补发；正文只有币种", async () => {
    const owner = await account();
    const early = await opened(owner, device(), "fills");
    const sent: FillPushIntent[] = [];
    const sink = { enqueue: (intent: FillPushIntent) => void sent.push(intent) };
    const stub = env.NOTIFICATION_STREAM.getByName(crypto.randomUUID());
    await runInDurableObject(stub, async (_instance, state) => {
      state.storage.sql.exec(
        "INSERT INTO accounts(account,enabled_at,recovered_until) VALUES (?,?,?)",
        owner.wallet,
        clock.now,
        clock.now,
      );
      recordNotificationFills(
        state.storage.sql,
        [{ account: owner.wallet, coin: "@107", occurredAt: clock.now, eventKey: "e1" }],
        clock.now,
      );
      exportNotificationWindows(
        state.storage,
        sink,
        new Map([[owner.wallet, owner.userId]]),
        clock.now + 30_000,
      );
      expect(state.storage.sql.exec("SELECT * FROM windows").toArray()).toHaveLength(0);
    });
    expect(sent).toHaveLength(1);
    const intent = sent[0]!;
    expect(intent).toMatchObject({ kind: "fills", userId: owner.userId, coin: "@107" });
    // 成交之后才开通的另一台设备不补发。
    await db()
      .prepare("UPDATE push_subscriptions SET created_at=? WHERE subscription_id=?")
      .bind(new Date(clock.now - 1000).toISOString(), early.subscriptionId)
      .run();
    await opened(owner, device(), "fills");
    await db()
      .prepare("UPDATE push_subscriptions SET created_at=? WHERE subscription_id<>?")
      .bind(new Date(clock.now + 1000).toISOString(), early.subscriptionId)
      .run();
    const send = expoAccepts();
    await acceptPushIntent(runtime, intent, clock.now + 30_000);
    await deliverPushIntent(runtime, intent.intentId, clock.now + 30_000);
    expect(send).toHaveBeenCalledTimes(1);
    const [body] = sentBodies(send);
    expect(body).toMatchObject({
      title: "New fill",
      body: "New fill in @107",
      channelId: "fills-silent",
    });
    expect(Object.keys(body!["data"] as object).sort()).toEqual(
      ["coin", "expiresAt", "intentId", "kind", "u", "v"].sort(),
    );
  });
});
