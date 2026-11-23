// 热尾摆设行（SIGLA-2015 从 longThreadKit 拆出）：逐条经 SDK 追加 / 一年线程批量灌库 / 摆设正文。只被 *.integration.test.ts 引用。
import { runInDurableObject } from "cloudflare:test";

import { createOwnerStores } from "../../src/owner/ownerStores";
import { evict, ownerStub } from "./longThreadAccount";
import { kernelOf } from "./ownerKernel";

/** 一行热尾消息（只有正文）。 */
export interface SeedRow {
  readonly id: string;
  readonly role: "user" | "assistant";
  readonly text: string;
}

/**
 * 测试摆设：经热尾 Session 句柄直接追加 `count` 行（user / assistant 交替，id `seed-0000` 起），模拟已结算的旧轮次（没有 Run 记录）。
 * `text` 缺省是一行约 30 token 的 ASCII。
 */
export function seedRows(
  botId: string,
  count: number,
  from = 0,
  prefix = "seed",
  text: (i: number) => string = (i) => `message ${String(i)} ${"y".repeat(200)}`,
): Promise<void> {
  return seedTurns(
    botId,
    Array.from({ length: count }, (_, offset) => {
      const i = from + offset;
      return { id: seedId(i, prefix), role: i % 2 === 0 ? "user" : "assistant", text: text(i) };
    }),
  );
}

/** 测试摆设：经热尾 Session 句柄按给定角色逐行追加（没有 Run 记录），一年线程灌库用。 */
export function seedTurns(botId: string, rows: readonly SeedRow[]): Promise<void> {
  return runInDurableObject(ownerStub(), async (instance, state) => {
    const runtime = (
      kernelOf(instance) as unknown as {
        runtime: {
          hotSessionHandle(
            bot: unknown,
          ): Promise<{ appendMessage(message: unknown): Promise<unknown> }>;
        };
      }
    ).runtime;
    const handle = await runtime.hotSessionHandle(createOwnerStores(state.storage).bots.get(botId));
    for (const row of rows) {
      await handle.appendMessage({
        id: row.id,
        role: row.role,
        parts: [{ type: "text", text: row.text }],
      });
    }
  });
}

/**
 * 一年线程灌库（SIGLA-2015）：一个事务内按 SDK `SessionsCore.append` 同形直接写热尾消息表，接在当前叶子后面，写完驱逐清掉 SDK 与
 * 编排的内存缓存（叶子 / 路径估算）。逐条 `appendMessage` 每行都触发监听器重读路径，灌 8K 行是平方级（实测 2K 行时 500 行 7.5 s）。
 * 不建 FTS 行（阶段一不搜索），不写分块（单行正文远小于 1.5MB 内联上限）。
 */
export async function bulkSeedTurns(botId: string, rows: readonly SeedRow[]): Promise<void> {
  const encoded = await Promise.all(
    rows.map(async (row) => {
      const json = JSON.stringify({
        id: row.id,
        role: row.role,
        parts: [{ type: "text", text: row.text }],
      });
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(json));
      const hash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
      return { ...row, json, hash };
    }),
  );
  await runInDurableObject(ownerStub(), (_instance, state) => {
    const sql = state.storage.sql;
    const session = `bot-${botId}`;
    const tail = sql
      .exec<{ id: string; seq: number }>(
        "SELECT id, seq FROM cf_agents_session_messages WHERE session_id = ? ORDER BY seq DESC LIMIT 1",
        session,
      )
      .toArray()[0];
    let parent: string | null = tail?.id ?? null;
    let seq = (tail?.seq ?? 0) + 1;
    state.storage.transactionSync(() => {
      for (const row of encoded) {
        sql.exec(
          `INSERT INTO cf_agents_session_messages
             (session_id, id, seq, parent_id, role, content, content_chunks, token_estimate, created_at, content_hash)
           VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
          session,
          row.id,
          seq,
          parent,
          row.role,
          row.json,
          Math.ceil(row.json.length / 4),
          Date.now(),
          row.hash,
        );
        parent = row.id;
        seq += 1;
      }
    });
  });
  await evict();
}

export const seedId = (i: number, prefix = "seed") => `${prefix}-${String(i).padStart(4, "0")}`;

/**
 * 一行约 `tokens` 的汉字摆设正文（0.58 token / 字），带上标记。`shortUser` = user 行（偶数行）只写序号、每 40 行带一次标记：降级格式的
 * 欠账段只留最新 2K 的用户原话，长 user 行会把更早的真用户消息挤出去（助手行在没有 Run 记录时按污染隔离，标记只能放 user 行）。
 */
export function cjkRow(
  tokens: number,
  marks = "",
  options: { readonly shortUser?: boolean } = {},
): (i: number) => string {
  const body = "仓位价格风险杠杆止损盈亏资金费率".repeat(Math.ceil(tokens / 0.58 / 16));
  const long = Array.from(body)
    .slice(0, Math.trunc(tokens / 0.58))
    .join("");
  return (i) =>
    options.shortUser === true && i % 2 === 0
      ? `第${String(i)}问${i % 40 === 0 ? ` ${marks}` : ""}`
      : `第${String(i)}段 ${marks} ${long}`;
}
