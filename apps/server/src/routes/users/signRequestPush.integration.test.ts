/// <reference types="@cloudflare/vitest-pool-workers/types" />
// 手机待签推送经事务 outbox（SIG-131，ADR-0330 §3）：PhoneSignInbox 写入待签与推送意图同一事务，路由不再投 Queue；
// alarm 把意图投进 txn 车道。推送栈关着的 env 不排意图。
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";

import { openSignRequest } from "@sigla/users/server";

import type { Env } from "../../bindings";
import type { AgentRemoval } from "./sign-requests/agentRemovalRelay";
import { phoneSignInbox } from "./sign-requests/signInboxRpc";

const PUSH_ON: Partial<Env> = {
  NOTIFICATIONS_ENABLED: "true",
  EXPO_ACCESS_TOKEN: "test-expo-access",
};

function request(userId: string) {
  return openSignRequest({
    requestId: crypto.randomUUID(),
    userId,
    kind: "withdraw",
    payload: { amount: "1" },
    initiator: {
      sessionId: crypto.randomUUID(),
      client: "web",
      deviceLabel: null,
      city: null,
      ipHash: null,
    },
    now: Date.now(),
  });
}

function outboxTopics(userId: string) {
  return runInDurableObject(env.PHONE_SIGN_INBOX.getByName(userId), (_instance, state) =>
    state.storage.sql
      .exec<{ topic: string; payload_json: string }>("SELECT topic, payload_json FROM outbox")
      .toArray(),
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("手机待签推送经 outbox（SIG-131）", () => {
  it("推送栈开着：待签与 sign 意图同事务落库；alarm 以信封投进 txn 车道、投成功删行", async () => {
    const userId = crypto.randomUUID();
    const stub = env.PHONE_SIGN_INBOX.getByName(userId);
    const inbox = phoneSignInbox(env.PHONE_SIGN_INBOX, userId);
    // DO 的 env 来自 wrangler.local（推送关着）：本例在实例上打开推送栈。
    const enabled = await runInDurableObject(stub, (instance) => {
      const target = instance as unknown as { env: Env };
      Object.defineProperty(target, "env", { value: { ...target.env, ...PUSH_ON } });
      return target.env.NOTIFICATIONS_ENABLED;
    });
    expect(enabled).toBe("true");
    const sent: unknown[] = [];
    vi.spyOn(env.PUSH_TXN_QUEUE, "sendBatch").mockImplementation((messages) => {
      for (const message of messages) sent.push(message.body);
      return Promise.resolve({ metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } } });
    });
    const social = vi.spyOn(env.PUSH_SOCIAL_QUEUE, "sendBatch");
    const created = request(userId);
    expect(await inbox.create(created, Date.now())).toMatchObject({ ok: true });
    expect((await inbox.pending(Date.now())).map((item) => item.requestId)).toEqual([
      created.requestId,
    ]);
    // 意图首次到期 = 入表时刻：create 已把 alarm 拨到它，alarm 到点投出（不等就手动跑一拍）。
    await runDurableObjectAlarm(stub);
    await vi.waitFor(() => {
      expect(sent).toEqual([
        expect.objectContaining({
          topic: "sign_push",
          payload: expect.objectContaining({
            kind: "sign",
            intentId: `sign:${created.requestId}`,
            requestId: created.requestId,
            signKind: "withdraw",
          }),
        }),
      ]);
    });
    expect(social).not.toHaveBeenCalled();
    expect(await outboxTopics(userId)).toEqual([]);
  });

  it("推送栈关着：照常建待签，不排意图", async () => {
    const userId = crypto.randomUUID();
    const inbox = phoneSignInbox(env.PHONE_SIGN_INBOX, userId);
    expect(await inbox.create(request(userId), Date.now())).toMatchObject({ ok: true });
    expect(await outboxTopics(userId)).toEqual([]);
  });

  it("alarm 投推送等 sendBatch 时撤销 RPC 排进队列（schedule(0)）：收尾不删它拨的 alarm，撤销照常推进（SIG-52 review #1）", async () => {
    const userId = crypto.randomUUID();
    const stub = env.PHONE_SIGN_INBOX.getByName(userId);
    const inbox = phoneSignInbox(env.PHONE_SIGN_INBOX, userId);
    let steps = 0;
    let enqueueRemovals: (items: readonly AgentRemoval[]) => Promise<unknown> = () =>
      Promise.resolve();
    await runInDurableObject(stub, (instance) => {
      const target = instance as unknown as {
        env: Env;
        stepRemovals(now: number): Promise<number | null>;
        enqueueRemovals(items: readonly AgentRemoval[]): Promise<unknown>;
      };
      // sendBatch 在 DO 里被调：经实例方法进来（测试侧建的 stub 不能在 DO 的 I/O 上下文里用），效果同撤销 RPC。
      enqueueRemovals = (items) => target.enqueueRemovals(items);
      Object.defineProperty(target, "env", { value: { ...target.env, ...PUSH_ON } });
      // 撤销中继的 HL 往返换成计数：只看 alarm 有没有为排进来的撤销再醒一次。
      vi.spyOn(target, "stepRemovals").mockImplementation(() => {
        steps += 1;
        return Promise.resolve(null);
      });
    });
    const removal: AgentRemoval = {
      id: "removal-1",
      sessionId: crypto.randomUUID(),
      agentAddress: `0x${"1".repeat(40)}`,
      agentName: "sigla",
      request: {},
      status: "queued",
      attempts: 0,
      queuedAt: Date.now(),
    };
    let enqueued = false;
    vi.spyOn(env.PUSH_TXN_QUEUE, "sendBatch").mockImplementation(async () => {
      if (!enqueued) {
        enqueued = true;
        await enqueueRemovals([removal]);
      }
      return { metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } } };
    });
    expect(await inbox.create(request(userId), Date.now())).toMatchObject({ ok: true });

    // 意图首次到期 = 入表时刻：运行时可能已自己跑了这一拍，没跑就手动跑。
    await runDurableObjectAlarm(stub);
    await vi.waitFor(() => expect(enqueued).toBe(true));
    // 撤销排进来时 alarm 被拨到「立刻」；收尾保留它 → 运行时再醒一拍去推进撤销（旧实现收尾 deleteAlarm，撤销永远排着）。
    await vi.waitFor(() => expect(steps).toBeGreaterThanOrEqual(2), { timeout: 5_000 });
  });
});
