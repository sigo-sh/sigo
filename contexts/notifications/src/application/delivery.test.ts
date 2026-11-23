import { describe, expect, it } from "vitest";

import type { Locale } from "@sigla/i18n-locales/server";

import { pushIntentExamples } from "../contract/examples";
import type { BotPushIntent, DmPushIntent } from "../contract/pushIntents";
import type { PushKind } from "../domain/pushKinds";
import { harness, NOW } from "./__fixtures__/harness";
import type { ConsumerFailure } from "./delivery";

const expiresAt = new Date(NOW + 600_000).toISOString();

function botIntent(userId: string): BotPushIntent {
  return { ...pushIntentExamples.bot, userId, intentId: `run-${crypto.randomUUID()}:0`, expiresAt };
}
function dmIntent(userId: string): DmPushIntent {
  return { ...pushIntentExamples.dm, userId, intentId: `dm:${crypto.randomUUID()}`, expiresAt };
}

/** outbox 信封（同 `@sigla/durable-work` 的 `{ id, topic, payload, trace }`）与壳传的拆封函数。 */
function wrap(payload: unknown) {
  return { id: crypto.randomUUID(), topic: "push", payload, trace: null };
}
function unwrap(body: unknown): { readonly payload: unknown } | null {
  return typeof body === "object" && body !== null && "topic" in body && "payload" in body
    ? { payload: (body as { payload: unknown }).payload }
    : null;
}

async function subscribed(
  h: ReturnType<typeof harness>,
  locales: readonly Locale[],
  kind: PushKind = "bot",
) {
  const owner = h.account();
  for (const locale of locales)
    await h.notifications.subscriptions.open({ ...h.device(locale), kind }, owner.bearer, NOW);
  return owner;
}

describe("投递：意图去重与逐设备占位", () => {
  it("同 intentId 受理两次、投递三次（含并发）：每台设备只提交一次 Expo", async () => {
    const h = harness();
    const owner = await subscribed(h, ["en-US", "zh-CN"]);
    const intent = botIntent(owner.userId);
    const { delivery } = h.notifications;
    await delivery.accept(intent, NOW);
    await delivery.accept(intent, NOW);
    await Promise.all([
      delivery.deliver(intent.intentId, NOW),
      delivery.deliver(intent.intentId, NOW),
    ]);
    await delivery.deliver(intent.intentId, NOW);
    expect(h.expo.sent).toHaveLength(2);
    expect(h.store.state.tickets.size).toBe(2);
    expect(h.store.state.deliveries.get(intent.intentId)?.status).toBe("sent");
  });

  it("并发消费：另一份已占全部设备（Expo 提交在途）→ 空手的这份不发、不收尾，投递仍 pending", async () => {
    const h = harness();
    const owner = await subscribed(h, ["en-US", "zh-CN"]);
    const intent = botIntent(owner.userId);
    await h.notifications.delivery.accept(intent, NOW);
    for (const target of await h.store.subscriptionTargets(owner.userId, "bot", null))
      await h.store.claimTicket(intent.intentId, target.device_id);
    expect(await h.notifications.delivery.deliver(intent.intentId, NOW)).toBe("ack");
    expect(h.expo.sent).toHaveLength(0);
    expect(h.store.state.deliveries.get(intent.intentId)?.status).toBe("pending");
  });

  it("文案按设备 locale 渲染：标题 = bot 名，正文只有事件类型 + 币种", async () => {
    const h = harness();
    const owner = await subscribed(h, ["en-US", "zh-CN"]);
    const intent = botIntent(owner.userId);
    await h.notifications.delivery.accept(intent, NOW);
    await h.notifications.delivery.deliver(intent.intentId, NOW);
    expect(h.expo.sent.map((m) => m.title)).toEqual(["Risk Watch", "Risk Watch"]);
    expect(h.expo.sent.map((m) => m.body).sort()).toEqual(
      ["Liquidation risk · BTC", "强平风险 · BTC"].sort(),
    );
  });

  it("Expo 限流：释放占位、回 retry；重投时补发那台", async () => {
    let limited = true;
    const h = harness({ expo: () => (limited ? { kind: "retry" } : undefined) });
    const owner = await subscribed(h, ["en-US"]);
    const intent = botIntent(owner.userId);
    await h.notifications.delivery.accept(intent, NOW);
    expect(await h.notifications.delivery.deliver(intent.intentId, NOW)).toBe("retry");
    expect(h.store.state.tickets.size).toBe(0);
    limited = false;
    expect(await h.notifications.delivery.deliver(intent.intentId, NOW)).toBe("ack");
    expect(h.store.state.deliveries.get(intent.intentId)?.status).toBe("sent");
  });

  it("结果不明的那台不重发：占位留着，宁缺不重", async () => {
    const h = harness({ expo: () => ({ kind: "unknown" }) });
    const owner = await subscribed(h, ["en-US"]);
    const intent = botIntent(owner.userId);
    await h.notifications.delivery.accept(intent, NOW);
    await h.notifications.delivery.deliver(intent.intentId, NOW);
    await h.notifications.delivery.deliver(intent.intentId, NOW);
    expect(h.expo.sent).toHaveLength(1);
    expect(h.store.state.deliveries.get(intent.intentId)?.status).toBe("failed");
  });

  it("DeviceNotRegistered：停用该设备，之后不再投", async () => {
    const h = harness({ expo: () => ({ kind: "invalid-token" }) });
    const owner = await subscribed(h, ["en-US"]);
    for (const intent of [botIntent(owner.userId), botIntent(owner.userId)]) {
      await h.notifications.delivery.accept(intent, NOW);
      await h.notifications.delivery.deliver(intent.intentId, NOW);
    }
    expect([...h.store.state.devices.values()][0]?.disabled_at).not.toBeNull();
    expect(h.expo.sent).toHaveLength(1);
  });

  it("过期意图记 expired，不发", async () => {
    const h = harness();
    const owner = await subscribed(h, ["en-US"]);
    const intent = { ...botIntent(owner.userId), expiresAt: new Date(NOW - 1).toISOString() };
    await h.notifications.delivery.accept(intent, NOW - 10_000);
    await h.notifications.delivery.deliver(intent.intentId, NOW);
    expect(h.expo.sent).toHaveLength(0);
    expect(h.store.state.deliveries.get(intent.intentId)?.status).toBe("expired");
  });
});

describe("会话型推送：到点回查", () => {
  it("收件箱说不再该发（读过 / 静音）→ 记 expired，不发", async () => {
    const h = harness();
    const owner = await subscribed(h, ["en-US"], "dm");
    const intent = dmIntent(owner.userId);
    await h.notifications.delivery.accept(intent, NOW);
    await h.notifications.delivery.deliver(intent.intentId, NOW);
    expect(h.expo.sent).toHaveLength(0);
    expect(h.store.state.deliveries.get(intent.intentId)?.status).toBe("expired");
  });

  it("仍该发 → 标题 = 发送者展示名；预览关了正文换固定文案；带本设备角标", async () => {
    const peerId = crypto.randomUUID();
    const h = harness({
      conversations: {
        dmPushTarget: async () => ({ peerId, preview: "gm" }),
        pushPreviewEnabled: async () => false,
        badgeCount: async () => 3,
      },
    });
    h.users.users.push({
      userId: peerId,
      card: { displayName: "Ann", username: "ann", deactivated: false },
    });
    const owner = await subscribed(h, ["en-US"], "dm");
    const intent = dmIntent(owner.userId);
    await h.notifications.delivery.accept(intent, NOW);
    await h.notifications.delivery.deliver(intent.intentId, NOW);
    expect(h.expo.sent[0]).toMatchObject({
      title: "Ann",
      body: "New message",
      badge: 3,
      collapseId: pushIntentExamples.dm.conversationId,
      data: { kind: "dm", peer: peerId },
    });
  });

  it("Queue 批次：没有设备开着私信的收件人不落库", async () => {
    const h = harness();
    const owner = h.account();
    const handle = h.notifications.delivery.batch(unwrap);
    expect(await handle(wrap(dmIntent(owner.userId)), () => NOW)).toBe("ack");
    expect(h.store.state.deliveries.size).toBe(0);
    expect(h.logs).not.toContain("push_intent_rejected");
  });

  it("Queue 批次：只收 outbox 信封；裸意图与拆不出的形状丢弃不重试", async () => {
    const h = harness();
    const owner = await subscribed(h, ["en-US"]);
    const handle = h.notifications.delivery.batch(unwrap);
    expect(await handle(wrap(botIntent(owner.userId)), () => NOW)).toBe("ack");
    expect(await handle(botIntent(owner.userId), () => NOW)).toBe("ack");
    expect(await handle(wrap({ kind: "nope" }), () => NOW)).toBe("ack");
    expect(h.expo.sent).toHaveLength(1);
    expect(h.logs.filter((event) => event === "push_intent_rejected")).toHaveLength(2);
  });

  it("Queue 批次：消费失败 → retry，回调只带种类 / 错误类 / 投递次数（不带正文与错误消息）", async () => {
    const h = harness();
    const owner = await subscribed(h, ["en-US"]);
    const intent = botIntent(owner.userId);
    h.store.acceptDelivery = () =>
      Promise.reject(new TypeError(`boom ${intent.intentId} ${JSON.stringify(intent)}`));
    const failures: ConsumerFailure[] = [];
    const handle = h.notifications.delivery.batch(unwrap, {
      onConsumerFailure: (failure) => failures.push(failure),
    });
    expect(await handle(wrap(intent), () => NOW, 5)).toBe("retry");
    expect(failures).toEqual([
      { event: "push_consumer_failed", kind: "bot", errorClass: "TypeError", attempts: 5 },
    ]);
    expect(h.logs).toContain("push_consumer_failed");
  });
});
