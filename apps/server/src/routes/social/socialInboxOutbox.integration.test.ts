/// <reference types="@cloudflare/vitest-pool-workers/types" />
// 收件箱推送经事务 outbox（SIG-131，ADR-0330 §3）：私信推送意图与 `applyInboxUpdate` 同一事务入表——更新没生效
//（`applied: false`）就不入队，同一私信重复投影只入队一次；首次到期 = 10 秒后，DO alarm 到点投进 social 车道。
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ConversationInboxUpdate } from "@sigla/social/server";

const DELAY_MS = 10_000;

function update(overrides: Partial<ConversationInboxUpdate> = {}): ConversationInboxUpdate {
  return {
    conversationId: "dm_abcdefghijklmnopqrstuvwxyz234567",
    kind: "dm",
    peerId: crypto.randomUUID(),
    version: 5,
    lastSeq: 1,
    lastMessageId: "m1",
    lastSenderId: null,
    preview: "gm",
    lastMessageAt: new Date().toISOString(),
    lastMessageUnsent: false,
    readSeq: 0,
    unreadCount: 1,
    folder: "primary",
    requestSignal: null,
    ...overrides,
  };
}

interface Row {
  id: string;
  topic: string;
  payload_json: string;
  created_at: number;
  due_at: number;
  [column: string]: string | number | null;
}

function outboxRows(ownerId: string): Promise<Row[]> {
  return runInDurableObject(env.SOCIAL_INBOX.getByName(ownerId), (_instance, state) =>
    state.storage.sql
      .exec<Row>("SELECT id, topic, payload_json, created_at, due_at FROM outbox")
      .toArray(),
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("收件箱推送意图经 outbox（SIG-131）", () => {
  it("更新被拒（applied: false，版本旧于已存）→ 不入队；同一私信重复投影 → 只入队一次", async () => {
    const owner = crypto.randomUUID();
    const inbox = env.SOCIAL_INBOX.getByName(owner);
    const peer = crypto.randomUUID();
    const first = update({ peerId: peer, lastSenderId: peer, version: 5, lastSeq: 1 });
    expect(await inbox.applyConversationUpdate(first)).toEqual({ applied: true });
    expect(await inbox.applyConversationUpdate(first)).toEqual({ applied: false });
    const rows = await outboxRows(owner);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.topic).toBe("social_push");
    expect(JSON.parse(rows[0]!.payload_json)).toMatchObject({
      kind: "dm",
      intentId: `dm:${first.conversationId}:1`,
      userId: owner,
      seq: 1,
    });
    expect(rows[0]!.due_at - rows[0]!.created_at).toBe(DELAY_MS);

    // 已存快照：本人发的最后一条（不推、不进节流窗口）。随后来一份对方新消息（lastSeq 更大、本该推）但版本旧于已存的快照：
    // 投影不生效，推送也不排（旧实现先排推送再落行，会推出一条）。
    const other = "dm_zyxwvutsrqponmlkjihgfedcba765432";
    const own = update({
      conversationId: other,
      peerId: peer,
      lastSenderId: owner,
      version: 9,
      lastSeq: 3,
      readSeq: 3,
      unreadCount: 0,
    });
    expect(await inbox.applyConversationUpdate(own)).toEqual({ applied: true });
    expect(
      await inbox.applyConversationUpdate({
        ...own,
        version: 8,
        lastSeq: 4,
        lastMessageId: "m4",
        lastSenderId: peer,
        unreadCount: 1,
      }),
    ).toEqual({ applied: false });
    expect(await outboxRows(owner)).toHaveLength(1);
  });

  it("到点：alarm 把意图以信封投进 social 车道，投成功删行", async () => {
    const owner = crypto.randomUUID();
    const inbox = env.SOCIAL_INBOX.getByName(owner);
    const peer = crypto.randomUUID();
    const sent: unknown[] = [];
    vi.spyOn(env.PUSH_SOCIAL_QUEUE, "sendBatch").mockImplementation((messages) => {
      for (const message of messages) sent.push(message.body);
      return Promise.resolve({ metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } } });
    });
    const txn = vi.spyOn(env.PUSH_TXN_QUEUE, "sendBatch");
    await inbox.applyConversationUpdate(update({ peerId: peer, lastSenderId: peer }));
    // 首次到期在 10 秒后：快进到点再跑 alarm。
    await runInDurableObject(inbox, async (_instance, state) => {
      expect(await state.storage.getAlarm()).not.toBeNull();
      state.storage.sql.exec("UPDATE outbox SET due_at = ?", Date.now() - 1);
    });
    expect(await runDurableObjectAlarm(inbox)).toBe(true);
    expect(sent).toEqual([
      expect.objectContaining({
        topic: "social_push",
        payload: expect.objectContaining({ kind: "dm", userId: owner }),
        trace: null,
      }),
    ]);
    expect(txn).not.toHaveBeenCalled();
    expect(await outboxRows(owner)).toEqual([]);
  });
});
