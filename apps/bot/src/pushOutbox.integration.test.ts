// bot 推送经所有者 DO 的事务 outbox（SIG-131，ADR-0330 §2 §3）× workerd：意图入表后由 `drainPushOutbox` schedule 投进 txn 车道；
// Queue 前两次抛错 → 按退避重排，第三拍投成功、server 只收到一条（消费者由 tests/fakeServer.js 顶替）。
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { BotPushIntent } from "@sigla/notifications/contract";

import { kernelOf } from "../tests/testing/ownerKernel";
import type { BotOwner } from "./owner/BotOwner";
import { PUSH_OUTBOX_CALLBACK } from "./owner/routineAlarms";

const OWNER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function ownerStub() {
  return env.BOT_OWNER.getByName(OWNER) as unknown as DurableObjectStub<BotOwner>;
}

function approvalIntent(): BotPushIntent {
  return {
    v: 1,
    kind: "bot",
    intentId: `approval-${crypto.randomUUID()}`,
    userId: OWNER,
    thread: { botId: "bot-1", botName: "Watcher", messageId: "msg-1" },
    template: { key: "routine_approval", reason: "needs_review" },
    expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
  };
}

function pushedIntents(): Promise<BotPushIntent[]> {
  const server = env.SERVER as unknown as { pushedIntents(): Promise<BotPushIntent[]> };
  return server.pushedIntents();
}

/** 快进：outbox 行与投递节拍都拨到「刚到期」，跑一次 alarm。 */
async function fastForwardOutbox(): Promise<void> {
  await runInDurableObject(ownerStub(), (_instance, state) => {
    state.storage.sql.exec("UPDATE outbox SET due_at = ? WHERE dead_at IS NULL", Date.now() - 1);
    state.storage.sql.exec(
      "UPDATE cf_agents_jobs SET time = ? WHERE fn = ?",
      Date.now() - 1000,
      PUSH_OUTBOX_CALLBACK,
    );
  });
  await runDurableObjectAlarm(ownerStub());
}

function outboxRows() {
  return runInDurableObject(ownerStub(), (_instance, state) =>
    state.storage.sql
      .exec<{ attempts: number; dead_at: number | null }>("SELECT attempts, dead_at FROM outbox")
      .toArray(),
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("bot 推送 outbox（SIG-131）", () => {
  it("Queue 前两次抛错：退避重排，第三拍投成功、server 只收到一条审批推送", async () => {
    const queue = env.PUSH_TXN_QUEUE;
    const original = queue.sendBatch.bind(queue);
    let calls = 0;
    vi.spyOn(queue, "sendBatch").mockImplementation((messages, options) => {
      calls += 1;
      if (calls <= 2) return Promise.reject(new Error("queue down"));
      return original(messages, options);
    });
    const intent = approvalIntent();
    await runInDurableObject(ownerStub(), (instance) => {
      (
        kernelOf(instance) as unknown as { pushOutbox: { enqueue(intent: BotPushIntent): void } }
      ).pushOutbox.enqueue(intent);
    });
    // 入表后挂节拍的是微任务；这里逐拍快进，直到 Queue 被调到第三次。
    for (let attempt = 0; attempt < 10 && calls < 3; attempt += 1) await fastForwardOutbox();
    expect(calls).toBe(3);
    await vi.waitFor(async () => {
      expect(
        (await pushedIntents()).filter((pushed) => pushed.intentId === intent.intentId),
      ).toHaveLength(1);
    });
    expect(await outboxRows()).toEqual([]);
    // 再跑一拍也不重投。
    await fastForwardOutbox();
    expect(calls).toBe(3);
    expect(
      (await pushedIntents()).filter((pushed) => pushed.intentId === intent.intentId),
    ).toHaveLength(1);
  });
});
