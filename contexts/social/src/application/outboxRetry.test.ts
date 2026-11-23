import { describe, expect, it, vi } from "vitest";

import { drainOutbox, enqueue, OUTBOX_DEFAULT_MAX_ATTEMPTS } from "@sigla/durable-work";

import { GROUP_SCHEMA_MIGRATIONS } from "../infrastructure/sqlite/group/groupMigrations";
import { migrateChannelSchema } from "../infrastructure/sqlite/migrate";
import { createNodeSqliteStorage } from "../testing/nodeSqliteStorage";
import { DM_FANOUT_TOPIC } from "./dm/fanoutOutbox";
import { GROUP_DIGEST_TOPIC } from "./group/access/groupDigest";
import { GROUP_MENTION_TOPIC } from "./group/groupMentionOutbox";
import { GROUP_PROJECTION_TOPIC } from "./group/groupProjectionOutbox";
import { SOCIAL_PROJECTION_MAX_ATTEMPTS } from "./outboxRetry";
import { perEnvelopeSink } from "./outboxSink";

describe("SOCIAL_PROJECTION_MAX_ATTEMPTS（SIG-52 review #5）", () => {
  it("覆盖四个投影类 topic，且都不会置 dead", () => {
    expect(Object.keys(SOCIAL_PROJECTION_MAX_ATTEMPTS).sort()).toEqual(
      [DM_FANOUT_TOPIC, GROUP_DIGEST_TOPIC, GROUP_MENTION_TOPIC, GROUP_PROJECTION_TOPIC]
        .map((topic) => topic.name)
        .sort(),
    );
    for (const max of Object.values(SOCIAL_PROJECTION_MAX_ATTEMPTS))
      expect(max).toBe(Number.POSITIVE_INFINITY);
  });

  it("投影一直投不出去：远超默认次数仍在排队，onDead 不被调", async () => {
    const storage = createNodeSqliteStorage();
    migrateChannelSchema(storage, GROUP_SCHEMA_MIGRATIONS, () => new Date(0));
    enqueue(storage.sql, GROUP_MENTION_TOPIC, { recipientId: "u1", delivery: {} } as never, {
      now: 0,
      trace: null,
    });
    const onDead = vi.fn();
    const sink = perEnvelopeSink(() => Promise.reject(new TypeError("inbox down")));
    let now = 0;
    for (let round = 0; round < OUTBOX_DEFAULT_MAX_ATTEMPTS + 3; round += 1) {
      await drainOutbox({
        sql: storage.sql,
        sinks: { [GROUP_MENTION_TOPIC.name]: sink },
        now: () => now,
        maxAttemptsByTopic: SOCIAL_PROJECTION_MAX_ATTEMPTS,
        onDead,
      });
      now += 60 * 60_000;
    }
    expect(onDead).not.toHaveBeenCalled();
    expect(
      storage.sql
        .exec<{ attempts: number; dead_at: number | null }>("SELECT attempts, dead_at FROM outbox")
        .toArray(),
    ).toEqual([{ attempts: OUTBOX_DEFAULT_MAX_ATTEMPTS + 3, dead_at: null }]);
  });
});
