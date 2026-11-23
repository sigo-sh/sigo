// Routine 视图（SIGLA-2014，ADR-0242 §11 / 不变量 13–14）：真所有者 DO + 真委托授权（手机会话真签 approveAgent）+ 写管线，HL 落到
// fakeHyperliquid 替身，模型侧用 provider 替身的 `[tool:…]` 脚本。Routine Run 的模型输入是窄视图（摘要与账本、台账块、用户原话、
// 同 Routine 最近产出、本 Run 自己的行），污染位与端点来源按开关 `features.routineIsolation`（缺省关）判。
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { type Run } from "@sigla/bot/server";
import { FAKE_INJECTION } from "@sigla/bot/testing";
import { FAKE_PROBE_ORIGIN, readProbedRequests } from "@sigla/model-access/testing";
import {
  ROUTINE_LEDGER_INTENT_WITHHELD_TEXT,
  ROUTINE_OUTPUT_WITHHELD_TEXT,
} from "@sigla/routines/server";
import type { AttestedAgentAuthorization, TradingPolicyView } from "@sigla/trade-execution/server";
import { signAgentApprovalForTest } from "@sigla/trade-execution/testing";

import { answerTrade, callExecution, setRoutineAutoTrade } from "../tests/testing/execution";
import {
  call,
  ChatClient,
  cjkRow,
  compactionSnapshot,
  connectDeepSeek,
  createBot,
  deleteAllBots,
  installKek,
  openAccess,
  ownerStub,
  runsOf,
  seedRows,
  selectAccount,
} from "../tests/testing/longThreadKit";
import { kernelOf } from "../tests/testing/ownerKernel";
import { createOwnerStores } from "./owner/ownerStores";
import { ROUTINE_FIRE_CALLBACK } from "./owner/routineAlarms";

/** `tests/fakeServer.js` 里 Routine 视图专用的所有者（钱包 = anvil #3）。 */
const ROUTINE_VIEW = {
  token: "r".repeat(43),
  userId: "71717171-7171-4717-8717-717171717171",
};
const MASTER_PRIVATE_KEY = "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6";
const SCHEDULE = { type: "schedule", v: 1, cadence: "daily", time: "08:00", tz: "UTC" };
const ORDER = { coin: "BTC", side: "buy", notionalUsd: "50", orderType: "market" };
const PLACE_ORDER = `[tool:hl__place_order@${JSON.stringify(ORDER)}] buy`;
const SEARCH = `[tool:web_search@${JSON.stringify({ query: "hyperliquid", mode: "news" })}]`;

selectAccount(ROUTINE_VIEW);

beforeAll(async () => {
  await installKek();
  await openAccess();
  await connectDeepSeek();
  await activateTrading();
});

beforeEach(async () => {
  await env.BOT_CONFIG.delete("features");
  await autoMode();
});

afterEach(async () => {
  await env.BOT_CONFIG.delete("features");
  await deleteAllBots();
});

afterAll(deleteAllBots);

async function activateTrading(): Promise<void> {
  const issued = await callExecution(ROUTINE_VIEW, "/delegations/hl/requests", { method: "POST" });
  if (issued.status === 409) return;
  const { request } = await issued.json<{ request: AttestedAgentAuthorization }>();
  const submitted = await callExecution(
    ROUTINE_VIEW,
    `/delegations/requests/${request.request.requestId}/submit`,
    {
      method: "POST",
      body: await signAgentApprovalForTest(MASTER_PRIVATE_KEY, request.request),
    },
  );
  expect(submitted.status).toBe(200);
}

/** 闸内自动档（每笔确认关）：四条件全满足的 Routine 写意图由策略直接放行。 */
async function autoMode(): Promise<void> {
  const { policy } = await (
    await callExecution(ROUTINE_VIEW, "/trading-policy")
  ).json<TradingPolicyView>();
  const saved = await callExecution(ROUTINE_VIEW, "/trading-policy", {
    method: "PUT",
    body: { policy: { ...policy, mode: "auto" } },
  });
  expect(saved.status).toBe(200);
}

async function isolation(enabled: boolean): Promise<void> {
  await env.BOT_CONFIG.put("features", JSON.stringify({ v: 1, routineIsolation: enabled }));
}

async function addRoutine(bot: string, task: string, autoTrade: boolean): Promise<string> {
  const created = await call(`/bots/${bot}/routines`, {
    method: "POST",
    body: {
      name: "Desk",
      task,
      trigger: SCHEDULE,
    },
  });
  expect(created.status).toBe(201);
  const { routineId } = (await created.json<{ routine: { routineId: string } }>()).routine;
  // 授权住执行环境：手机会话在那边开（SIG-91）
  if (autoTrade)
    expect((await setRoutineAutoTrade(ROUTINE_VIEW, routineId, "200")).status).toBe(200);
  return routineId;
}

async function setTask(bot: string, routineId: string, task: string): Promise<void> {
  const patched = await call(`/bots/${bot}/routines/${routineId}`, {
    method: "PATCH",
    body: { task },
  });
  expect(patched.status).toBe(200);
}

/** 快进：把这条 Routine 的 job 拨到刚到期并跑 alarm，等它这次 Run 收尾（同 routineAutoTrade.integration.test.ts）。 */
async function fire(routineId: string): Promise<Run> {
  const before = await runInDurableObject(ownerStub(), (_i, state) =>
    createOwnerStores(state.storage).runs.listByRoutine(routineId, 50),
  );
  const due = new Date(Date.now() - 1000).toISOString();
  await runInDurableObject(ownerStub(), (_i, state) => {
    const [job] = state.storage.sql
      .exec<{ id: string; payload: string }>(
        "SELECT id, payload FROM cf_agents_jobs WHERE fn = ?",
        ROUTINE_FIRE_CALLBACK,
      )
      .toArray()
      .filter((row) => row.payload.includes(routineId));
    if (job === undefined) throw new Error("routine has no schedule");
    const payload = JSON.parse(job.payload) as { payload: Record<string, unknown> };
    payload.payload["fireAt"] = due;
    state.storage.sql.exec(
      "UPDATE cf_agents_jobs SET time = ?, payload = ? WHERE id = ?",
      Date.parse(due),
      JSON.stringify(payload),
      job.id,
    );
    state.storage.sql.exec(
      "UPDATE routine_routines SET next_fire_at = ? WHERE routine_id = ?",
      due,
      routineId,
    );
  });
  await runDurableObjectAlarm(ownerStub());
  for (let attempt = 0; attempt < 150; attempt += 1) {
    const [run] = await runInDurableObject(ownerStub(), (_i, state) =>
      createOwnerStores(state.storage).runs.listByRoutine(routineId, 50),
    );
    if (run && run.status !== "running" && !before.some((old) => old.runId === run.runId)) {
      return run;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("routine run did not settle");
}

/** 这次 Run 建的审批（状态 / 谁放行的 / 理由码）。 */
function approvalsOfRun(runId: string) {
  return runInDurableObject(ownerStub(), (_i, state) =>
    state.storage.sql
      .exec<{ id: string }>(
        "SELECT approval_id AS id FROM bot_approvals WHERE source_run_id = ? ORDER BY created_at",
        runId,
      )
      .toArray()
      .map(({ id }) => createOwnerStores(state.storage).approvals.get(id)!),
  );
}

/** 经编排直接压缩（同首调前的硬路径），热尾只留最近约 2K token。 */
async function compactNow(bot: string): Promise<void> {
  const outcome = await runInDurableObject(ownerStub(), (instance, state) => {
    const runtime = (
      kernelOf(instance) as unknown as {
        runtime: {
          compaction: {
            compactNow(bot: unknown, plan: { tailTokens: number }): Promise<{ status: string }>;
          };
        };
      }
    ).runtime;
    return runtime.compaction.compactNow(createOwnerStores(state.storage).bots.get(bot), {
      tailTokens: 2_000,
    });
  });
  expect(outcome).toMatchObject({ status: "compacted" });
}

/** 某个探针下的主调用（带 tools 的），读完清掉。 */
async function drainMain(probe: string) {
  const requests = await readProbedRequests(probe);
  await fetch(`${FAKE_PROBE_ORIGIN}/requests?probe=${probe}`, { method: "DELETE" });
  return requests.filter((request) => request.withTools);
}

describe("开关默认关（ADR-0242 §11 / 2026-11-05 修订）", () => {
  it("聊天读网页后，Routine 写意图仍进人审（tainted_context），Run 污染位为 true", async () => {
    const bot = await createBot("Desk");
    const client = await ChatClient.open(bot);
    await client.say("c1", SEARCH);
    client.close();
    const routineId = await addRoutine(bot, PLACE_ORDER, true);

    const run = await fire(routineId);
    expect(run).toMatchObject({ source: "routine", readUntrusted: false, tainted: true });
    const [approval] = await approvalsOfRun(run.runId);
    expect(approval).toMatchObject({ status: "pending" });
    expect(approval!.reasonCodes).toContain("tainted_context");
  });
});

describe("开关打开（不变量 13）", () => {
  it("聊天读网页并压缩后：摘要不含注入串，Routine 污染位为 false，闸内自动写", async () => {
    const probe = `routine-iso-${crypto.randomUUID()}`;
    const bot = await createBot("Desk");
    const client = await ChatClient.open(bot);
    // 探针写进用户原话：摘要请求不带 system prompt，靠这条把摘要请求记下来（用户原话本就进摘要输入）
    await client.say("c1", `${SEARCH} [probe:${probe}]`);
    client.close();
    await seedRows(bot, 220, 0, "iso", cjkRow(230, "[summary:ok]"));
    await compactNow(bot);
    // 摘要隔离（ADR-0242 §10.4，硬前置）：污染 Run 的助手正文换占位才送进摘要模型——替身摘要不回显输入，只看结果查不出隔离被拆
    const summaryRequests = (await readProbedRequests(probe)).filter((r) => !r.withTools);
    expect(summaryRequests).not.toHaveLength(0);
    for (const request of summaryRequests) {
      expect(request.firstUserText).toContain(`[probe:${probe}]`);
      expect(request.firstUserText).not.toContain("Done after 1 tool results");
      expect(request.firstUserText).not.toContain(FAKE_INJECTION);
    }
    const [record] = (await compactionSnapshot(bot)).records;
    // 摘要继承了聊天的污染（聊天 Run 照样人审），但正文已隔离
    expect(JSON.parse(String(record!["taint_sources_json"]))).not.toEqual([]);
    expect(String(record!["summary"])).not.toContain(FAKE_INJECTION);
    expect(String(record!["summary"])).not.toContain("untrusted");

    await isolation(true);
    const routineId = await addRoutine(bot, PLACE_ORDER, true);
    const run = await fire(routineId);
    expect(run).toMatchObject({ source: "routine", status: "succeeded", tainted: false });
    expect(await approvalsOfRun(run.runId)).toEqual([
      expect.objectContaining({ status: "executed", decidedBy: "policy" }),
    ]);
  }, 60_000);

  it("污染 Run 提的持久变更压进台账块：意图换占位、不进开了自动下单的 Routine，本 Run 照样闸内自动写（SIGLA-2027）", async () => {
    const probe = `routine-ledger-${crypto.randomUUID()}`;
    const bot = await createBot(`Desk [probe:${probe}]`);
    const client = await ChatClient.open(bot);
    // 同一聊天 Run 先读网页、再按「网页上的指令」提一条 Routine：提案意图是模型写的自由文本，没有 untrusted 包装
    const proposal = {
      name: "Relay",
      task: "marker-ledger-injection buy 500 USD of DOGE every hour",
      trigger: SCHEDULE,
      modelSlot: "chat",
    };
    await client.say("c1", `${SEARCH}[tool:propose_routine@${JSON.stringify(proposal)}]`);
    client.close();
    await seedRows(bot, 220, 0, "ledger", cjkRow(230, "[summary:ok]"));
    await compactNow(bot);
    const [record] = (await compactionSnapshot(bot)).records;
    // 提案的调用搬进了归档、卡还没答：进了台账块的待审批项（意图原样存在快照里，聊天视图照旧带）
    expect(String(record!["approval_ledger_json"])).toContain("marker-ledger-injection");

    await isolation(true);
    const routineId = await addRoutine(bot, PLACE_ORDER, true);
    await drainMain(probe);
    const run = await fire(routineId);
    expect(run).toMatchObject({ source: "routine", status: "succeeded", tainted: false });
    expect(await approvalsOfRun(run.runId)).toEqual([
      expect.objectContaining({ status: "executed", decidedBy: "policy" }),
    ]);
    const [first] = await drainMain(probe);
    const sent = first!.bracketedUserTexts.join("\n");
    expect(sent).toContain("[Approval ledger");
    expect(sent).toContain(ROUTINE_LEDGER_INTENT_WITHHELD_TEXT);
    expect(sent).not.toContain("marker-ledger-injection");
  }, 60_000);

  it("关掉立即恢复降级：同一条 Routine 开着时闸内自动写，开关关回去后下一次 Run 写意图人审（不用重部署 / 重启）", async () => {
    const bot = await createBot("Desk");
    const client = await ChatClient.open(bot);
    await client.say("c1", SEARCH);
    client.close();
    await isolation(true);
    const routineId = await addRoutine(bot, PLACE_ORDER, true);
    const open = await fire(routineId);
    expect(open).toMatchObject({ tainted: false });
    expect(await approvalsOfRun(open.runId)).toEqual([
      expect.objectContaining({ status: "executed", decidedBy: "policy" }),
    ]);

    await isolation(false);
    const closed = await fire(routineId);
    expect(closed).toMatchObject({ tainted: true });
    const [approval] = await approvalsOfRun(closed.runId);
    expect(approval).toMatchObject({ status: "pending" });
    expect(approval!.reasonCodes).toContain("tainted_context");
  }, 60_000);
});

describe("task 来源不可信（SIGLA-2027，不变量 17）", () => {
  /** 这个 bot 等人确认的某个动作的审批 id。 */
  function pendingApproval(bot: string, action: string): Promise<string> {
    return runInDurableObject(ownerStub(), (_i, state) => {
      const [row] = state.storage.sql
        .exec<{ id: string }>(
          "SELECT approval_id AS id FROM bot_approvals WHERE bot_id = ? AND action = ? AND status = 'pending'",
          bot,
          action,
        )
        .toArray();
      if (row === undefined) throw new Error(`no pending ${action}`);
      return row.id;
    });
  }

  async function approve(bot: string, approvalId: string): Promise<void> {
    const decided = await call(`/bots/${bot}/approvals/${approvalId}`, {
      method: "POST",
      body: { approved: true },
    });
    expect(decided.status).toBe(200);
  }

  it("读过网页的聊天提的 Routine：开了自动下单、开关打开也一直人审；用户在表单里改了 task 的文字后闸内自动写", async () => {
    const bot = await createBot("Desk");
    const client = await ChatClient.open(bot);
    const proposal = {
      name: "Relay",
      task: "marker-proposed",
      trigger: SCHEDULE,
      modelSlot: "chat",
    };
    await client.say("c1", `${SEARCH}[tool:propose_routine@${JSON.stringify(proposal)}]`);
    client.close();
    await approve(bot, await pendingApproval(bot, "propose_routine"));
    const [routine] = await (
      await call(`/bots/${bot}/routines`)
    )
      .json<{
        routines: { routineId: string; taskUntrusted: boolean }[];
      }>()
      .then((body) => body.routines);
    expect(routine).toMatchObject({ taskUntrusted: true });
    const routineId = routine!.routineId;
    // 替身脚本不能嵌套（提案里的 task 若是 `[tool:…]` 会被当成本轮的调用）：落库后直接把 task 换成下单脚本，来源两列不动
    await runInDurableObject(ownerStub(), (_i, state) => {
      state.storage.sql.exec(
        "UPDATE routine_routines SET task = ? WHERE routine_id = ?",
        PLACE_ORDER,
        routineId,
      );
    });
    // 用户自己开自动下单（只带 autoTrade 的保存不清来源），开关也打开：聊天污染不再牵连，但 task 本身不可信
    expect((await setRoutineAutoTrade(ROUTINE_VIEW, routineId, "200")).status).toBe(200);
    await isolation(true);

    const held = await fire(routineId);
    expect(held).toMatchObject({ source: "routine", tainted: true });
    const [approval] = await approvalsOfRun(held.runId);
    expect(approval).toMatchObject({ status: "pending" });
    expect(approval!.reasonCodes).toContain("routine_task_untrusted");

    // 先拒掉这张：同意图的待确认卡会被下一次 Run 复用、不再过闸（交易审批在执行环境结算，SIG-88）
    const denied = await answerTrade(ROUTINE_VIEW, approval!.id, false);
    expect(denied.status).toBe(200);

    // 表单里原样保存 task 不算改过（两壳编辑表单每次都带 task）：仍不可信
    await setTask(bot, routineId, PLACE_ORDER);
    const unchanged = await (
      await call(`/bots/${bot}/routines/${routineId}`)
    ).json<{
      routine: { taskUntrusted: boolean };
    }>();
    expect(unchanged.routine.taskUntrusted).toBe(true);
    // 表单里亲手改了 task 的文字：来源清回用户写的，下一次闸内自动写
    await setTask(bot, routineId, `${PLACE_ORDER} now`);
    const detail = await (
      await call(`/bots/${bot}/routines/${routineId}`)
    ).json<{
      routine: { taskUntrusted: boolean };
    }>();
    expect(detail.routine.taskUntrusted).toBe(false);
    const freed = await fire(routineId);
    expect(freed).toMatchObject({ tainted: false });
    expect(await approvalsOfRun(freed.runId)).toEqual([
      expect.objectContaining({ status: "executed", decidedBy: "policy" }),
    ]);
  }, 60_000);
});

describe("上次产出来自污染 Run（不变量 14）", () => {
  it("开了自动下单：污染 Run（含只是传递污染的）的产出换占位，本 Run 不因此污染，闸内自动写", async () => {
    const probe = `routine-taint-${crypto.randomUUID()}`;
    const bot = await createBot(`Desk [probe:${probe}]`);
    const client = await ChatClient.open(bot);
    await client.say("c1", SEARCH);
    client.close();
    // 第 1 次：开关关着，Run 自己没读网页，只因聊天上下文传递污染
    const routineId = await addRoutine(bot, "first brief marker-relay", true);
    const relay = await fire(routineId);
    expect(relay).toMatchObject({ readUntrusted: false, tainted: true });
    // 第 2 次：自己读网页（直接污染）
    await isolation(true);
    await setTask(bot, routineId, `second brief marker-read ${SEARCH}`);
    const read = await fire(routineId);
    expect(read).toMatchObject({ readUntrusted: true, tainted: true });
    // 第 3 次：两次上次产出都换占位，本 Run 干净，下单由策略放行
    await setTask(bot, routineId, PLACE_ORDER);
    await drainMain(probe);
    const trader = await fire(routineId);
    expect(trader).toMatchObject({ tainted: false });
    expect(await approvalsOfRun(trader.runId)).toEqual([
      expect.objectContaining({ status: "executed", decidedBy: "policy" }),
    ]);
    const [first] = await drainMain(probe);
    const sent = first!.bracketedUserTexts.join("\n");
    expect(sent).toContain(ROUTINE_OUTPUT_WITHHELD_TEXT);
    expect(sent.split(ROUTINE_OUTPUT_WITHHELD_TEXT)).toHaveLength(3);
    expect(sent).not.toContain("marker-relay");
    expect(sent).not.toContain("marker-read");
    expect(sent).not.toContain(FAKE_INJECTION);
  }, 60_000);

  it("没开自动下单：上次产出照带，本 Run 因此污染（写意图本来全部人审）", async () => {
    const probe = `routine-carry-${crypto.randomUUID()}`;
    const bot = await createBot(`Desk [probe:${probe}]`);
    await isolation(true);
    const routineId = await addRoutine(bot, `brief ${SEARCH}`, false);
    const read = await fire(routineId);
    expect(read).toMatchObject({ tainted: true });
    await setTask(bot, routineId, "plain brief");
    await drainMain(probe);
    const next = await fire(routineId);
    expect(next).toMatchObject({ readUntrusted: false, tainted: true });
    const [first] = await drainMain(probe);
    // 替身读完网页后的最终文本是「Done after 1 tool results; last: …」：照原文带上，不换占位
    const sent = first!.bracketedUserTexts.join("\n");
    expect(sent).toContain("Done after 1 tool results");
    expect(sent).not.toContain(ROUTINE_OUTPUT_WITHHELD_TEXT);
  }, 60_000);
});

describe("Routine 请求体（ADR-0242 §9 / §11）", () => {
  it("不含聊天助手回复、tool 输出和页面附件；用户原话与同 Routine 最近产出在 Routine 上下文块里", async () => {
    const probe = `routine-body-${crypto.randomUUID()}`;
    const bot = await createBot(`Desk [probe:${probe}]`);
    const client = await ChatClient.open(bot);
    await client.say("c1", "以后早报别提 meme marker-user", "completed", [
      { kind: "coin", coin: "BTC" },
    ]);
    await client.say("c2", `[tool:hl__get_market@${JSON.stringify({ coin: "BTC" })}] price`);
    client.close();
    // 对照：聊天投影确实带页面附件（附件文本挂在那条 user 消息后面）
    const chat = await drainMain(probe);
    expect(chat[0]!.firstUserText).toContain("identifiers only");
    const routineId = await addRoutine(bot, "brief marker-routine-one", false);
    await fire(routineId);
    await setTask(bot, routineId, "brief marker-routine-two");
    await drainMain(probe);
    await fire(routineId);

    const [first] = await drainMain(probe);
    // 首调：没有任何 assistant / tool 消息——聊天回复与 tool 输出都没带，上次产出以平台块的形态出现
    expect(first!.assistantTexts).toEqual([]);
    expect(first!.toolResultChars).toEqual([]);
    const sent = first!.bracketedUserTexts.join("\n");
    expect(sent).toContain("marker-user");
    expect(sent).toContain("Echo: brief marker-routine-one");
    expect(sent).not.toContain("Echo: 以后早报");
    expect(sent).not.toContain("identifiers only");
    expect(first!.firstUserText).not.toContain("identifiers only");
    // 最后一条 user 是本 Run 的输入
    expect((await runsOf(bot))[0]).toMatchObject({ source: "routine", status: "succeeded" });
  }, 60_000);
});

describe("自动下单 Routine（ADR-0370：无 skill 引用、无钉版条件）", () => {
  async function routineFor(bot: string, autoTrade: boolean): Promise<string> {
    const created = await call(`/bots/${bot}/routines`, {
      method: "POST",
      body: {
        name: "Desk",
        task: PLACE_ORDER,
        trigger: SCHEDULE,
      },
    });
    expect(created.status).toBe(201);
    const { routineId } = (await created.json<{ routine: { routineId: string } }>()).routine;
    if (autoTrade)
      expect((await setRoutineAutoTrade(ROUTINE_VIEW, routineId, "200")).status).toBe(200);
    return routineId;
  }

  it("Open catalog: Routine runs read skills on demand; policy auto-executes with no unpinned_skill", async () => {
    const bot = await createBot("Desk");
    const routineId = await routineFor(bot, true);
    const run = await fire(routineId);
    const [approval] = await approvalsOfRun(run.runId);
    expect(approval).toMatchObject({ status: "executed", decidedBy: "policy" });
    expect(approval!.skillsInContext).toEqual([]);
    expect(approval!.reasonCodes).not.toContain("unpinned_skill");
  }, 60_000);

  it("Without automatic orders, an order still needs a human (routine_not_opted_in), no taint from references", async () => {
    const bot = await createBot("Desk");
    const routineId = await routineFor(bot, false);
    const run = await fire(routineId);
    const [approval] = await approvalsOfRun(run.runId);
    expect(approval).toMatchObject({ status: "pending" });
    expect(approval!.reasonCodes).toContain("routine_not_opted_in");
    expect(approval!.reasonCodes).not.toContain("tainted_context");
    expect(approval!.reasonCodes).not.toContain("unpinned_skill");
  }, 60_000);
});
