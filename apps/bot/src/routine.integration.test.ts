// 定时 Routine + 模板实例化（SIGLA-1660）：HTTP 增删改、模板 → Bot + 预置 Routine、Agents SDK schedule 到点（把 job
// 拨到已到期再跑 alarm = 快进时钟）以 routine 来源派活、生效式四项、不补跑、最近 20 Run。出站 provider 请求落到替身。
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { MORNING_BRIEF_TEMPLATE, type AgentRuntime, type Run } from "@sigla/bot/server";
import { fakeApiKey } from "@sigla/model-access/testing";

import { disconnectCredentials, setChatCredentialStatus } from "../tests/testing/credentialKit";
import { callExecution, setRoutineAutoTrade } from "../tests/testing/execution";
import { kernelOf } from "../tests/testing/ownerKernel";
import { isThreadFrame, mergedThread } from "../tests/testing/threadFrames";
import type { BotOwner } from "./owner/BotOwner";
import { createOwnerStores } from "./owner/ownerStores";
import { ROUTINE_FIRE_CALLBACK } from "./owner/routineAlarms";

const ORIGIN = "https://bot.testnet.sigla.pro";
const ALICE = { token: "a".repeat(43), userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" };
const LOCAL_KEK = `1:${btoa(String.fromCharCode(...new Uint8Array(32).fill(42)))}`;

interface RoutineBody {
  routineId: string;
  botId: string;
  name: string;
  task: string;
  enabled: boolean;
  blocker: "credential" | "owner_inactive" | "paused" | null;
  nextFireAt: string | null;
  updatedAt: string;
  trigger: Record<string, unknown>;
  lastRun: { runId: string; status: string } | null;
}

function call(path: string, init: { method?: string; body?: unknown } = {}) {
  return exports.default.fetch(
    new Request(ORIGIN + "/v1" + path, {
      method: init.method ?? "GET",
      headers: {
        Authorization: `Bearer ${ALICE.token}`,
        ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    }),
  );
}

function ownerStub() {
  return env.BOT_OWNER.getByName(ALICE.userId) as unknown as DurableObjectStub<BotOwner>;
}

async function connectModel() {
  const response = await call("/credentials", {
    method: "POST",
    body: {
      provider: "deepseek",
      apiKey: fakeApiKey("deepseek", "ok"),
    },
  });
  expect(response.status).toBe(201);
}

async function fromTemplate(timeZone = "Asia/Shanghai") {
  const response = await call("/bots/from-template", {
    method: "POST",
    body: { templateKey: "morning_brief", timeZone },
  });
  expect(response.status).toBe(201);
  return response.json<{ bot: { botId: string; templateKey: string }; routine: RoutineBody }>();
}

const SCHEDULE = { type: "schedule", v: 1, cadence: "daily", time: "08:00", tz: "Europe/Berlin" };

async function createRoutine(botId: string, body: Record<string, unknown> = {}) {
  return call(`/bots/${botId}/routines`, {
    method: "POST",
    body: { name: "Brief", task: "morning brief", trigger: SCHEDULE, ...body },
  });
}

/** 该 Routine 挂着的 schedule job（SDK 内部表 `cf_agents_jobs`）。 */
function routineJobs(routineId: string) {
  return runInDurableObject(ownerStub(), (_i, state) =>
    state.storage.sql
      .exec<{ id: string; time: number; payload: string }>(
        "SELECT id, time, payload FROM cf_agents_jobs WHERE fn = ?",
        ROUTINE_FIRE_CALLBACK,
      )
      .toArray()
      .filter((job) => job.payload.includes(routineId)),
  );
}

/**
 * 快进时钟：把这条 Routine 的 job 拨到「刚到期」，跑一次 alarm。payload 里的 `fireAt` 也一并拨成同一时刻——服务端
 * 按它判晚到（> 15 min 不补跑）、按它与 `next_fire_at` 对上才认是当前这次。
 */
async function fastForward(routineId: string): Promise<string> {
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
  return due;
}

/** 该 bot 的一条 WS 连接，收集全部帧（协议帧都是 JSON）。 */
async function openThread(botId: string) {
  const ticket = await call("/ws-ticket", { method: "POST", body: { bot: botId } });
  const { ticket: value } = await ticket.json<{ ticket: string }>();
  const response = await exports.default.fetch(
    new Request(`${ORIGIN}/v1/ws?bot=${botId}&ticket=${value}`, {
      headers: { Upgrade: "websocket" },
    }),
  );
  const ws = response.webSocket!;
  const frames: Record<string, unknown>[] = [];
  ws.addEventListener("message", (event) => {
    frames.push(JSON.parse(String(event.data)) as Record<string, unknown>);
  });
  ws.accept();
  const until = async (probe: () => boolean, timeoutMs = 10_000) => {
    const deadline = Date.now() + timeoutMs;
    while (!probe()) {
      if (Date.now() > deadline) throw new Error("timed out waiting for frames");
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  };
  await until(() => frames.some((frame) => isThreadFrame(frame)));
  return { ws, frames, until };
}

function runsOfRoutine(routineId: string): Promise<Run[]> {
  return runInDurableObject(ownerStub(), (_i, state) =>
    createOwnerStores(state.storage).runs.listByRoutine(routineId, 50),
  );
}

async function settledRun(routineId: string): Promise<Run> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const [run] = await runsOfRoutine(routineId);
    if (run && run.status !== "running") return run;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("routine run did not settle");
}

function threadOf(botId: string) {
  return runInDurableObject(ownerStub(), (instance) =>
    (kernelOf(instance) as unknown as { runtime: AgentRuntime }).runtime.thread(botId),
  );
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
  await env.BOT_CONFIG.delete("quota");
});

afterEach(async () => {
  const { bots } = await (await call("/bots")).json<{ bots: { botId: string }[] }>();
  for (const bot of bots) await call(`/bots/${bot.botId}`, { method: "DELETE" });
  await disconnectCredentials(call);
  await runInDurableObject(ownerStub(), (_i, state) => {
    createOwnerStores(state.storage).owner.setStatus("active", null);
  });
});

describe("RoutineView.blocker（SIGLA-1671）", () => {
  it.each([
    [
      "credential",
      async () =>
        runInDurableObject(ownerStub(), (_i, state) =>
          setChatCredentialStatus(state.storage, "invalid_key"),
        ),
    ],
    [
      "owner_inactive",
      async () =>
        runInDurableObject(ownerStub(), (_i, state) =>
          createOwnerStores(state.storage).owner.setStatus("dormant", null),
        ),
    ],
  ] as const)("%s：列表与详情都带上；enabled=false 时恒 null", async (expected, block) => {
    await connectModel();
    const { bot, routine } = await fromTemplate();
    expect(routine.blocker).toBeNull();

    await block();
    const listed = await (
      await call(`/bots/${bot.botId}/routines`)
    ).json<{ routines: RoutineBody[] }>();
    expect(listed.routines.find((item) => item.routineId === routine.routineId)?.blocker).toBe(
      expected,
    );
    const detail = await (
      await call(`/bots/${bot.botId}/routines/${routine.routineId}`)
    ).json<{ routine: RoutineBody }>();
    expect(detail.routine.blocker).toBe(expected);

    await call(`/bots/${bot.botId}/routines/${routine.routineId}`, {
      method: "PATCH",
      body: { enabled: false },
    });
    // 关着时不重复报其它原因（disabled 已由 enabled 表达）
    const off = await (
      await call(`/bots/${bot.botId}/routines/${routine.routineId}`)
    ).json<{ routine: RoutineBody }>();
    expect(off.routine).toMatchObject({ enabled: false, blocker: null });
  });

  it("paused（KV）：HTTP 层 503，DO 现算仍回 blocker=paused；关着恒 null", async () => {
    await connectModel();
    const { bot, routine } = await fromTemplate();
    await env.BOT_CONFIG.put("paused", JSON.stringify({ v: 1, paused: true }));
    // 全局暂停时 HTTP 入口拒绝（requireOpen）；现算结论走 DO 直接读
    expect((await call(`/bots/${bot.botId}/routines`)).status).toBe(503);
    const views = await runInDurableObject(ownerStub(), (instance) =>
      (instance as unknown as BotOwner).routines().listRoutines(
        {
          userId: ALICE.userId,
          masterAddress: "0x" + "a".repeat(40),
          client: "mobile",
        },
        bot.botId,
      ),
    );
    expect(views?.find((item) => item.routineId === routine.routineId)?.blocker).toBe("paused");

    await runInDurableObject(ownerStub(), (_i, state) =>
      state.storage.sql.exec("UPDATE routine_routines SET enabled = 0"),
    );
    const off = await runInDurableObject(ownerStub(), (instance) =>
      (instance as unknown as BotOwner).routines().listRoutines(
        {
          userId: ALICE.userId,
          masterAddress: "0x" + "a".repeat(40),
          client: "mobile",
        },
        bot.botId,
      ),
    );
    expect(off?.find((item) => item.routineId === routine.routineId)).toMatchObject({
      enabled: false,
      blocker: null,
    });
    // 恢复入口，免得 afterEach 清库时被 requireOpen 拦成 503
    await env.BOT_CONFIG.put("paused", JSON.stringify({ v: 1, paused: false }));
  });

  it("恢复后自动回到 null，无需用户改开关", async () => {
    await connectModel();
    const { bot, routine } = await fromTemplate();
    await runInDurableObject(ownerStub(), (_i, state) =>
      setChatCredentialStatus(state.storage, "invalid_key"),
    );
    expect(
      (
        await (
          await call(`/bots/${bot.botId}/routines/${routine.routineId}`)
        ).json<{ routine: RoutineBody }>()
      ).routine.blocker,
    ).toBe("credential");

    await runInDurableObject(ownerStub(), (_i, state) =>
      setChatCredentialStatus(state.storage, "ok"),
    );
    expect(
      (
        await (
          await call(`/bots/${bot.botId}/routines/${routine.routineId}`)
        ).json<{ routine: RoutineBody }>()
      ).routine.blocker,
    ).toBeNull();
  });
});

describe("Routine 增删改（HTTP）", () => {
  it("建 / 列 / 详情 / 改 / 关 / 删；schedule 随开关挂撤，挂在 next_fire_at 的那一刻", async () => {
    await connectModel();
    const created = await createRoutine((await fromTemplate()).bot.botId);
    expect(created.status).toBe(201);
    const { routine } = await created.json<{ routine: RoutineBody }>();
    expect(routine).toMatchObject({ name: "Brief", enabled: true, blocker: null, lastRun: null });
    const [job] = await routineJobs(routine.routineId);
    expect(job?.time).toBe(Date.parse(routine.nextFireAt!));

    const listed = await (
      await call(`/bots/${routine.botId}/routines`)
    ).json<{ routines: RoutineBody[] }>();
    expect(listed.routines.map((r) => r.name)).toEqual(["Daily morning brief", "Brief"]);

    const off = await call(`/bots/${routine.botId}/routines/${routine.routineId}`, {
      method: "PATCH",
      body: { enabled: false, task: "evening brief" },
    });
    expect(await off.json()).toMatchObject({
      routine: { enabled: false, nextFireAt: null, task: "evening brief" },
    });
    expect(await routineJobs(routine.routineId)).toEqual([]);

    const on = await call(`/bots/${routine.botId}/routines/${routine.routineId}`, {
      method: "PATCH",
      body: { enabled: true },
    });
    expect((await on.json<{ routine: RoutineBody }>()).routine.nextFireAt).not.toBeNull();
    expect(await routineJobs(routine.routineId)).toHaveLength(1);

    const detail = await call(`/bots/${routine.botId}/routines/${routine.routineId}`);
    expect(await detail.json()).toMatchObject({ routine: { task: "evening brief" }, runs: [] });

    expect(
      (await call(`/bots/${routine.botId}/routines/${routine.routineId}`, { method: "DELETE" }))
        .status,
    ).toBe(204);
    expect(await routineJobs(routine.routineId)).toEqual([]);
    expect((await call(`/bots/${routine.botId}/routines/${routine.routineId}`)).status).toBe(404);
  });

  it("校验：名字 / task 长度、触发器 zod、未知 bot 404", async () => {
    await connectModel();
    const { bot } = await fromTemplate();
    expect((await createRoutine(bot.botId, { name: "x".repeat(41) })).status).toBe(400);
    expect((await createRoutine(bot.botId, { task: "x".repeat(2001) })).status).toBe(400);
    expect(
      (await createRoutine(bot.botId, { trigger: { ...SCHEDULE, cadence: "weekly" } })).status,
    ).toBe(400);
    expect((await createRoutine("01900000-0000-7000-8000-000000000000")).status).toBe(404);
  });

  it("开着的 Routine 数读 KV quota.maxActiveRoutines：超出拒绝新建（409）、关着的可建", async () => {
    await env.BOT_CONFIG.put("quota", JSON.stringify({ v: 1, maxActiveRoutines: 2 }));
    await connectModel();
    const { bot } = await fromTemplate();
    expect((await createRoutine(bot.botId)).status).toBe(201);
    const over = await createRoutine(bot.botId);
    expect(over.status).toBe(409);
    expect(await over.json()).toEqual({ error: "ACTIVE_ROUTINE_LIMIT" });
    expect((await createRoutine(bot.botId, { enabled: false })).status).toBe(201);
    const template = await call("/bots/from-template", {
      method: "POST",
      body: { templateKey: "trade_review", timeZone: "UTC" },
    });
    expect(template.status).toBe(409);
  });
});

describe("Routine「允许自动下单」（SIGLA-1835；授权住执行环境，SIG-91）", () => {
  it("bot 不再收 autoTrade（400）；预算在执行环境开 / 调高 / 调低 / 关；原值重提不动起算、调低保留起算；越界 422；模板与默认不开", async () => {
    await connectModel();
    const { bot, routine: preset } = await fromTemplate();
    expect(preset).toMatchObject({ autoTrade: null });
    expect((await createRoutine(bot.botId)).status).toBe(201);
    // bot 的建 / 改请求不再带预算
    expect((await createRoutine(bot.botId, { autoTrade: { budgetUsd: "500" } })).status).toBe(400);

    const created = await createRoutine(bot.botId);
    expect(created.status).toBe(201);
    const { routine } = await created.json<{ routine: RoutineBody }>();
    expect(routine).toMatchObject({ autoTrade: null });
    const grant = (budgetUsd: string | null, account = ALICE) =>
      setRoutineAutoTrade(account, routine.routineId, budgetUsd);
    const view = async () =>
      (
        await (
          await call(`/bots/${routine.botId}/routines/${routine.routineId}`)
        ).json<{
          routine: { autoTrade: { budgetUsd: string; since: string } | null };
        }>()
      ).routine.autoTrade;

    // 越界 / 非法
    expect((await grant("9.99")).status).toBe(422);
    expect((await grant("abc")).status).toBe(422);
    expect(await view()).toBeNull();

    // 手机开
    expect((await grant("500.00")).status).toBe(200);
    const opened = await view();
    expect(opened).toMatchObject({ budgetUsd: "500", spentUsd: "0", remainingUsd: "500" });
    // 原值重提：起算不动
    expect((await grant("500")).status).toBe(200);
    expect((await view())?.since).toBe(opened!.since);
    // 调低保留起算；调高重新起算
    expect((await grant("300")).status).toBe(200);
    expect(await view()).toMatchObject({ budgetUsd: "300", since: opened!.since });
    expect((await grant("800")).status).toBe(200);
    expect(await view()).toMatchObject({ budgetUsd: "800" });
    // 关
    expect((await grant(null)).status).toBe(200);
    expect(await view()).toBeNull();
  });

  it("删 Routine 时授权随之撤销；改成 webhook 也撤", async () => {
    await connectModel();
    const { bot } = await fromTemplate();
    const created = await createRoutine(bot.botId);
    const { routine } = await created.json<{ routine: RoutineBody }>();
    expect((await setRoutineAutoTrade(ALICE, routine.routineId, "100")).status).toBe(200);
    const grants = async () =>
      (
        await (
          await callExecution(ALICE, `/routine-grants?ids=${routine.routineId}`)
        ).json<{ grants: unknown[] }>()
      ).grants;
    expect(await grants()).toHaveLength(1);
    const path = `/bots/${routine.botId}/routines/${routine.routineId}`;
    expect(
      (await call(path, { method: "PATCH", body: { trigger: { type: "webhook", v: 1 } } })).status,
    ).toBe(200);
    expect(await grants()).toHaveLength(0);
    // 再开（手机）后删 Routine
    expect((await setRoutineAutoTrade(ALICE, routine.routineId, "100")).status).toBe(200);
    expect((await call(path, { method: "DELETE" })).status).toBe(204);
    expect(await grants()).toHaveLength(0);
  });
});

describe("模板实例化", () => {
  it("早报员：Bot（模板键）+ 每天 08:00 设备时区的预置 Routine、已挂 schedule", async () => {
    await connectModel();
    const { bot, routine } = await fromTemplate("Asia/Shanghai");
    expect(bot).toMatchObject({
      name: MORNING_BRIEF_TEMPLATE.name,
      templateKey: "morning_brief",
      avatar: { shape: "bell", color: "amber" },
    });
    expect(routine).toMatchObject({
      name: MORNING_BRIEF_TEMPLATE.routine.name,
      task: MORNING_BRIEF_TEMPLATE.routine.task,
      enabled: true,
      trigger: { cadence: "daily", time: "08:00", tz: "Asia/Shanghai" },
    });
    // 上海 08:00 = 00:00Z
    expect(routine.nextFireAt).toMatch(/T00:00:00\.000Z$/);
    expect(await routineJobs(routine.routineId)).toHaveLength(1);
  });

  it("自带 key 失效（模型接入不可用）：可看不可启用（422，不建 bot）；托管免凭证启用见 hostedRoutine", async () => {
    await connectModel();
    await runInDurableObject(ownerStub(), (_i, state) => {
      setChatCredentialStatus(state.storage, "invalid_key");
    });
    const response = await call("/bots/from-template", {
      method: "POST",
      body: { templateKey: "morning_brief", timeZone: "UTC" },
    });
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: "INVALID_KEY" });
    expect((await (await call("/bots")).json<{ bots: unknown[] }>()).bots).toEqual([]);
  });
});

describe("到点执行（快进时钟）", () => {
  it("routine 来源 Run：模型以输入消息收到 task、线程按来源区分、不挂 propose tool；排好下一次、详情带 Run", async () => {
    await connectModel();
    const { bot, routine } = await fromTemplate();
    await call(`/bots/${bot.botId}/routines/${routine.routineId}`, {
      method: "PATCH",
      body: { task: "[tools] brief please" },
    });
    const due = await fastForward(routine.routineId);

    const run = await settledRun(routine.routineId);
    expect(run).toMatchObject({
      source: "routine",
      routineId: routine.routineId,
      status: "succeeded",
    });
    expect(Date.parse(run.startedAt) - Date.parse(due)).toBeLessThan(60_000);
    const thread = await threadOf(bot.botId);
    const input = thread.messages.find((message) => message.id === run.firstMessageId);
    expect(input).toMatchObject({ role: "user", text: "[tools] brief please" });
    const reply = thread.messages.find((message) => message.id === run.lastMessageId);
    expect(reply?.text).toMatch(/^Tools: /);
    expect(reply?.text).toContain("web_search");
    expect(reply?.text).not.toContain("save_profile_entry");

    const [job] = await routineJobs(routine.routineId);
    const detail = await (
      await call(`/bots/${bot.botId}/routines/${routine.routineId}`)
    ).json<{ routine: RoutineBody; runs: { runId: string; source: string }[] }>();
    expect(detail.runs).toEqual([expect.objectContaining({ runId: run.runId, source: "routine" })]);
    expect(detail.routine.lastRun).toMatchObject({ runId: run.runId, status: "succeeded" });
    expect(Date.parse(detail.routine.nextFireAt!)).toBeGreaterThan(Date.now());
    expect(job?.time).toBe(Date.parse(detail.routine.nextFireAt!));
    // 线程「运行详情」也能看到这次 routine Run
    const runs = await (
      await call(`/bots/${bot.botId}/runs`)
    ).json<{ runs: { source: string }[] }>();
    expect(runs.runs.map((r) => r.source)).toEqual(["routine"]);
  });

  it("线程开着、DO 休眠唤醒后到点：连接实时收到这次 routine Run 的输入与回复（不必重进线程）", async () => {
    await connectModel();
    const { bot, routine } = await fromTemplate();
    const thread = await openThread(bot.botId);
    // 模拟休眠唤醒：新实例里各 bot 的 ThinkChat 都还没挂（连接上没有新帧就不会懒挂），alarm 直接拉起 Run。
    await runInDurableObject(ownerStub(), (instance) => {
      const owner = kernelOf(instance) as unknown as {
        chats: Map<string, { dispose(): void }>;
        router: { handlers: Map<string, unknown> };
      };
      for (const chat of owner.chats.values()) chat.dispose();
      owner.chats.clear();
      owner.router.handlers.clear();
    });
    const before = thread.frames.length;
    await fastForward(routine.routineId);
    const run = await settledRun(routine.routineId);
    const text = () => JSON.stringify(thread.frames.slice(before));
    await thread.until(() => text().includes(run.lastMessageId ?? "missing"));
    expect(text()).toContain(run.firstMessageId);
    thread.ws.close(1000);
  });

  it.each([
    [
      "凭证 invalid_key",
      async () =>
        runInDurableObject(ownerStub(), (_i, state) =>
          setChatCredentialStatus(state.storage, "invalid_key"),
        ),
      async () =>
        runInDurableObject(ownerStub(), (_i, state) =>
          setChatCredentialStatus(state.storage, "ok"),
        ),
    ],
    // 所有者停用不在此列：停用直接撤掉 schedule、恢复重排（SIGLA-1664，见 owner.integration.test.ts）。
    [
      "全局暂停",
      () => env.BOT_CONFIG.put("paused", JSON.stringify({ v: 1, paused: true })),
      () => env.BOT_CONFIG.put("paused", JSON.stringify({ v: 1, paused: false })),
    ],
    [
      "enabled=0（绕过开关 API，直接写库）",
      async () =>
        runInDurableObject(ownerStub(), (_i, state) =>
          state.storage.sql.exec("UPDATE routine_routines SET enabled = 0"),
        ),
      async () =>
        runInDurableObject(ownerStub(), (_i, state) =>
          state.storage.sql.exec("UPDATE routine_routines SET enabled = 1"),
        ),
    ],
  ])(
    "%s：到点不跑、不补跑；恢复后下一个节拍自动跑，Routine 行未被改写",
    async (_label, block, restore) => {
      await connectModel();
      const { bot, routine } = await fromTemplate();
      await block();
      await fastForward(routine.routineId);
      expect(await runsOfRoutine(routine.routineId)).toEqual([]);
      // 不补跑：节拍已排到下一天
      const [job] = await routineJobs(routine.routineId);
      expect(job?.time).toBeGreaterThan(Date.now());

      await restore();
      const before = (
        await (
          await call(`/bots/${bot.botId}/routines/${routine.routineId}`)
        ).json<{
          routine: RoutineBody;
        }>()
      ).routine;
      expect(before).toMatchObject({
        enabled: true,
        updatedAt: routine.updatedAt,
        task: routine.task,
      });
      await fastForward(routine.routineId);
      expect(await settledRun(routine.routineId)).toMatchObject({ status: "succeeded" });
    },
  );

  it("过期的 schedule（触发器改过）到点不跑", async () => {
    await connectModel();
    const { bot, routine } = await fromTemplate();
    const outcome = await runInDurableObject(ownerStub(), async (instance) => {
      const fire = kernelOf(instance).routineRuns.alarms.callbacks.fireRoutine!;
      await fire({ routineId: routine.routineId, fireAt: "2026-01-01T00:00:00.000Z" });
      return "done";
    });
    expect(outcome).toBe("done");
    expect(await runsOfRoutine(routine.routineId)).toEqual([]);
    expect(bot.botId).toBe(routine.botId);
  });

  it("删 bot 撤掉它的 schedule", async () => {
    await connectModel();
    const { bot, routine } = await fromTemplate();
    expect((await call(`/bots/${bot.botId}`, { method: "DELETE" })).status).toBe(200);
    expect(await routineJobs(routine.routineId)).toEqual([]);
  });

  it("Routine 窄视图：模型请求不含聊天助手回复；同 Routine 最终文本窗口有界（SIGLA-1669）", async () => {
    await connectModel();
    const { bot, routine } = await fromTemplate();
    const thread = await openThread(bot.botId);
    const chatRequestId = "chat-before-routine";
    thread.ws.send(
      JSON.stringify({
        type: "cf_agent_use_chat_request",
        id: chatRequestId,
        init: {
          method: "POST",
          body: JSON.stringify({
            trigger: "submit-message",
            messages: [
              {
                id: `m-${chatRequestId}`,
                role: "user",
                parts: [{ type: "text", text: "CHAT_ONLY_MARKER please remember" }],
              },
            ],
            sessionToken: ALICE.token,
          }),
        },
      }),
    );
    await thread.until(() =>
      thread.frames.some(
        (frame) =>
          frame["type"] === "cf_agent_use_chat_response" &&
          frame["id"] === chatRequestId &&
          frame["done"] === true,
      ),
    );

    // 先跑 4 次短任务，留下可识别的最终文本；第 5 次用 [history] 探针看模型实际输入。
    for (let index = 1; index <= 4; index += 1) {
      await call(`/bots/${bot.botId}/routines/${routine.routineId}`, {
        method: "PATCH",
        body: { task: `ping-${String(index)}` },
      });
      await fastForward(routine.routineId);
      expect(await settledRun(routine.routineId)).toMatchObject({ status: "succeeded" });
    }

    await call(`/bots/${bot.botId}/routines/${routine.routineId}`, {
      method: "PATCH",
      body: { task: "[history] probe-window" },
    });
    await fastForward(routine.routineId);
    const probe = await settledRun(routine.routineId);
    expect(probe).toMatchObject({ status: "succeeded", source: "routine" });
    expect(await runsOfRoutine(routine.routineId)).toHaveLength(5);
    const view = await threadOf(bot.botId);
    const echoed = view.messages.find((message) => message.id === probe.lastMessageId)?.text ?? "";

    expect(echoed).toContain("probe-window");
    // 用户原话可进窗口；聊天助手 Echo 与旧 tool/助手轮次不进。
    expect(echoed).toContain("CHAT_ONLY_MARKER please remember");
    expect(echoed).not.toContain("assistant: Echo: CHAT_ONLY_MARKER");
    // 同 Routine 只带最近 3 次最终文本：ping-2/3/4 在，ping-1 被挤出。
    expect(echoed).toContain("Echo: ping-4");
    expect(echoed).toContain("Echo: ping-3");
    expect(echoed).toContain("Echo: ping-2");
    expect(echoed).not.toContain("Echo: ping-1");
    thread.ws.close(1000);
  });
});
