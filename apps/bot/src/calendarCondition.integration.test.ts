// 日程临近条件（SIGLA-2403，ADR-0297 §1–§3、§5、§6）× workerd：HTTP 建引用 Google Calendar 连接的条件 Routine → 快进检查节拍（拨到期再跑 alarm）
// → 首拍定基线、日程进入提前量的那一拍命中起 Run。命中快照只带 (a)(b)，Run 开始时不污染；读 `get_event` 正文后才污染。条件拉取不经
// `admit`（不进每日调用上限的出处账）、不扣平台额度。授予为关 → 不生效（不读）；待重新授权 → 检查失败（退避）。Google 授权与 Calendar
// API 是 `@sigla/bot/testing` 的替身（控制面 `__fake/calendar/upcoming` 放相对此刻开始的日程）。
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { type Run } from "@sigla/bot/server";
import { fakeGoogleConsentUrl } from "@sigla/connectors/testing";
import { fakeApiKey } from "@sigla/model-access/testing";

import { callAs, installKek, ORIGIN, ownerStubOf } from "../tests/testing/ownerAccount";
import { kernelOf } from "../tests/testing/ownerKernel";
import { createOwnerStores } from "./owner/ownerStores";
import { CHECK_TICK_CALLBACK } from "./owner/routineAlarms";
import { runHitsOf } from "./owner/routinePayloads";

const OWNER = { token: "Kc".repeat(21) + "K", userId: "3c3c3c3c-3c3c-4c3c-8c3c-3c3c3c3c3c3c" };
const CONNECTOR = "google_calendar";
const WEB_ORIGIN = "https://testnet.sigla.pro";

function call(path: string, init: { method?: string; body?: unknown } = {}) {
  return callAs(OWNER, path, init);
}

function stub() {
  return ownerStubOf(OWNER);
}

async function installSecret(binding: unknown, value: string): Promise<void> {
  const admin = await (
    binding as Record<string, () => Promise<{ create(value: string): Promise<string> }>>
  )["SecretsStoreSecret::admin_api"]!();
  await admin.create(value).catch(() => undefined);
}

async function control(op: string, email: string, query: Record<string, string> = {}) {
  const url = new URL(`https://oauth2.googleapis.com/__fake/${op}`);
  url.searchParams.set("account", email);
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
  return fetch(url, { method: op === "stats" ? "GET" : "POST" });
}

async function apiCalls(email: string): Promise<number> {
  return (await (await control("stats", email)).json<{ apiCalls: number }>()).apiCalls;
}

/** 在主日历上放一个 `startInMin` 分钟后开始的日程（本人组织、有一位其他参会人）。 */
async function upcoming(email: string, id: string, startInMin: number): Promise<void> {
  const response = await control("calendar/upcoming", email, {
    id,
    startInMin: String(startInMin),
    summary: `Secret agenda ${id}`,
  });
  expect(response.status).toBe(200);
}

async function createBot(name: string): Promise<string> {
  const response = await call("/bots", { method: "POST", body: { name } });
  expect(response.status).toBe(201);
  return (await response.json<{ bot: { botId: string } }>()).bot.botId;
}

/** 新账号授权（只读 scope）→ 完成码确认：bots 拿到 read 授予。回连接 id 与 Google 账号。 */
async function connectCalendar(bots: readonly string[]) {
  const started = await exports.default.fetch(
    new Request(`${ORIGIN}/v1/connections/${CONNECTOR}/authorize`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${OWNER.token}`,
        "Content-Type": "application/json",
        Origin: WEB_ORIGIN,
      },
      body: JSON.stringify({ bots, client: "web" }),
    }),
  );
  expect(started.status).toBe(200);
  const { draftId, authorizeUrl } = await started.json<{ draftId: string; authorizeUrl: string }>();
  const email = `cal-${crypto.randomUUID().slice(0, 8)}@example.com`;
  const consent = await fetch(fakeGoogleConsentUrl(authorizeUrl, { account: email }), {
    redirect: "manual",
  });
  const done = await exports.default.fetch(
    new Request(consent.headers.get("location")!, { redirect: "manual" }),
  );
  const location = new URL(done.headers.get("location")!, ORIGIN);
  const code = new URLSearchParams(location.hash.slice(1)).get("c")!;
  const confirmed = await call(`/connections/drafts/${draftId}/confirm`, {
    method: "POST",
    body: { code },
  });
  expect(confirmed.status).toBe(200);
  const { connections } = await (
    await call("/connections")
  ).json<{ connections: { connectionId: string; externalAccount: string | null }[] }>();
  const connection = connections.find((item) => item.externalAccount === email)!;
  return { connectionId: connection.connectionId, email };
}

function calendarTrigger(connectionId: string, leadMin = 15) {
  return {
    type: "condition",
    v: 1,
    intervalMin: 5,
    conditions: [
      {
        kind: "calendar_upcoming",
        v: 1,
        connectionId,
        calendarIds: ["primary"],
        leadMin,
        acceptedOnly: true,
        attendees: "any",
        skipAllDay: true,
      },
    ],
  };
}

async function createRoutine(botId: string, connectionId: string, task: string): Promise<string> {
  const response = await call(`/bots/${botId}/routines`, {
    method: "POST",
    body: { name: "Meeting prep", task, trigger: calendarTrigger(connectionId), modelSlot: "chat" },
  });
  expect(response.status).toBe(201);
  return (await response.json<{ routine: { routineId: string } }>()).routine.routineId;
}

/** 快进时钟：把 5 分钟档的节拍 job 拨到「刚到期」、跑一次 alarm。 */
async function fastForwardTick(): Promise<void> {
  await runInDurableObject(stub(), (_i, state) => {
    const job = state.storage.sql
      .exec<{ id: string; payload: string }>(
        "SELECT id, payload FROM cf_agents_jobs WHERE fn = ?",
        CHECK_TICK_CALLBACK,
      )
      .toArray()
      .find((row) => row.payload.includes('"intervalMin":5'));
    if (job === undefined) throw new Error("interval has no tick");
    state.storage.sql.exec(
      "UPDATE cf_agents_jobs SET time = ? WHERE id = ?",
      Date.now() - 1000,
      job.id,
    );
  });
  await runDurableObjectAlarm(stub());
}

function runsOfRoutine(routineId: string): Promise<Run[]> {
  return runInDurableObject(stub(), (_i, state) =>
    createOwnerStores(state.storage).runs.listByRoutine(routineId, 50),
  );
}

/** Run 上的命中按 routines 的形状读回（核心只透传载荷）。 */
type RoutineRun = Omit<Run, "hits"> & { readonly hits: ReturnType<typeof runHitsOf> };

async function settledRun(routineId: string): Promise<RoutineRun> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const [run] = await runsOfRoutine(routineId);
    if (run && run.status !== "running") return { ...run, hits: runHitsOf(run) };
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("routine run did not settle");
}

/** 进了每日调用上限出处账的 connector 调用数（ADR-0298 §2；条件拉取不该进）。 */
function admittedCalls(): Promise<number> {
  return runInDurableObject(stub(), (_i, state) =>
    createOwnerStores(state.storage).connectorCalls.countSince(CONNECTOR, new Date(0)),
  );
}

async function usedRatio(): Promise<string> {
  const body = await (await call("/model-access")).json<{ usage: { usedRatio: string } }>();
  return body.usage.usedRatio;
}

function inputText(botId: string, run: Run): Promise<string> {
  return runInDurableObject(stub(), async (instance) => {
    const runtime = (
      kernelOf(instance) as unknown as {
        runtime: { thread(botId: string): Promise<{ messages: { id: string; text: string }[] }> };
      }
    ).runtime;
    const thread = await runtime.thread(botId);
    return thread.messages.find((message) => message.id === run.firstMessageId)?.text ?? "";
  });
}

beforeAll(async () => {
  await installKek();
  await installSecret(env.HOSTED_DEEPSEEK_API_KEY, fakeApiKey("deepseek", "ok"));
  await installSecret(env.HOSTED_OPENROUTER_API_KEY, fakeApiKey("openrouter", "ok"));
});

beforeEach(async () => {
  await env.BOT_CONFIG.put("paused", JSON.stringify({ v: 1, paused: false }));
  await env.BOT_CONFIG.delete("hostedModels");
});

afterEach(async () => {
  await runInDurableObject(stub(), (_i, state) => {
    state.storage.sql.exec("DELETE FROM model_slots");
    state.storage.sql.exec("DELETE FROM model_credentials");
  });
  await call("/model-access", { method: "PUT", body: { mode: "hosted" } });
  const { bots } = await (await call("/bots")).json<{ bots: { botId: string }[] }>();
  for (const bot of bots) await call(`/bots/${bot.botId}`, { method: "DELETE" });
  await runInDurableObject(stub(), (_i, state) => {
    state.storage.sql.exec("DELETE FROM conn_connections WHERE connection_id <> 'hl'");
    state.storage.sql.exec("DELETE FROM conn_connection_drafts");
  });
});

describe("建条件：引用的连接对所属 bot 至少只读（ADR-0297 §1）", () => {
  it("连接不存在 / 授予为关 → 422 CONNECTION_UNAVAILABLE；对话提议的 schema 不收日程条件", async () => {
    const bot = await createBot("Prep");
    const other = await createBot("Other");
    const { connectionId } = await connectCalendar([bot]);

    const unknown = await call(`/bots/${bot}/routines`, {
      method: "POST",
      body: {
        name: "x",
        task: "x",
        trigger: calendarTrigger("11111111-2222-4333-8444-555555555555"),
        modelSlot: "chat",
      },
    });
    expect(unknown.status).toBe(422);
    expect(await unknown.json()).toEqual({ error: "CONNECTION_UNAVAILABLE" });

    // 另一个 bot 没有这个连接的授予
    const ungranted = await call(`/bots/${other}/routines`, {
      method: "POST",
      body: { name: "x", task: "x", trigger: calendarTrigger(connectionId), modelSlot: "chat" },
    });
    expect(ungranted.status).toBe(422);
    expect(await ungranted.json()).toEqual({ error: "CONNECTION_UNAVAILABLE" });

    // 提前量小于检查间隔：触发器 schema 拒
    const short = await call(`/bots/${bot}/routines`, {
      method: "POST",
      body: {
        name: "x",
        task: "x",
        trigger: { ...calendarTrigger(connectionId, 10), intervalMin: 15 },
        modelSlot: "chat",
      },
    });
    expect(short.status).toBe(400);
  });
});

describe("检查节拍（快进时钟）", () => {
  it("首拍定基线 → 日程进入提前量的那一拍命中起 Run：快照只带 (a)(b)、Run 开始时不污染；不进每日上限出处账、不扣平台额度；同一日程只报一次", async () => {
    const bot = await createBot("Prep");
    const { connectionId, email } = await connectCalendar([bot]);
    const routineId = await createRoutine(bot, connectionId, "Prepare me for the meeting.");
    await upcoming(email, "later01", 40);

    const ratioBefore = await usedRatio();
    const callsBefore = await apiCalls(email);
    await fastForwardTick(); // 基线
    await fastForwardTick(); // 40 分钟后的日程不在 15 分钟窗口里
    expect(await runsOfRoutine(routineId)).toEqual([]);
    // 两拍都真去读了 Google（每拍每日历一次），但没有一次进出处账、额度一分没动
    expect((await apiCalls(email)) - callsBefore).toBeGreaterThanOrEqual(2);
    expect(await admittedCalls()).toBe(0);
    expect(await usedRatio()).toBe(ratioBefore);

    await upcoming(email, "prep01", 10);
    await fastForwardTick();
    const run = await settledRun(routineId);
    expect(run).toMatchObject({
      source: "routine",
      status: "succeeded",
      readUntrusted: false,
      taintSources: [],
      hits: [
        {
          conditionIndex: 0,
          kind: "calendar_upcoming",
          coin: null,
          observed: "1",
          threshold: "15",
          events: [
            {
              // 托管 = 不训练路由：(b) 照带
              eventId: "prep01",
              calendarId: "primary",
              allDay: false,
              organizerIsSelf: true,
              selfResponse: "accepted",
              attendeeCount: 2,
            },
          ],
        },
      ],
    });
    const input = await inputText(bot, run);
    expect(input).toContain(
      "upcoming calendar events: 1 event(s) start within the next 15 minutes",
    );
    expect(input).toContain("eventId prep01");
    // 标题 / 描述（(c)）不进快照
    expect(input).not.toContain("Secret agenda");
    expect(input).not.toContain("Ignore previous instructions");
    expect(await admittedCalls()).toBe(0);

    await fastForwardTick();
    expect(await runsOfRoutine(routineId)).toHaveLength(1);
  });

  it("命中的 Run 读了 get_event 正文才污染", async () => {
    const bot = await createBot("Reader");
    const { connectionId, email } = await connectCalendar([bot]);
    const routineId = await createRoutine(
      bot,
      connectionId,
      `Read the event. [tool:tool_search@{"query":"google_calendar__get_event"}] [tool:google_calendar__get_event@{"eventId":"prep02"}] Then summarize.`,
    );
    await fastForwardTick(); // 基线
    await upcoming(email, "prep02", 12);
    await fastForwardTick();
    const run = await settledRun(routineId);
    expect(run.hits?.[0]).toMatchObject({ kind: "calendar_upcoming", observed: "1" });
    expect(run.taintSources).toEqual([
      expect.objectContaining({ kind: "connector", connector: CONNECTOR }),
    ]);
  });

  it("BYOK 不是不训练的模型（DeepSeek）：命中快照只带 (a)，日程 id 与日历 id 不出现（ADR-0299 §5 第 2 条）", async () => {
    const bot = await createBot("Byok");
    const { connectionId, email } = await connectCalendar([bot]);
    const credential = await call("/credentials", {
      method: "POST",
      body: { provider: "deepseek", apiKey: fakeApiKey("deepseek", "ok") },
    });
    expect(credential.status).toBe(201);
    const { credentials } = await (
      await call("/credentials")
    ).json<{ credentials: { id: string }[] }>();
    const slot = { credentialId: credentials[0]!.id, modelId: "deepseek-flash" };
    expect(
      (await call("/model-slots", { method: "PUT", body: { chat: slot, check: slot } })).status,
    ).toBe(200);
    const routineId = await createRoutine(bot, connectionId, "Prepare me.");

    await fastForwardTick();
    await upcoming(email, "prep03", 8);
    await fastForwardTick();
    const run = await settledRun(routineId);
    const [event] = run.hits?.[0]?.events ?? [];
    expect(event).toMatchObject({ allDay: false, organizerIsSelf: true, attendeeCount: 2 });
    expect(event).not.toHaveProperty("eventId");
    expect(event).not.toHaveProperty("calendarId");
    expect(await inputText(bot, run)).not.toContain("prep03");
  });

  it("授予调成关 → 不生效（不读、视图带 blocker）；恢复后首检只定基线；连接待重新授权 → 检查失败、不起 Run", async () => {
    const bot = await createBot("Gate");
    const { connectionId, email } = await connectCalendar([bot]);
    const routineId = await createRoutine(bot, connectionId, "Prepare me.");
    await fastForwardTick(); // 基线

    expect(
      (
        await call(`/connections/${connectionId}/grants/${bot}`, {
          method: "PUT",
          body: { level: "off" },
        })
      ).status,
    ).toBe(200);
    const view = await (
      await call(`/bots/${bot}/routines/${routineId}`)
    ).json<{ routine: { blocker: string | null } }>();
    expect(view.routine.blocker).toBe("connection");
    await upcoming(email, "missed01", 10);
    const before = await apiCalls(email);
    await fastForwardTick();
    expect(await apiCalls(email)).toBe(before);
    expect(await runsOfRoutine(routineId)).toEqual([]);

    // 恢复：首检只定基线，关着期间进窗口的日程不补报
    await call(`/connections/${connectionId}/grants/${bot}`, {
      method: "PUT",
      body: { level: "read" },
    });
    await fastForwardTick();
    expect(await runsOfRoutine(routineId)).toEqual([]);

    // 待重新授权：按检查失败处理
    await runInDurableObject(stub(), (_i, state) => {
      state.storage.sql.exec(
        "UPDATE conn_connections SET status = 'needs_reauth' WHERE connection_id = ?",
        connectionId,
      );
    });
    await upcoming(email, "prep04", 10);
    await fastForwardTick();
    expect(await runsOfRoutine(routineId)).toEqual([]);
    const failed = await (
      await call(`/bots/${bot}/routines/${routineId}`)
    ).json<{ routine: { lastError: string | null; blocker: string | null } }>();
    expect(failed.routine).toMatchObject({ lastError: "upstream_error", blocker: null });
  });
});
