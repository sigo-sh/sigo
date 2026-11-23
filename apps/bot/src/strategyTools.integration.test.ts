// 策略脚本 tool（SIGLA-1876，ADR-0231）：Bot 经 service binding 调 strategy Worker，所有者身份由 Bot 给；存版本 / 跑回测
// 借用 read——不建审批、结果直接进线程（回测卡）；Routine 来源也能用。模拟部署管理（SIGLA-1880）是 persistent_change：调用只建
// 确认卡，用户批准后才经 strategy Worker 执行，Routine 来源同样只进卡。模型侧用 provider 替身的 `[tool:NAME@{json}]` 脚本，
// strategy Worker 由 tests/fakeStrategy.js 顶替（真入口由 apps/strategy 的 strategyRpc*.integration.test.ts 覆盖）。
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { type Run, type RunToolCall } from "@sigla/bot/server";
import { fakeApiKey } from "@sigla/model-access/testing";
import type { BotPushIntent } from "@sigla/notifications/contract";

import { answerTrade, eventually } from "../tests/testing/execution";
import { preloadDeferredTools } from "../tests/testing/loadedTools";
import { isThreadFrame, mergedThread } from "../tests/testing/threadFrames";
import type { BotOwner } from "./owner/BotOwner";
import { createOwnerStores } from "./owner/ownerStores";
import { ROUTINE_FIRE_CALLBACK } from "./owner/routineAlarms";

const ORIGIN = "https://bot.testnet.sigla.pro";
/** 本文件专用的所有者（tests/fakeServer.js）：DO 存储跨测试文件保留，与别的文件的所有者分开。 */
const OWNER = { token: "5".repeat(43), userId: "55555555-5555-4555-8555-555555555555" };
/** 同一所有者的 web 会话（tests/fakeServer.js）：开实盘的确认卡在这里批准会被拒（SIGLA-2056）。 */
const OWNER_WEB_TOKEN = "Q".repeat(43);
const LOCAL_KEK = `1:${btoa(String.fromCharCode(...new Uint8Array(32).fill(42)))}`;
/** tests/fakeStrategy.js 固定回的 id。 */
const FAKE_VERSION_ID = "44444444-4444-4444-8444-444444444444";
const FAKE_BACKTEST_ID = "11111111-1111-4111-8111-111111111111";
/** fakeStrategy.js 收到这个版本 id 就抛错（模拟 strategy Worker 不可达）。 */
const UNREACHABLE_VERSION_ID = "99999999-9999-4999-8999-999999999999";
/** fakeStrategy.js 的模拟部署：运行中的、已停止的；换版本的目标 v2。 */
const DEPLOYMENT_ID = "77777777-7777-4777-8777-777777777777";
const STOPPED_DEPLOYMENT_ID = "88888888-8888-4888-8888-888888888888";
/** fakeStrategy.js：运行中、但停止时没有最新价（执行回 no_price）。 */
const NO_PRICE_DEPLOYMENT_ID = "33333333-3333-4333-8333-333333333333";
const NEXT_VERSION_ID = "66666666-6666-4666-8666-666666666666";

const SOURCE = 'const length = input.int("RSI length", 14);\nconst rsi = ta.rsi(close, length);';
const SAVE = `[tool:save_strategy_version@${JSON.stringify({ name: "BTC RSI dip", source: SOURCE })}]`;
const BACKTEST = `[tool:run_backtest@${JSON.stringify({
  versionId: FAKE_VERSION_ID,
  config: { coin: "BTC", interval: "4h", leverage: 2 },
})}]`;

type Frame = Record<string, unknown>;

interface FakeStrategyCall {
  readonly method: string;
  readonly ownerId: string | null;
  readonly request: unknown;
}

function call(path: string, init: { method?: string; body?: unknown; token?: string } = {}) {
  return exports.default.fetch(
    new Request(ORIGIN + "/v1" + path, {
      method: init.method ?? "GET",
      headers: {
        Authorization: `Bearer ${init.token ?? OWNER.token}`,
        ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    }),
  );
}

function ownerStub() {
  return env.BOT_OWNER.getByName(OWNER.userId) as unknown as DurableObjectStub<BotOwner>;
}

/** fakeStrategy.js 收到的调用（每个用例前清空）。 */
function strategyCalls(): Promise<FakeStrategyCall[]> {
  return (env.STRATEGY as unknown as { calls(): Promise<FakeStrategyCall[]> }).calls();
}

async function resetStrategyCalls(): Promise<void> {
  await (env.STRATEGY as unknown as { reset(): Promise<void> }).reset();
}

async function setUpBot(): Promise<string> {
  const credential = await call("/credentials", {
    method: "POST",
    body: {
      provider: "deepseek",
      apiKey: fakeApiKey("deepseek", "ok"),
    },
  });
  // 同一所有者跨用例复用：已连过回 409
  expect([201, 409]).toContain(credential.status);
  const created = await call("/bots", { method: "POST", body: { name: "Quant" } });
  expect(created.status).toBe(201);
  const { botId } = (await created.json<{ bot: { botId: string } }>()).bot;
  await preloadDeferredTools(ownerStub(), botId);
  return botId;
}

/** 发一条用户消息，等这轮结束，返回最新线程（WS 帧形状同 chat.integration.test.ts）。 */
async function chat(botId: string, text: string): Promise<Frame[]> {
  const ticket = await call("/ws-ticket", { method: "POST", body: { bot: botId } });
  const { ticket: value } = await ticket.json<{ ticket: string }>();
  const response = await exports.default.fetch(
    new Request(`${ORIGIN}/v1/ws?bot=${botId}&ticket=${value}`, {
      headers: { Upgrade: "websocket" },
    }),
  );
  const ws = response.webSocket!;
  const frames: Frame[] = [];
  ws.addEventListener("message", (event) => frames.push(JSON.parse(String(event.data)) as Frame));
  ws.accept();
  const waitFor = async (probe: () => boolean) => {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      if (probe()) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error("timed out waiting for frames");
  };
  await waitFor(() => frames.some((frame) => isThreadFrame(frame)));
  ws.send(
    JSON.stringify({
      type: "cf_agent_use_chat_request",
      id: "r1",
      init: {
        method: "POST",
        body: JSON.stringify({
          trigger: "submit-message",
          messages: [{ id: crypto.randomUUID(), role: "user", parts: [{ type: "text", text }] }],
          sessionToken: OWNER.token,
        }),
      },
    }),
  );
  await waitFor(() =>
    frames.some(
      (frame) =>
        frame["type"] === "cf_agent_use_chat_response" &&
        frame["id"] === "r1" &&
        frame["done"] === true,
    ),
  );
  await waitFor(() => (mergedThread(frames).at(-1)?.["role"] ?? "") === "assistant");
  ws.close(1000);
  return mergedThread(frames) as Frame[];
}

function toolParts(thread: Frame[], tool: string): Frame[] {
  return thread
    .flatMap((message) => (message["parts"] as Frame[]) ?? [])
    .filter((part) => part["type"] === `tool-${tool}`);
}

function runs(botId: string): Promise<Run[]> {
  return runInDurableObject(ownerStub(), (_i, state) =>
    createOwnerStores(state.storage).runs.listByBot(botId, 20),
  );
}

function toolCalls(runId: string): Promise<RunToolCall[]> {
  return runInDurableObject(ownerStub(), (_i, state) =>
    createOwnerStores(state.storage).runs.listToolCalls(runId),
  );
}

function approvalCount(botId: string): Promise<number> {
  return runInDurableObject(
    ownerStub(),
    (_i, state) =>
      state.storage.sql
        .exec<{ count: number }>(
          "SELECT COUNT(*) AS count FROM bot_approvals WHERE bot_id = ?",
          botId,
        )
        .one().count,
  );
}

function approvalRows(botId: string) {
  return runInDurableObject(ownerStub(), (_i, state) =>
    state.storage.sql
      .exec<{ approval_id: string; action: string; status: string; source_run_id: string | null }>(
        "SELECT approval_id, action, status, source_run_id FROM bot_approvals WHERE bot_id = ? ORDER BY rowid",
        botId,
      )
      .toArray(),
  );
}

function answer(botId: string, approvalId: unknown, approved: boolean, token?: string) {
  return call(`/bots/${botId}/approvals/${String(approvalId)}`, {
    method: "POST",
    body: { approved },
    ...(token === undefined ? {} : { token }),
  });
}

/** 等 Queue 把这张审批的推送意图送到替身消费者（tests/fakeServer.js 收进内存）。 */
async function pushedFor(approvalId: string): Promise<BotPushIntent> {
  const server = env.SERVER as unknown as { pushedIntents(): Promise<BotPushIntent[]> };
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const found = (await server.pushedIntents()).find(
      (intent) => intent.intentId === `approval:${approvalId}`,
    );
    if (found !== undefined) return found;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("routine approval push did not arrive");
}

/** 建一个每日 Routine 并让它立刻触发，等它的 Run 收尾。 */
async function fireRoutine(botId: string, task: string): Promise<Run> {
  const created = await call(`/bots/${botId}/routines`, {
    method: "POST",
    body: {
      name: "Weekly backtest",
      task,
      trigger: { type: "schedule", v: 1, cadence: "daily", time: "08:00", tz: "UTC" },
    },
  });
  expect(created.status).toBe(201);
  const { routine } = await created.json<{ routine: { routineId: string } }>();

  const due = new Date(Date.now() - 1000).toISOString();
  await runInDurableObject(ownerStub(), (_i, state) => {
    const [job] = state.storage.sql
      .exec<{ id: string; payload: string }>(
        "SELECT id, payload FROM cf_agents_jobs WHERE fn = ?",
        ROUTINE_FIRE_CALLBACK,
      )
      .toArray()
      .filter((row) => row.payload.includes(routine.routineId));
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
      routine.routineId,
    );
  });
  await runDurableObjectAlarm(ownerStub());

  for (let attempt = 0; attempt < 150; attempt += 1) {
    const [run] = await runInDurableObject(ownerStub(), (_i, state) =>
      createOwnerStores(state.storage).runs.listByRoutine(routine.routineId, 5),
    );
    if (run !== undefined && run.status !== "running") return run;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("routine run did not settle");
}

beforeAll(async () => {
  const binding = env.CREDENTIAL_KEK as unknown as Record<
    string,
    () => Promise<{ create(value: string): Promise<string> }>
  >;
  const admin = await binding["SecretsStoreSecret::admin_api"]!();
  await admin.create(LOCAL_KEK).catch(() => undefined);
});

beforeEach(async () => {
  await env.BOT_CONFIG.put("paused", JSON.stringify({ v: 1, paused: false }));
  await resetStrategyCalls();
});

afterEach(async () => {
  const { bots } = await (await call("/bots")).json<{ bots: { botId: string }[] }>();
  for (const bot of bots) await call(`/bots/${bot.botId}`, { method: "DELETE" });
});

describe("策略脚本 tool（SIGLA-1876）", () => {
  it("用户 Run：存版本 → 跑回测，都不建审批；所有者身份由 Bot 传给 strategy Worker；回测卡进线程", async () => {
    const botId = await setUpBot();
    const thread = await chat(botId, `${SAVE}${BACKTEST} write it and test it`);

    const [saved] = toolParts(thread, "save_strategy_version");
    expect(saved).toMatchObject({
      state: "output-available",
      output: {
        strategy: { name: "BTC RSI dip" },
        version: { versionId: FAKE_VERSION_ID, number: 1 },
      },
    });
    const [backtest] = toolParts(thread, "run_backtest");
    expect(backtest).toMatchObject({
      state: "output-available",
      output: {
        backtest: { backtestId: FAKE_BACKTEST_ID, status: "completed" },
        cards: [
          expect.objectContaining({
            kind: "strategy.backtest",
            backtestId: FAKE_BACKTEST_ID,
            strategyName: "BTC RSI dip",
            totalReturnPct: "12.4000",
          }),
        ],
      },
    });

    expect(await approvalCount(botId)).toBe(0);
    expect(await strategyCalls()).toEqual([
      {
        method: "saveStrategyVersion",
        ownerId: OWNER.userId,
        // 出处（SIGLA-2188）：哪个 Bot、哪段对话（Bot 的 Think 会话）；回测没有出处可记
        request: { name: "BTC RSI dip", source: SOURCE, bot: { botId, threadId: `bot-${botId}` } },
      },
      {
        method: "runStrategyBacktest",
        ownerId: OWNER.userId,
        request: {
          versionId: FAKE_VERSION_ID,
          config: expect.objectContaining({ coin: "BTC", interval: "4h", leverage: 2 }),
          lookback: { amount: 1, unit: "years" },
        },
      },
    ]);
    const [run] = await runs(botId);
    expect(run).toMatchObject({ status: "succeeded", toolCallCount: 2, readUntrusted: false });
    expect((await toolCalls(run!.runId)).map(({ tool, ok }) => ({ tool, ok }))).toEqual([
      { tool: "save_strategy_version", ok: true },
      { tool: "run_backtest", ok: true },
    ]);
  });

  it("校验不过 / strategy Worker 不可达：结构化失败作为结果回给模型，错误码落盘", async () => {
    const botId = await setUpBot();
    const invalid = `[tool:save_strategy_version@${JSON.stringify({ name: "Broken", source: "Date.now()" })}]`;
    const unreachable = `[tool:run_backtest@${JSON.stringify({
      versionId: UNREACHABLE_VERSION_ID,
      config: { coin: "BTC", interval: "4h", leverage: 2 },
    })}]`;
    const thread = await chat(botId, `${invalid}${unreachable} go`);

    expect(toolParts(thread, "save_strategy_version")[0]).toMatchObject({
      state: "output-available",
      output: { error: "invalid_script", issues: [{ line: 1, column: 1 }] },
    });
    expect(toolParts(thread, "run_backtest")[0]).toMatchObject({
      state: "output-available",
      output: { error: "strategy_unavailable" },
    });
    const [run] = await runs(botId);
    expect(
      (await toolCalls(run!.runId)).map(({ tool, ok, errorCode }) => ({ tool, ok, errorCode })),
    ).toEqual([
      { tool: "save_strategy_version", ok: false, errorCode: "invalid_script" },
      { tool: "run_backtest", ok: false, errorCode: "strategy_unavailable" },
    ]);
  });

  it("Routine Run 存版本（SIGLA-2188）：出处只带 botId，不带对话", async () => {
    const botId = await setUpBot();
    const settled = await fireRoutine(botId, `${SAVE} save it`);
    expect(settled).toMatchObject({ source: "routine", status: "succeeded" });
    expect(await strategyCalls()).toEqual([
      {
        method: "saveStrategyVersion",
        ownerId: OWNER.userId,
        request: { name: "BTC RSI dip", source: SOURCE, bot: { botId } },
      },
    ]);
  });

  it("Routine Run 也能跑回测（spec §8：只读、存版本、回测可自动执行），不建审批", async () => {
    const botId = await setUpBot();
    const settled = await fireRoutine(botId, `${BACKTEST} rerun the backtest`);
    expect(settled).toMatchObject({ source: "routine", status: "succeeded" });
    expect((await toolCalls(settled.runId)).map(({ tool, ok }) => ({ tool, ok }))).toEqual([
      { tool: "run_backtest", ok: true },
    ]);
    expect(await approvalCount(botId)).toBe(0);
    expect((await strategyCalls()).map((entry) => entry.ownerId)).toEqual([OWNER.userId]);
  });
});

describe("模拟部署管理（SIGLA-1880）：persistent_change，确认卡批准后才执行", () => {
  const START = `[tool:start_paper_deployment@${JSON.stringify({
    versionId: FAKE_VERSION_ID,
    config: { coin: "BTC", interval: "4h", leverage: 2 },
  })}]`;

  it("用户 Run：启动只建确认卡（预览快照进 preview），不启动；批准后经 strategy Worker 启动，回执 executed", async () => {
    const botId = await setUpBot();
    const thread = await chat(botId, `${START} start it`);

    const [part] = toolParts(thread, "start_paper_deployment");
    expect(part).toMatchObject({
      state: "output-available",
      output: {
        status: "awaiting_approval",
        kind: "persistent_change",
        intent: { versionId: FAKE_VERSION_ID, config: { coin: "BTC", initialCapital: "10000" } },
        preview: {
          kind: "strategy.deployment",
          action: "start",
          strategyName: "BTC RSI dip",
          versionNumber: 1,
          capital: "10000",
          deploymentId: null,
        },
        reasonCodes: ["persistent_change"],
      },
    });
    expect((await strategyCalls()).map((entry) => entry.method)).toEqual(["checkPaperDeployment"]);
    expect(await approvalRows(botId)).toEqual([
      expect.objectContaining({ action: "start_paper_deployment", status: "pending" }),
    ]);

    const answered = await answer(botId, (part!["output"] as Frame)["approvalId"], true);
    expect(answered.status).toBe(200);
    expect(await answered.json()).toMatchObject({
      approval: {
        status: "executed",
        result: { ok: true, deployment: { deploymentId: DEPLOYMENT_ID, status: "running" } },
      },
    });
    expect((await strategyCalls()).at(-1)).toEqual({
      method: "startPaperDeployment",
      ownerId: OWNER.userId,
      request: {
        versionId: FAKE_VERSION_ID,
        config: expect.objectContaining({ coin: "BTC", interval: "4h", leverage: 2 }),
        bot: { botId, threadId: `bot-${botId}` },
      },
    });
  });

  it("Routine 建的启动卡批准后（SIGLA-2188）：开部署只带 botId，不带对话", async () => {
    const botId = await setUpBot();
    const settled = await fireRoutine(botId, `${START} start it`);
    expect(settled).toMatchObject({ source: "routine", status: "succeeded" });
    const [approval] = await approvalRows(botId);

    const answered = await answer(botId, approval!.approval_id, true);
    expect(await answered.json()).toMatchObject({ approval: { status: "executed" } });
    const started = (await strategyCalls()).at(-1);
    expect(started?.method).toBe("startPaperDeployment");
    expect((started?.request as { readonly bot?: unknown }).bot).toEqual({ botId });
  });

  it("拒绝的不执行；不能做的（已停止 / 找不到）直接回结构化失败、不建卡，错误码落盘", async () => {
    const botId = await setUpBot();
    const pause = `[tool:pause_paper_deployment@${JSON.stringify({ deploymentId: DEPLOYMENT_ID })}]`;
    const stop = `[tool:stop_paper_deployment@${JSON.stringify({ deploymentId: STOPPED_DEPLOYMENT_ID })}]`;
    const thread = await chat(botId, `${pause}${stop} manage them`);

    const [paused] = toolParts(thread, "pause_paper_deployment");
    expect(paused).toMatchObject({
      output: {
        status: "awaiting_approval",
        preview: {
          action: "pause",
          deploymentId: DEPLOYMENT_ID,
          status: "running",
          equity: "5123.4",
        },
      },
    });
    expect(toolParts(thread, "stop_paper_deployment")[0]).toMatchObject({
      state: "output-available",
      output: { error: "deployment_stopped" },
    });
    expect(await approvalRows(botId)).toHaveLength(1);

    const answered = await answer(botId, (paused!["output"] as Frame)["approvalId"], false);
    expect(await answered.json()).toMatchObject({ approval: { status: "denied", result: null } });
    expect((await strategyCalls()).map((entry) => entry.method)).toEqual([
      "getPaperDeployment",
      "getPaperDeployment",
    ]);
    const [run] = await runs(botId);
    expect(
      (await toolCalls(run!.runId)).map(({ tool, ok, errorCode }) => ({ tool, ok, errorCode })),
    ).toEqual([
      { tool: "pause_paper_deployment", ok: true, errorCode: null },
      { tool: "stop_paper_deployment", ok: false, errorCode: "deployment_stopped" },
    ]);
  });

  it("批准了但没做成（停止时没有最新价）：回执 failed，原因进结果；strategy Worker 只在批准后被调用", async () => {
    const botId = await setUpBot();
    const stop = `[tool:stop_paper_deployment@${JSON.stringify({ deploymentId: NO_PRICE_DEPLOYMENT_ID })}]`;
    const thread = await chat(botId, `${stop} stop it`);
    const [part] = toolParts(thread, "stop_paper_deployment");
    expect(part).toMatchObject({
      output: { status: "awaiting_approval", preview: { action: "stop" } },
    });
    expect((await strategyCalls()).map((entry) => entry.method)).toEqual(["getPaperDeployment"]);

    const answered = await answer(botId, (part!["output"] as Frame)["approvalId"], true);
    expect(answered.status).toBe(200);
    expect(await answered.json()).toMatchObject({
      approval: { status: "failed", result: { ok: false, error: "no_price" } },
    });
    expect((await strategyCalls()).at(-1)).toEqual({
      method: "stopPaperDeployment",
      ownerId: OWNER.userId,
      request: NO_PRICE_DEPLOYMENT_ID,
    });
  });

  it("Routine Run 提议换版本：同样只进确认卡、不自动执行（spec §8），审批挂在这个 Run 上并推送", async () => {
    const botId = await setUpBot();
    const switchVersion = `[tool:switch_deployment_version@${JSON.stringify({
      deploymentId: DEPLOYMENT_ID,
      versionId: NEXT_VERSION_ID,
    })}]`;
    const settled = await fireRoutine(botId, `${switchVersion} the new version backtests better`);

    expect(settled).toMatchObject({ source: "routine", status: "succeeded" });
    expect((await toolCalls(settled.runId)).map(({ tool, ok }) => ({ tool, ok }))).toEqual([
      { tool: "switch_deployment_version", ok: true },
    ]);
    const [approval] = await approvalRows(botId);
    expect(await approvalRows(botId)).toEqual([
      {
        approval_id: approval!.approval_id,
        action: "switch_deployment_version",
        status: "pending",
        source_run_id: settled.runId,
      },
    ]);
    // 同 Routine 下单转人审（SIGLA-1835）：推送把人叫回该 Run 的线程消息，锁屏不带策略名 / 币种
    expect(await pushedFor(approval!.approval_id)).toMatchObject({
      kind: "bot",
      template: { key: "routine_approval", reason: "deployment_change" },
      thread: { botId, messageId: settled.firstMessageId },
    });
    expect(await strategyCalls()).toEqual([
      {
        method: "getPaperDeployment",
        ownerId: OWNER.userId,
        request: { deploymentId: DEPLOYMENT_ID, versionId: NEXT_VERSION_ID },
      },
    ]);

    // 用户回来批准这张卡：才经 strategy Worker 换版本
    const answered = await answer(botId, approval!.approval_id, true);
    expect(await answered.json()).toMatchObject({
      approval: {
        status: "executed",
        result: { ok: true, deployment: { versionId: NEXT_VERSION_ID } },
      },
    });
    expect((await strategyCalls()).at(-1)).toEqual({
      method: "switchDeploymentVersion",
      ownerId: OWNER.userId,
      request: { deploymentId: DEPLOYMENT_ID, versionId: NEXT_VERSION_ID },
    });
  });
});

describe("实盘部署管理（SIGLA-2056，SIG-90）：开实盘的审批归执行环境、只能在手机上批准，Routine 不能开实盘", () => {
  const LIVE_DEPLOYMENT_ID = "abababab-abab-4bab-8bab-abababababab";
  const START_LIVE = `[tool:start_live_deployment@${JSON.stringify({
    versionId: FAKE_VERSION_ID,
    config: { coin: "BTC", interval: "4h", leverage: 2, initialCapital: "1000" },
  })}]`;

  it("开实盘建卡标明实盘、要在手机上确认；审批归执行环境（authority=execution）：web 上批准 403、卡仍待确认；手机上批准 → 执行环境发授权 → bot 带授权经 strategy 启动，开部署的结果进回执", async () => {
    const botId = await setUpBot();
    const thread = await chat(botId, `${START_LIVE} trade it live`);
    const [part] = toolParts(thread, "start_live_deployment");
    expect(part).toMatchObject({
      output: {
        status: "awaiting_approval",
        authority: "execution",
        preview: {
          kind: "strategy.deployment",
          action: "start",
          mode: "live",
          confirmOnPhone: true,
          capital: "1000",
          maxDrawdownPct: "30",
        },
      },
    });
    const approvalId = (part!["output"] as Frame)["approvalId"] as string;

    const fromWeb = await answerTrade({ token: OWNER_WEB_TOKEN }, approvalId, true);
    expect(fromWeb.status).toBe(403);
    expect(await approvalRows(botId)).toEqual([
      expect.objectContaining({ action: "start_live_deployment", status: "pending" }),
    ]);
    expect((await strategyCalls()).map((entry) => entry.method)).toEqual(["checkLiveDeployment"]);
    // bot 不结算这张卡：答到 bot 回 execution_authority（客户端据 tool 输出里的 authority 直连执行环境）
    expect((await answer(botId, approvalId, true)).status).not.toBe(200);

    expect((await answerTrade(OWNER, approvalId, true)).status).toBe(200);
    const rows = await eventually(
      () => approvalRows(botId),
      ([row]) => row !== undefined && row.status !== "pending",
    );
    expect(rows).toEqual([
      expect.objectContaining({ action: "start_live_deployment", status: "executed" }),
    ]);
    expect((await strategyCalls()).at(-1)).toMatchObject({
      method: "startLiveDeployment",
      ownerId: OWNER.userId,
      // 出处（SIGLA-2188）：建卡的 Bot 与对话；带的是手机上批准那张审批发的授权
      request: {
        versionId: FAKE_VERSION_ID,
        grantId: expect.stringMatching(/^[0-9a-f-]{36}$/),
        bot: { botId, threadId: `bot-${botId}` },
      },
    });
    const [receipt] = await runInDurableObject(ownerStub(), (_i, state) =>
      state.storage.sql
        .exec<{ result_json: string }>(
          "SELECT result_json FROM bot_approvals WHERE approval_id = ?",
          approvalId,
        )
        .toArray(),
    );
    expect(JSON.parse(receipt!.result_json)).toMatchObject({
      ok: true,
      deployment: { deploymentId: LIVE_DEPLOYMENT_ID, status: "running" },
    });
  });

  it("污染 Run（同一 Run 先读了网页）里提开实盘 → tainted_context，不碰 strategy、不建卡（SIGLA-2380 review 第 5 条）", async () => {
    const botId = await setUpBot();
    const search = `[tool:web_search@${JSON.stringify({ query: "hyperliquid", mode: "news" })}]`;
    const thread = await chat(botId, `${search} ${START_LIVE} trade it live`);
    const [part] = toolParts(thread, "start_live_deployment");
    expect(part).toMatchObject({ output: { error: "tainted_context" } });
    expect(await approvalRows(botId)).toEqual([]);
    expect(await strategyCalls()).toEqual([]);
  });

  it("web 上可以拒绝开实盘的卡", async () => {
    const botId = await setUpBot();
    const thread = await chat(botId, `${START_LIVE} trade it live`);
    const [part] = toolParts(thread, "start_live_deployment");

    const denied = await answerTrade(
      { token: OWNER_WEB_TOKEN },
      (part!["output"] as Frame)["approvalId"] as string,
      false,
    );

    expect(await denied.json()).toMatchObject({ approval: { status: "denied" } });
  });

  it("Routine 不能开实盘（不建卡、不碰 strategy），能提议停止实盘部署（进确认卡）", async () => {
    const botId = await setUpBot();
    const stopLive = `[tool:stop_live_deployment@${JSON.stringify({
      deploymentId: LIVE_DEPLOYMENT_ID,
      position: "keep",
    })}]`;

    await fireRoutine(botId, `${START_LIVE} start trading live`);
    expect(await approvalRows(botId)).toEqual([]);
    expect(await strategyCalls()).toEqual([]);

    const settled = await fireRoutine(botId, `${stopLive} the market changed`);
    expect(settled).toMatchObject({ source: "routine", status: "succeeded" });
    expect(await approvalRows(botId)).toEqual([
      expect.objectContaining({ action: "stop_live_deployment", status: "pending" }),
    ]);
    expect(await strategyCalls()).toEqual([
      {
        method: "getLiveDeployment",
        ownerId: OWNER.userId,
        request: { deploymentId: LIVE_DEPLOYMENT_ID },
      },
    ]);
  });
});
