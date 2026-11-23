// 审批台账块 × workerd（SIGLA-2011，ADR-0242 不变量 9–11）：回执锚点被压缩搬进归档后模型从台账块看到它（意图取 `approvals` 表）；待审批卡
// 的调用被搬走后批准照常执行、回执原地可见、下一次压缩进台账；台账块在两次压缩之间逐字节不变；`listResolved` 只按可见锚点查。
// 所有者接 BYOK DeepSeek（「l」账户），provider 出站落替身；压缩用低阈值（一批摆设行即越过硬上限，首调前同步压缩）。
import { runInDurableObject } from "cloudflare:test";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { type Approval } from "@sigla/bot/server";
import {
  FAKE_PROBE_ORIGIN,
  readProbedRequests,
  type ProbedRequest,
} from "@sigla/model-access/testing";

import {
  call,
  ChatClient,
  cjkRow,
  compactionSettled,
  connectDeepSeek,
  createBot,
  deleteAllBots,
  installKek,
  openAccess,
  ownerStub,
  seedRows,
  setContextBudget,
} from "../tests/testing/longThreadKit";
import { createOwnerStores } from "./owner/ownerStores";

const LOW = { softTokens: 50_000, hardTokens: 70_000, tailTokens: 2_000 };
const PROPOSAL = {
  name: "BTC 60k",
  task: "Explain the drop",
  trigger: {
    type: "condition",
    v: 1,
    intervalMin: 15,
    conditions: [{ kind: "price_cross", v: 1, coin: "BTC", direction: "below", price: "60000" }],
  },
  modelSlot: "check",
};
const LEDGER_HEADER = "[Approval ledger, recorded by the app (not written by the user)]";
const RECEIPT_HEADER = "[Approval receipt, recorded by the app (not written by the user)]";

beforeAll(async () => {
  await installKek();
  await openAccess();
  await connectDeepSeek();
  await setContextBudget({ byok: LOW });
});

afterEach(deleteAllBots);
afterAll(() => setContextBudget(null));

/** 一个带探针的 bot（标记进 system prompt，主调用每次都带）。 */
async function probedBot(name: string) {
  const probe = `${name}-${crypto.randomUUID()}`;
  const bot = await createBot(`[probe:${probe}]`);
  return { probe, bot, client: await ChatClient.open(bot) };
}

/** 探针日志里最近一次主调用（带 tools）+ 期间的摘要请求（不带），读完清掉。 */
async function drainProbe(
  probe: string,
): Promise<{ main: ProbedRequest; summaries: ProbedRequest[] }> {
  const requests = await readProbedRequests(probe);
  await fetch(`${FAKE_PROBE_ORIGIN}/requests?probe=${probe}`, { method: "DELETE" });
  const main = requests.filter((request) => request.withTools).at(-1);
  if (main === undefined) throw new Error("no main call probed");
  return { main, summaries: requests.filter((request) => !request.withTools) };
}

const lastMainRequest = async (probe: string) => (await drainProbe(probe)).main;

const ledgerOf = (request: ProbedRequest) =>
  request.bracketedUserTexts.filter((text) => text.startsWith(LEDGER_HEADER));
const inlineReceiptsOf = (request: ProbedRequest) =>
  request.bracketedUserTexts.filter((text) => text.startsWith(RECEIPT_HEADER));

function approvalsOf(bot: string): Promise<Approval[]> {
  return runInDurableObject(ownerStub(), (_i, state) =>
    state.storage.sql
      .exec<{ approval_id: string }>(
        "SELECT approval_id FROM bot_approvals WHERE bot_id = ? ORDER BY rowid",
        bot,
      )
      .toArray()
      .map((row) => createOwnerStores(state.storage).approvals.get(row.approval_id)!),
  );
}

/** 发提案：tool 立即回 awaiting_approval，这一轮照常收尾；回这张卡的审批。 */
async function propose(client: ChatClient, bot: string, requestId: string): Promise<Approval> {
  await client.say(requestId, `[tool:propose_routine@${JSON.stringify(PROPOSAL)}]`);
  const pending = (await approvalsOf(bot)).filter((approval) => approval.status === "pending");
  expect(pending).toHaveLength(1);
  return pending[0]!;
}

function approve(bot: string, approvalId: string, routine?: unknown) {
  return call(`/bots/${bot}/approvals/${approvalId}`, {
    method: "POST",
    body: routine === undefined ? { approved: true } : { approved: true, routine },
  });
}

let generation = 0;
/** 灌一批没有 Run 的旧轮次（带替身摘要标记），再说一句：首调前越过硬上限、同步压缩，等它收尾。 */
async function compactWith(bot: string, client: ChatClient, probe: string): Promise<void> {
  generation += 1;
  await seedRows(
    bot,
    220,
    0,
    `g${String(generation)}`,
    cjkRow(230, `[summary:ok] [probe:${probe}]`),
  );
  await client.say(`go-${String(generation)}`, "继续");
  await compactionSettled(bot);
}

describe("审批台账块（ADR-0242 不变量 9 / 10）", () => {
  it("锚点搬走后，模型请求体的台账块里有该回执；带修改批准的显示表里的意图，不是模型原提案", async () => {
    const { probe, bot, client } = await probedBot("ledger-edit");
    const card = await propose(client, bot, "p1");
    const edited = { ...PROPOSAL, name: "BTC 55k" };
    const answered = await approve(bot, card.id, edited);
    expect(answered.status).toBe(200);
    expect(await answered.json()).toMatchObject({ approval: { status: "executed" } });
    const [settled] = await approvalsOf(bot);
    expect(settled?.intent).toMatchObject({ name: "BTC 55k" });

    // 锚点（批准那一刻的线程末条）还在热尾：回执原地插回，没有台账块
    await client.say("before", "看一下");
    const before = await lastMainRequest(probe);
    expect(ledgerOf(before)).toEqual([]);
    expect(inlineReceiptsOf(before)).toEqual([expect.stringContaining(`approval ${card.id}`)]);

    await compactWith(bot, client, probe);
    client.close();
    const after = await lastMainRequest(probe);
    // 锚点已搬进归档：原地回执没了，回执进台账块（紧跟摘要之后），意图是表里改过的那份
    expect(inlineReceiptsOf(after)).toEqual([]);
    expect(after.bracketedUserTexts[0]).toContain(
      "[Earlier conversation, compacted by the platform]",
    );
    const [ledger] = ledgerOf(after);
    expect(after.bracketedUserTexts[1]).toBe(ledger);
    expect(ledger).toContain(`approval ${card.id}`);
    expect(ledger).toContain("The user approved it and it was carried out.");
    expect(ledger).toContain('"name":"BTC 55k"');
    expect(ledger).not.toContain('"name":"BTC 60k"');
  }, 60_000);

  it("待审批卡的调用被搬走后：台账块记意图与 deadline；批准照常执行、回执原地可见，台账块逐字节不变；下一次压缩回执进台账", async () => {
    const { probe, bot, client } = await probedBot("ledger-pending");
    const card = await propose(client, bot, "p1");
    await compactWith(bot, client, probe);
    const first = await lastMainRequest(probe);
    const [ledger] = ledgerOf(first);
    expect(ledger).toContain(`approval ${card.id}`);
    expect(ledger).toContain('"name":"BTC 60k"');
    expect(ledger).toContain(`Deadline: ${new Date(card.deadline).toISOString()}`);
    expect(ledger).not.toContain("Settled (oldest first):");

    // 提案那一轮（tool part）已在归档里，批准照常执行
    const answered = await approve(bot, card.id);
    expect(answered.status).toBe(200);
    expect(await answered.json()).toMatchObject({
      approval: { status: "executed", result: { ok: true, name: "BTC 60k" } },
    });

    // 两次压缩之间：台账块逐字节不变（保前缀），新回执原地出现在锚点之后
    await client.say("after", "好了吗");
    const between = await lastMainRequest(probe);
    expect(ledgerOf(between)).toEqual([ledger]);
    expect(inlineReceiptsOf(between)).toEqual([expect.stringContaining(`approval ${card.id}`)]);

    // 下一次压缩搬走锚点：回执进台账，待审批项移出
    await compactWith(bot, client, probe);
    client.close();
    const { main: second, summaries } = await drainProbe(probe);
    // 调用在第一次压缩时已搬走、锚点这次才搬：结论也进这次的摘要输入（台账只留最近 N 条，滚出去也不丢）
    expect(summaries).toHaveLength(1);
    expect(summaries[0]!.writeLines).toEqual([
      expect.stringMatching(
        /^\[回执 propose_routine\] 意图已隔离 \{"ok":true,.*"name":"BTC 60k".*\} 用户审批：已执行$/,
      ),
    ]);
    expect(inlineReceiptsOf(second)).toEqual([]);
    const [next] = ledgerOf(second);
    expect(next).toContain("Settled (oldest first):");
    expect(next).toContain(`approval ${card.id}`);
    expect(next).toContain("The user approved it and it was carried out.");
    expect(next).not.toContain("Not settled at the snapshot");
  }, 90_000);
});

describe("listResolved 只按可见锚点查（ADR-0242 不变量 11）", () => {
  it("一年线程量级（2 万张已结算审批）：读的行数随窗口大小、不随审批总数增长，走 bot_approvals_bot_receipt_anchor", async () => {
    const bot = await createBot("Receipts");
    const measured = await runInDurableObject(ownerStub(), (_i, state) => {
      const sql = state.storage.sql;
      for (let i = 0; i < 20_000; i += 1) {
        sql.exec(
          `INSERT INTO bot_approvals (approval_id, bot_id, kind, action, intent_hash, intent_json, source_tool_call_id,
             reason_codes_json, deadline, status, decided_by, receipt_after_message_id, created_at, updated_at, resolved_at)
           VALUES (?, ?, 'persistent_change', 'propose_routine', ?, '{}', ?, '[]', 0, 'executed', 'web', ?, ?, ?, ?)`,
          `metric-${String(i)}`,
          bot,
          `h-${String(i)}`,
          `call-${String(i)}`,
          `anchor-${String(i)}`,
          "2026-01-01T00:00:00.000Z",
          "2026-01-01T00:00:00.000Z",
          `2026-01-01T00:00:00.${String(i % 1000).padStart(3, "0")}Z`,
        );
      }
      // 记下仓储发出的每个游标：查询结束后读 `rowsRead`
      const cursors: SqlStorageCursor<Record<string, SqlStorageValue>>[] = [];
      const counted = {
        sql: {
          exec: (query: string, ...bindings: unknown[]) => {
            const cursor = sql.exec(query, ...bindings);
            cursors.push(cursor);
            return cursor;
          },
        },
      } as unknown as DurableObjectStorage;
      const window = ["anchor-19998", "anchor-19999", "absent"];
      const hits = createOwnerStores(counted)
        .approvals.listResolved(bot, window)
        .map((approval) => approval.id);
      const rowsRead = cursors.reduce((sum, cursor) => sum + cursor.rowsRead, 0);
      const plan = sql
        .exec<{ detail: string }>(
          `EXPLAIN QUERY PLAN SELECT approval_id FROM bot_approvals
           WHERE bot_id = ? AND receipt_after_message_id IN (SELECT value FROM json_each(?))
             AND resolved_at IS NOT NULL`,
          bot,
          JSON.stringify(window),
        )
        .toArray()
        .map((row) => row.detail)
        .join(" | ");
      sql.exec("DELETE FROM bot_approvals WHERE approval_id LIKE 'metric-%'");
      return { hits, rowsRead, plan };
    });
    expect(measured.hits).toEqual(["metric-19998", "metric-19999"]);
    // 2 张命中 + json_each 的 3 个值；全表扫会是 2 万量级
    expect(measured.rowsRead).toBeLessThanOrEqual(10);
    expect(measured.plan).toContain("bot_approvals_bot_receipt_anchor");
    expect(measured.plan).not.toMatch(/SCAN approvals(?! USING)/);
  }, 60_000);
});
