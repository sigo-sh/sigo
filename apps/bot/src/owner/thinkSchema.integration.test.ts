// SDK 私有表结构断言（SIGLA-2004，草案出自 SIGLA-1981 `research/bot-cold-archive-verify`；ADR-0242「接受写 SDK 的 4 张私有表」）。
// 冷归档搬家直接写 Think 的私有表；升级 `agents` 时表结构一变这里就红，不会静默搬错。
import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import { kernelOf } from "../../tests/testing/ownerKernel";
import type { BotOwner } from "./BotOwner";

/** 每张表的 [列名, 主键序号]：`session_id` 必须是主键成员（搬家靠它换 session），消息表还要 `parent_id`。 */
const EXPECTED: Record<string, readonly (readonly [string, number])[]> = {
  cf_agents_session_messages: [
    ["session_id", 1],
    ["id", 2],
    ["seq", 0],
    ["parent_id", 0],
    ["type", 0],
    ["role", 0],
    ["content", 0],
    ["content_chunks", 0],
    ["token_estimate", 0],
    ["created_at", 0],
    ["content_hash", 0],
  ],
  cf_agents_session_message_chunks: [
    ["session_id", 1],
    ["id", 2],
    ["idx", 3],
    ["content", 0],
  ],
  cf_agents_session_attachment_refs: [
    ["session_id", 1],
    ["message_id", 2],
    ["hash", 3],
  ],
};

/** `BotOwner.runtime` 是私有字段；这里只为读 SDK 建表的副作用伸进去，别的测试不要照抄。 */
interface HarnessHandle {
  readonly runtime: {
    readonly harness: {
      session(name: string): {
        messages(): Promise<unknown>;
        search(query: string): Promise<unknown>;
      };
    };
  };
}

describe("Think 私有表结构（冷归档搬家的依赖）", () => {
  it("列与主键未变；FTS 表的 session_id、id 不进索引", async () => {
    const stub = env.BOT_OWNER.getByName(
      "schema-contract",
    ) as unknown as DurableObjectStub<BotOwner>;
    await runInDurableObject(stub, async (instance, state) => {
      const { harness } = (kernelOf(instance) as unknown as HarnessHandle).runtime;
      const session = harness.session("schema-contract-session");
      await session.messages();
      await session.search("bootstrap"); // 首次 search 才建 FTS 表
      const sql = state.storage.sql;
      for (const [table, expected] of Object.entries(EXPECTED)) {
        const actual = sql
          .exec<{ name: string; pk: number }>(`PRAGMA table_info("${table}")`)
          .toArray()
          .map((column) => [column.name, column.pk] as const);
        expect(new Map(actual), table).toEqual(new Map(expected));
      }
      const fts = sql
        .exec<{ sql: string }>("SELECT sql FROM sqlite_master WHERE name = 'cf_agents_session_fts'")
        .one().sql;
      expect(fts).toMatch(/session_id\s+UNINDEXED/i);
      expect(fts).toMatch(/\bid\s+UNINDEXED/i);
    });
  });
});
