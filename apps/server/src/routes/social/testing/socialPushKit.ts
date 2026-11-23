/// <reference types="@cloudflare/vitest-pool-workers/types" />
// 收件箱推送 outbox 的测试读口（只被 *.integration.test.ts 引用，不进 Worker bundle）。SIG-131 起私信 / 群推送意图与已读同步
// 在收件箱变更的同一事务入 outbox（ADR-0330 §3），由 DO alarm 投进 social 车道；用例直接读 / 取各收件箱 DO 的 outbox 行，
// 不等真 alarm（首次到期 = 10 秒后）。
import { listDurableObjectIds, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { vi } from "vitest";

import { SocialInbox } from "../SocialInbox";

/** 一条已入 outbox 的推送：`body` = 意图载荷，`envelope` = 投进 Queue 的信封，`delaySeconds` = 首次到期距入表的秒数。 */
export interface QueuedPush {
  readonly body: unknown;
  readonly delaySeconds: number;
  readonly envelope: { id: string; topic: string; payload: unknown; trace: null };
}

interface OutboxRow {
  id: string;
  topic: string;
  payload_json: string;
  created_at: number;
  due_at: number;
  [column: string]: string | number | null;
}

async function readOutboxes(take: boolean): Promise<QueuedPush[]> {
  const rows: OutboxRow[] = [];
  for (const id of await listDurableObjectIds(env.SOCIAL_INBOX)) {
    await runInDurableObject(env.SOCIAL_INBOX.get(id), (_instance, state) => {
      const found = state.storage.sql
        .exec<OutboxRow>(
          "SELECT id, topic, payload_json, created_at, due_at FROM outbox WHERE dead_at IS NULL ORDER BY created_at, rowid",
        )
        .toArray();
      rows.push(...found);
      if (take) state.storage.sql.exec("DELETE FROM outbox");
    });
  }
  return rows
    .sort((a, b) => a.created_at - b.created_at)
    .map((row) => {
      const payload = JSON.parse(row.payload_json) as unknown;
      return {
        body: payload,
        delaySeconds: Math.round((row.due_at - row.created_at) / 1000),
        envelope: { id: row.id, topic: row.topic, payload, trace: null },
      };
    });
}

/** 各收件箱目前排着的推送（不取走）。 */
export function pendingSocialPushes(): Promise<QueuedPush[]> {
  return readOutboxes(false);
}

/** 取走各收件箱排着的推送（模拟到点投出）。 */
export function takeSocialPushes(): Promise<QueuedPush[]> {
  return readOutboxes(true);
}

/**
 * 不挂收件箱的 outbox alarm（DO 与测试同一 isolate，改原型即作用于 DO 实例）：行留在表里、首次到期原样，
 * 由用例 `takeSocialPushes` 手动排空。alarm 投递本身由 socialInboxOutbox 集成测单独验。
 */
export function holdSocialLane(): void {
  vi.spyOn(
    SocialInbox.prototype as unknown as { armOutbox(): Promise<void> },
    "armOutbox",
  ).mockResolvedValue(undefined);
}
