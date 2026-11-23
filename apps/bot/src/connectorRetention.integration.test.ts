// connector 内容留存与审计（SIGLA-2398，ADR-0299 §2 §3 §6 §8、ADR-0298 §2）经真 Worker 入口：聊天里读 Google Calendar（替身）→ 线程里留下
// tool part → 日常生命周期节拍（`runDurableObjectAlarm`）按水位把到期调用的 (b)(c) 字段换「已过期」占位、到期 Run 的来源 ref 只留 id；
// 断开连接当场换「已移除」占位并记清除数；连接生命周期五个 stage 写入所有者级审计（不经连接页展示）；每日调用上限回 `connector_daily_limit`，Run 照常结束。
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { fakeGoogleConsentUrl } from "@sigla/connectors/testing";
import { fakeApiKey } from "@sigla/model-access/testing";

import { callAs, installKek, ORIGIN, ownerStubOf } from "../tests/testing/ownerAccount";
import { kernelOf } from "../tests/testing/ownerKernel";
import { isThreadFrame, mergedThread } from "../tests/testing/threadFrames";
import { createOwnerStores } from "./owner/ownerStores";
import { LIFECYCLE_TICK_CALLBACK } from "./owner/routineAlarms";

const DORA = { token: "D".repeat(43), userId: "d8d8d8d8-d8d8-4d8d-8d8d-d8d8d8d8d8d8" };
const CONNECTOR = "google_calendar";
const GET_EVENT = "google_calendar__get_event";
const WEB_ORIGIN = "https://testnet.sigla.pro";
const DAY_MS = 86_400_000;

type Frame = Record<string, unknown>;

function call(path: string, init: { method?: string; body?: unknown } = {}) {
  return callAs(DORA, path, init);
}

function stub() {
  return ownerStubOf(DORA);
}

function account(label: string): string {
  return `${label}-${crypto.randomUUID().slice(0, 8)}@example.com`;
}

async function createBot(name: string): Promise<string> {
  const response = await call("/bots", { method: "POST", body: { name } });
  expect(response.status).toBe(201);
  return (await response.json<{ bot: { botId: string } }>()).bot.botId;
}

function webRequest(path: string, method: string, body: unknown): Promise<Response> {
  return exports.default.fetch(
    new Request(`${ORIGIN}/v1${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${DORA.token}`,
        "Content-Type": "application/json",
        Origin: WEB_ORIGIN,
      },
      body: JSON.stringify(body),
    }),
  );
}

/** 授权一次（新账号停在待确认，带回完成码；老账号直接写回）。 */
async function authorize(email: string, bots: readonly string[]) {
  const started = await webRequest(`/connections/${CONNECTOR}/authorize`, "POST", {
    bots,
    client: "web",
  });
  expect(started.status).toBe(200);
  const { draftId, authorizeUrl } = await started.json<{ draftId: string; authorizeUrl: string }>();
  const consent = await fetch(fakeGoogleConsentUrl(authorizeUrl, { account: email }), {
    redirect: "manual",
  });
  const done = await exports.default.fetch(
    new Request(consent.headers.get("location")!, { redirect: "manual" }),
  );
  const location = new URL(done.headers.get("location")!, ORIGIN);
  return { draftId, code: new URLSearchParams(location.hash.slice(1)).get("c") };
}

/** 新账号授权 → 完成码确认，回连接 id。 */
async function connect(email: string, bots: readonly string[]): Promise<string> {
  const { draftId, code } = await authorize(email, bots);
  const confirmed = await call(`/connections/drafts/${draftId}/confirm`, {
    method: "POST",
    body: { code },
  });
  expect(confirmed.status).toBe(200);
  const { draft } = await (await call(`/connections/drafts/${draftId}`)).json<{ draft: Frame }>();
  return String(draft["connectionId"]);
}

/** 能聊天、已加载读事件 tool、连好 Calendar 的 bot。 */
async function readerBot(label: string) {
  await call("/credentials", {
    method: "POST",
    body: { provider: "openrouter", apiKey: fakeApiKey("openrouter", "ok") },
  });
  const bot = await createBot(label);
  const email = account(label.toLowerCase());
  const connectionId = await connect(email, [bot]);
  await runInDurableObject(stub(), (_i, state) => {
    createOwnerStores(state.storage).loadedTools.apply(bot, { add: [GET_EVENT], remove: [] });
  });
  return { bot, email, connectionId };
}

/** 聊天一轮，等到第 `nth` 个 `tool` 输出与本轮结束，回那份输出。 */
async function chat(bot: string, text: string, tool: string, nth = 1): Promise<Frame> {
  const { ticket } = await (
    await call("/ws-ticket", { method: "POST", body: { bot } })
  ).json<{
    ticket: string;
  }>();
  const upgrade = await exports.default.fetch(
    new Request(`${ORIGIN}/v1/ws?bot=${bot}&ticket=${ticket}`, {
      headers: { Upgrade: "websocket" },
    }),
  );
  const ws = upgrade.webSocket!;
  const frames: Frame[] = [];
  ws.addEventListener("message", (event) => frames.push(JSON.parse(String(event.data)) as Frame));
  ws.accept();
  const until = async <T>(probe: () => T | undefined | false) => {
    for (let attempt = 0; attempt < 300; attempt += 1) {
      const found = probe();
      if (found !== undefined && found !== false) return found;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error("timed out");
  };
  await until(() => frames.some(isThreadFrame));
  const id = crypto.randomUUID().slice(0, 8);
  ws.send(
    JSON.stringify({
      type: "cf_agent_use_chat_request",
      id,
      init: {
        method: "POST",
        body: JSON.stringify({
          trigger: "submit-message",
          messages: [{ id: `m-${id}`, role: "user", parts: [{ type: "text", text }] }],
          sessionToken: DORA.token,
        }),
      },
    }),
  );
  const part = await until(
    () =>
      mergedThread(frames)
        .flatMap((message) => (message["parts"] as Frame[] | undefined) ?? [])
        .filter(
          (candidate) => candidate["type"] === `tool-${tool}` && candidate["output"] !== undefined,
        )[nth - 1],
  );
  await until(() =>
    runInDurableObject(
      stub(),
      (_i, state) =>
        createOwnerStores(state.storage).runs.listByBot(bot, 1)[0]?.status !== "running",
    ),
  );
  ws.close(1000);
  return part["output"] as Frame;
}

/** 线程里（热尾）这个 bot 的全部 tool part（读 Think 的落盘形态）。 */
async function toolParts(bot: string, tool: string): Promise<Frame[]> {
  return runInDurableObject(stub(), async (instance, state) => {
    const session = createOwnerStores(state.storage).bots.get(bot)!.sessionName;
    const harness = (
      kernelOf(instance) as unknown as {
        runtime: { harness: { session(name: string): { messages(): Promise<Frame[]> } } };
      }
    ).runtime.harness;
    const messages = await harness.session(session).messages();
    return messages
      .flatMap((message) => (message["parts"] as Frame[] | undefined) ?? [])
      .filter((part) => part["type"] === `tool-${tool}`);
  });
}

/** 日常生命周期节拍到点（拨 job 时间 → 跑 alarm）。 */
async function fireLifecycle(): Promise<void> {
  await runInDurableObject(stub(), (_i, state) => {
    state.storage.sql.exec(
      "UPDATE cf_agents_jobs SET time = ? WHERE fn = ?",
      Date.now() - 1000,
      LIFECYCLE_TICK_CALLBACK,
    );
  });
  expect(await runDurableObjectAlarm(stub())).toBe(true);
}

function backdate(toolCallFilter: string, days: number) {
  return runInDurableObject(stub(), (_i, state) => {
    state.storage.sql.exec(
      "UPDATE conn_connector_tool_calls SET called_at = ? WHERE tool_call_id LIKE ?",
      new Date(Date.now() - days * DAY_MS).toISOString(),
      toolCallFilter,
    );
  });
}

/** 本所有者全部 Think 行的落盘时间拨回 `days` 天（略早于调用时间）。 */
function backdateMessages(days: number) {
  return runInDurableObject(stub(), (_i, state) => {
    state.storage.sql.exec(
      "UPDATE cf_agents_session_messages SET created_at = ?",
      Date.now() - days * DAY_MS - 60_000,
    );
  });
}

async function cleanOwner() {
  const { bots } = await (await call("/bots")).json<{ bots: { botId: string }[] }>();
  for (const bot of bots) await call(`/bots/${bot.botId}`, { method: "DELETE" });
  await runInDurableObject(stub(), (_i, state) => {
    state.storage.sql.exec("DELETE FROM conn_connections WHERE connection_id <> 'hl'");
    state.storage.sql.exec("DELETE FROM conn_connection_drafts");
    state.storage.sql.exec("DELETE FROM bot_audit_events");
  });
}

beforeAll(installKek);

beforeEach(async () => {
  await env.BOT_CONFIG.put("paused", JSON.stringify({ v: 1, paused: false }));
  await env.BOT_CONFIG.delete("connectors");
});

afterEach(cleanOwner);

const TITLE = "Trading desk standup";
const DESCRIPTION = "Daily sync on positions.";

describe("30 天过期（ADR-0299 §2）", () => {
  it("到期的调用在日常节拍里换「已过期」占位，(a) 字段与对象 id 留；未到期的不动；KV 只许调短；Run 来源 ref 只留 id", async () => {
    await env.BOT_CONFIG.put("connectors", JSON.stringify({ v: 1, contentTtlDays: 7 }));
    const { bot } = await readerBot("Expiry");
    // 同一轮两次读（调用 id 不同）：一条将到期、一条不到期
    const fresh = await chat(
      bot,
      `[tool:${GET_EVENT}@{"eventId":"standup20261114"}] [tool:${GET_EVENT}@{"eventId":"standup20261114"}]`,
      GET_EVENT,
      2,
    );
    expect(JSON.stringify(fresh)).toContain(TITLE);
    const calls = await runInDurableObject(stub(), (_i, state) =>
      state.storage.sql
        .exec<{ tool_call_id: string; connection_id: string }>(
          "SELECT tool_call_id, connection_id FROM conn_connector_tool_calls ORDER BY seq",
        )
        .toArray(),
    );
    expect(calls).toHaveLength(2);
    // 第一条早于 7 天、第二条 3 天前；一个 Run 的来源里塞一个带邮箱的 ref（到期即只留 id）
    await backdate(calls[0]!.tool_call_id, 8);
    await backdate(calls[1]!.tool_call_id, 3);
    // 线程里那条 assistant 消息的落盘时间跟着拨回（换占位只认调用前后时间窗里的行）
    await backdateMessages(8);
    await runInDurableObject(stub(), (_i, state) => {
      state.storage.sql.exec(
        "UPDATE bot_runs SET started_at = ?, taint_sources_json = ? WHERE bot_id = ?",
        new Date(Date.now() - 8 * DAY_MS).toISOString(),
        JSON.stringify([
          { kind: "connector", connector: CONNECTOR, ref: "alice@example.com:standup20261114" },
        ]),
        bot,
      );
    });

    await fireLifecycle();

    const [expired, kept] = await toolParts(bot, GET_EVENT);
    const expiredJson = JSON.stringify(expired);
    expect(expiredJson).toContain("[Content from Google Calendar expired. Read at ");
    expect(expiredJson).not.toContain(TITLE);
    expect(expiredJson).not.toContain(DESCRIPTION);
    expect(expiredJson).not.toContain("alice@example.com");
    expect(expired?.["output"]).toMatchObject({
      connector: CONNECTOR,
      event: { eventId: "standup20261114", status: "confirmed", organizerIsSelf: true },
    });
    expect(expired?.["input"]).toMatchObject({ eventId: "standup20261114" });
    expect(JSON.stringify(kept)).toContain(TITLE);

    const state = await runInDurableObject(stub(), (_i, storage) => ({
      calls: storage.storage.sql
        .exec<{ cleared_at: string | null; clear: string | null }>(
          "SELECT clear, cleared_at FROM conn_connector_tool_calls ORDER BY seq",
        )
        .toArray(),
      refs: createOwnerStores(storage.storage)
        .runs.listByBot(bot, 5)
        .flatMap((run) => run.taintSources.map((source) => source.ref)),
    }));
    expect(state.calls[0]).toMatchObject({ clear: "expired" });
    expect(state.calls[0]?.cleared_at).not.toBeNull();
    expect(state.calls[1]).toEqual({ clear: null, cleared_at: null });
    expect(state.refs).toContain("standup20261114");
    expect(state.refs.join()).not.toContain("@");
  });
});

describe("调用 id 不唯一（有的服务商按序编号）", () => {
  it("断开只换这次调用所在轮次的 tool part：别的轮次里同 id 的 part 不受牵连", async () => {
    const { bot, connectionId } = await readerBot("Reuse");
    // 第一轮经这个连接读；假模型每轮的调用 id 都从 call_fake_1 起
    await chat(bot, `[tool:${GET_EVENT}@{"eventId":"standup20261114"}]`, GET_EVENT);
    await backdateMessages(1);
    await runInDurableObject(stub(), (_i, state) => {
      state.storage.sql.exec(
        "UPDATE conn_connector_tool_calls SET called_at = ?",
        new Date(Date.now() - DAY_MS).toISOString(),
      );
    });
    // 第二轮同一个调用 id，但这一行假装来自另一个连接（断开不该碰它）
    await chat(bot, `[tool:${GET_EVENT}@{"eventId":"standup20261114"}]`, GET_EVENT, 2);
    await runInDurableObject(stub(), (_i, state) => {
      state.storage.sql.exec(
        "UPDATE conn_connector_tool_calls SET connection_id = 'other' WHERE seq = (SELECT MAX(seq) FROM conn_connector_tool_calls)",
      );
    });
    expect((await call(`/connections/${connectionId}`, { method: "DELETE" })).status).toBe(204);
    const [first, second] = await toolParts(bot, GET_EVENT);
    expect(JSON.stringify(first)).toContain("removed when the connection was disconnected");
    expect(JSON.stringify(second)).toContain(TITLE);
  });
});

describe("断开即清与连接审计（ADR-0299 §3 §6）", () => {
  it("断开当场换「已移除」占位并记清除数；建立 / 重新授权 / 授予变更 / 断开 / 撤销失败都写入审计", async () => {
    const { bot, email, connectionId } = await readerBot("Unplug");
    await chat(bot, `[tool:${GET_EVENT}@{"eventId":"standup20261114"}]`, GET_EVENT);
    // 重新授权原连接（同一外部账号直接写回）
    await authorize(email, [bot]);
    // 授予变更：read → off → read
    for (const level of ["off", "read"]) {
      const changed = await webRequest(`/connections/${connectionId}/grants/${bot}`, "PUT", {
        level,
      });
      expect(changed.status).toBe(200);
    }
    // 撤销失败
    await fetch(
      `https://oauth2.googleapis.com/__fake/config?account=${encodeURIComponent(email)}&revokeFails=1`,
      { method: "POST" },
    );
    expect((await call(`/connections/${connectionId}`, { method: "DELETE" })).status).toBe(204);

    const [part] = await toolParts(bot, GET_EVENT);
    expect(JSON.stringify(part)).toContain(
      "[Content from Google Calendar removed when the connection was disconnected.]",
    );
    expect(JSON.stringify(part)).not.toContain(TITLE);
    expect(part?.["output"]).toMatchObject({ event: { eventId: "standup20261114" } });

    const activity = await runInDurableObject(stub(), (_i, ctx) =>
      ctx.storage.sql
        .exec<{ stage: string; detail_json: string }>(
          `SELECT stage, detail_json FROM bot_audit_events
           WHERE bot_id IS NULL AND stage IN (
             'connection_revoke_failed', 'connection_disconnected', 'connection_grant_changed',
             'connection_reauthorized', 'connection_created'
           )
           ORDER BY seq DESC`,
        )
        .toArray()
        .map((row) => ({ stage: row.stage, ...(JSON.parse(row.detail_json) as Frame) })),
    );
    expect(activity.map((event) => event["stage"])).toEqual([
      "connection_revoke_failed",
      "connection_disconnected",
      "connection_grant_changed",
      "connection_grant_changed",
      "connection_reauthorized",
      "connection_created",
    ]);
    expect(activity[1]).toMatchObject({
      connectionId,
      connector: CONNECTOR,
      clearedParts: 1,
      client: "web",
    });
    expect(activity[2]).toMatchObject({ botId: bot, from: "off", to: "read", client: "web" });
    expect(activity[3]).toMatchObject({ botId: bot, from: "read", to: "off" });
    expect(activity[4]).toMatchObject({ addedScopes: false, client: "web" });
    // 审计零内容：不含对方账号
    expect(JSON.stringify(activity)).not.toContain(email);
  });
});

describe("确认卡正文（ADR-0299 §8）", () => {
  it("断开后，这个连接建的对外写审批：意图入参与卡上的对方内容换占位，状态与对象 id 不动", async () => {
    const { bot, connectionId } = await readerBot("Cards");
    // 直接把授予落成 Write（写 scope 的增量授权另有测试），再在所有者 DO 里调写 tool 建卡
    const approvalId = await runInDurableObject(stub(), async (instance, state) => {
      state.storage.sql.exec(
        "UPDATE conn_connections SET scopes_json = json_insert(scopes_json, '$[#]', ?) WHERE connection_id = ?",
        "https://www.googleapis.com/auth/calendar.events",
        connectionId,
      );
      createOwnerStores(state.storage).connections.setGrants([
        { connectionId, botId: bot, level: "write" },
      ]);
      const written = await (
        kernelOf(instance) as unknown as {
          connectors: {
            requestWrite(request: unknown): Promise<{ output: Frame }>;
          };
        }
      ).connectors.requestWrite({
        botId: bot,
        name: "google_calendar__invite_attendees",
        input: { eventId: "standup20261114", attendees: ["carol@example.com"] },
        runId: null,
        source: "user",
        toolCallId: crypto.randomUUID(),
        taintSources: [],
        presetModel: true,
        provenance: { ownerTexts: [], toolTexts: [] },
      });
      return String(written.output["approvalId"]);
    });
    expect((await call(`/connections/${connectionId}`, { method: "DELETE" })).status).toBe(204);
    const approval = await runInDurableObject(stub(), (_i, state) =>
      createOwnerStores(state.storage).approvals.get(approvalId),
    );
    expect(JSON.stringify(approval?.intent)).not.toContain("carol@example.com");
    expect(JSON.stringify(approval?.preview)).not.toContain(TITLE);
    expect(approval).toMatchObject({
      status: "pending",
      intent: { connectionId, args: { eventId: "standup20261114" } },
    });
  });
});

describe("每日调用上限（ADR-0298 §2）", () => {
  it("当日到上限：tool 结果回 connector_daily_limit，Run 照常结束；Calendar 没被再调", async () => {
    await env.BOT_CONFIG.put("connectors", JSON.stringify({ v: 1, dailyCallsPerOwner: 1 }));
    const { bot, email } = await readerBot("Capped");
    const before = await (
      await fetch(`https://oauth2.googleapis.com/__fake/stats?account=${encodeURIComponent(email)}`)
    ).json<{ apiCalls: number }>();
    const second = await chat(
      bot,
      `[tool:${GET_EVENT}@{"eventId":"standup20261114"}] [tool:${GET_EVENT}@{"eventId":"holiday20261115"}]`,
      GET_EVENT,
      2,
    );
    expect(second).toMatchObject({ error: "connector_daily_limit" });
    const after = await (
      await fetch(`https://oauth2.googleapis.com/__fake/stats?account=${encodeURIComponent(email)}`)
    ).json<{ apiCalls: number }>();
    expect(after.apiCalls - before.apiCalls).toBe(1);
    const run = await runInDurableObject(
      stub(),
      (_i, state) => createOwnerStores(state.storage).runs.listByBot(bot, 1)[0],
    );
    expect(run?.status).toBe("succeeded");
  });
});
