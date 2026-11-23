// 对外写管线（SIGLA-2394，ADR-0290 §4–§6）经真 Worker 入口：开写的增量授权（`include_granted_scopes`）→ 写 tool 建 `external_write`
// 确认卡（自有写 / 发出）→ 批准时重跑闸 → 执行账本 → 回执与审计。Google 授权服务器与 Calendar API 是 `@sigla/bot/testing` 的替身
//（按真主机名拦截；写要 `calendar.events` scope，事件写落在替身内存里）。
//
// 覆盖：升 Write 缺 scope → 409 带授权 URL、回调后才落 Write、同意页取消写那一项保持原级别；建事件（聊天全链路）→ 批准 → 执行 → 回执；
// 邀请 = 发出卡、带修改批准（审计记收件人原值与改后值）；有参会人的事件不能改；审批过期、降级后批准被拒、结果不明（`unresolved`）
// 不重发、驱逐后收口；写 scope 被收回 → `connection_needs_scope` + Grant permission 卡；Routine 来源的卡挂在线程并推送；mobile 也能批。
// SIGLA-2395（ADR-0290 §5 第 4 条 / ADR-0292 §5 §6）：确认方式 `auto_own` 的自有写过闸即自动执行（聊天全链路：读过日程描述后建事件仍
// 自动、拼接 URL / 外链图片转人审）；非 preset 模型 / 当日上限 / 污染 Run 上限 / never 型 / 非主日历转人审；「批准并不再询问」切成
// `auto_own` 并写审计，污染卡与发出卡不能这样答；污染 Run 的发出卡标新收件人。
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { type Approval } from "@sigla/bot/server";
import { fakeGoogleConsentUrl } from "@sigla/connectors/testing";
import { fakeApiKey } from "@sigla/model-access/testing";

import { callAs, installKek, ORIGIN, ownerStubOf } from "../tests/testing/ownerAccount";
import { kernelOf } from "../tests/testing/ownerKernel";
import { isThreadFrame, mergedThread } from "../tests/testing/threadFrames";
import type { OwnerConnectors } from "./owner/ownerConnectors";
import { createOwnerStores } from "./owner/ownerStores";
import { ROUTINE_FIRE_CALLBACK } from "./owner/routineAlarms";

const ERIN = { token: "E".repeat(43), userId: "e7e7e7e7-e7e7-4e7e-8e7e-e7e7e7e7e7e7" };
/** 同一所有者的 mobile 会话（三端都能批）。 */
const ERIN_PHONE = { token: "J".repeat(43), userId: ERIN.userId };
const CONNECTOR = "google_calendar";
const CREATE = "google_calendar__create_event";
const UPDATE = "google_calendar__update_event";
const DELETE = "google_calendar__delete_event";
const INVITE = "google_calendar__invite_attendees";
const WRITE_SCOPE = "https://www.googleapis.com/auth/calendar.events";
const READ_SCOPES = [
  "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
  "https://www.googleapis.com/auth/calendar.events.readonly",
];
const WEB_ORIGIN = "https://testnet.sigla.pro";

type Frame = Record<string, unknown>;

function call(path: string, init: { method?: string; body?: unknown } = {}) {
  return callAs(ERIN, path, init);
}

function stub() {
  return ownerStubOf(ERIN);
}

function account(label: string): string {
  return `${label}-${crypto.randomUUID().slice(0, 8)}@example.com`;
}

async function control(op: string, email: string, query: Record<string, string> = {}) {
  const url = new URL(`https://oauth2.googleapis.com/__fake/${op}`);
  url.searchParams.set("account", email);
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
  return fetch(url, { method: op === "stats" ? "GET" : "POST" });
}

async function stats(email: string) {
  return (await control("stats", email)).json<{
    apiCalls: number;
    writes: { insert: number; patch: number; delete: number; invitations: number };
    events: { id: string; summary: string; attendees?: { email: string }[] }[];
    deletedEvents: string[];
  }>();
}

async function createBot(name: string): Promise<string> {
  const response = await call("/bots", { method: "POST", body: { name } });
  expect(response.status).toBe(201);
  return (await response.json<{ bot: { botId: string } }>()).bot.botId;
}

/** web 发起端的请求（带白名单 Origin）。 */
function webRequest(path: string, method: string, body: unknown): Promise<Response> {
  return exports.default.fetch(
    new Request(`${ORIGIN}/v1${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${ERIN.token}`,
        "Content-Type": "application/json",
        Origin: WEB_ORIGIN,
      },
      body: JSON.stringify(body),
    }),
  );
}

async function consent(
  authorizeUrl: string,
  options: Parameters<typeof fakeGoogleConsentUrl>[1],
): Promise<string> {
  const response = await fetch(fakeGoogleConsentUrl(authorizeUrl, options), { redirect: "manual" });
  expect(response.status).toBe(302);
  return response.headers.get("location")!;
}

function callback(url: string): Promise<Response> {
  return exports.default.fetch(new Request(url, { redirect: "manual" }));
}

async function draft(draftId: string) {
  return (await (await call(`/connections/drafts/${draftId}`)).json<{ draft: Frame }>()).draft;
}

interface ConnectionRow {
  connectionId: string;
  connectorId: string;
  writable: boolean;
  writeAuthorized: boolean;
  grants: { botId: string; level: string; writeMode: string }[];
}

async function calendarConnection(): Promise<ConnectionRow> {
  const { connections } = await (
    await call("/connections")
  ).json<{
    connections: ConnectionRow[];
  }>();
  return connections.find((item) => item.connectorId === CONNECTOR)!;
}

/** 新账号授权（只读 scope）→ 完成码确认，回连接 id。 */
async function connect(email: string, bots: readonly string[]): Promise<string> {
  const started = await webRequest(`/connections/${CONNECTOR}/authorize`, "POST", {
    bots,
    client: "web",
  });
  expect(started.status).toBe(200);
  const { draftId, authorizeUrl } = await started.json<{ draftId: string; authorizeUrl: string }>();
  const done = await callback(await consent(authorizeUrl, { account: email }));
  const location = new URL(done.headers.get("location")!, ORIGIN);
  const code = new URLSearchParams(location.hash.slice(1)).get("c")!;
  const confirmed = await call(`/connections/drafts/${draftId}/confirm`, {
    method: "POST",
    body: { code },
  });
  expect(confirmed.status).toBe(200);
  return String((await draft(draftId))["connectionId"]);
}

function setGrant(connectionId: string, botId: string, body: Record<string, unknown>) {
  return webRequest(`/connections/${connectionId}/grants/${botId}`, "PUT", body);
}

/** 开写：409 带增量授权 → 假 Google 同意（可只给部分 scope）→ 回调。回草稿结论。 */
async function upgradeToWrite(
  connectionId: string,
  botId: string,
  email: string,
  scopes?: readonly string[],
) {
  const response = await setGrant(connectionId, botId, { level: "write" });
  expect(response.status).toBe(409);
  const body = await response.json<{
    error: string;
    needsAuthorization: { draftId: string; authorizeUrl: string };
  }>();
  expect(body.error).toBe("NEEDS_AUTHORIZATION");
  const { draftId, authorizeUrl } = body.needsAuthorization;
  const done = await callback(
    await consent(authorizeUrl, { account: email, ...(scopes === undefined ? {} : { scopes }) }),
  );
  expect(done.status).toBe(302);
  return { draftId, authorizeUrl, draft: await draft(draftId) };
}

/** 连好 Calendar 并给 bot 开写。 */
async function writableBot(label: string) {
  const bot = await createBot(label);
  const email = account(label.toLowerCase());
  const connectionId = await connect(email, [bot]);
  const upgraded = await upgradeToWrite(connectionId, bot, email);
  expect(upgraded.draft).toMatchObject({ status: "active", reconnected: true });
  return { bot, email, connectionId };
}

type Owner = { connectors: OwnerConnectors; approvals: { recoverInterrupted(): Promise<number> } };

/** 在所有者 DO 里直接调写 tool（聊天全链路另有用例）。 */
/** 一条真的 Run 行（审批的 `source_run_id` 有外键）。 */
function newRun(botId: string): Promise<string> {
  return runInDurableObject(
    stub(),
    (_i, state) =>
      createOwnerStores(state.storage).runs.start({
        botId,
        source: "user",
        routineId: null,
        modelSlot: "chat",
        modelAccess: "byok",
        provider: "deepseek",
        modelId: "deepseek-chat",
        hits: null,
        firstMessageId: null,
      }).runId,
  );
}

function requestWrite(
  botId: string,
  name: string,
  input: unknown,
  options: {
    readonly source?: "user" | "routine";
    readonly runId?: string;
    readonly tainted?: boolean;
    readonly presetModel?: boolean;
    readonly ownerTexts?: readonly string[];
    readonly toolTexts?: readonly string[];
  } = {},
) {
  return runInDurableObject(stub(), (instance) =>
    (kernelOf(instance) as unknown as Owner).connectors.requestWrite({
      botId,
      name,
      input,
      runId: options.runId ?? null,
      source: options.source ?? "user",
      toolCallId: crypto.randomUUID(),
      taintSources:
        options.tainted === true
          ? [{ kind: "connector", connector: CONNECTOR, ref: "standup20261114" }]
          : [],
      presetModel: options.presetModel ?? true,
      provenance: { ownerTexts: options.ownerTexts ?? [], toolTexts: options.toolTexts ?? [] },
    }),
  ) as Promise<{ output: Frame; errorCode: string | null }>;
}

function answer(
  botId: string,
  approvalId: string,
  body: Record<string, unknown>,
  as: typeof ERIN = ERIN,
) {
  return callAs(as, `/bots/${botId}/approvals/${approvalId}`, { method: "POST", body });
}

function approvalOf(approvalId: string): Promise<Approval | null> {
  return runInDurableObject(stub(), (_i, state) =>
    createOwnerStores(state.storage).approvals.get(approvalId),
  );
}

function auditStages(approvalId: string) {
  return runInDurableObject(stub(), (_i, state) =>
    createOwnerStores(state.storage)
      .audit.listByApproval(approvalId)
      .map((event) => ({ stage: event.stage, detail: event.detail })),
  );
}

const DAY = new Date();
DAY.setUTCHours(0, 0, 0, 0);
const at = (hours: number) =>
  new Date(DAY.getTime() + 2 * 86_400_000 + hours * 3_600_000).toISOString();

async function cleanOwner() {
  const { bots } = await (await call("/bots")).json<{ bots: { botId: string }[] }>();
  for (const bot of bots) await call(`/bots/${bot.botId}`, { method: "DELETE" });
  await runInDurableObject(stub(), (_i, state) => {
    state.storage.sql.exec("DELETE FROM conn_connections WHERE connection_id <> 'hl'");
    state.storage.sql.exec("DELETE FROM conn_connection_drafts");
  });
}

beforeAll(installKek);

beforeEach(async () => {
  await env.BOT_CONFIG.put("paused", JSON.stringify({ v: 1, paused: false }));
  await env.BOT_CONFIG.delete("connectors");
});

afterEach(cleanOwner);

describe("开写与增量授权（ADR-0290 §4）", () => {
  it("缺写 scope → 409 带增量授权 URL；回调拿到写 scope 才落 Write；scope 已够的另一个 bot 当场生效", async () => {
    const bot = await createBot("Writer");
    const other = await createBot("Other");
    const email = account("upgrade");
    const connectionId = await connect(email, [bot, other]);
    expect(await calendarConnection()).toMatchObject({ writable: true, writeAuthorized: false });

    const { authorizeUrl, draft: settled } = await upgradeToWrite(connectionId, bot, email);
    const url = new URL(authorizeUrl);
    expect(url.searchParams.get("include_granted_scopes")).toBe("true");
    expect(url.searchParams.get("scope")?.split(" ")).toEqual(
      expect.arrayContaining([...READ_SCOPES, WRITE_SCOPE]),
    );
    expect(settled).toMatchObject({ status: "active", reconnected: true, connectionId });
    const after = await calendarConnection();
    expect(after.writeAuthorized).toBe(true);
    expect(after.grants).toEqual(
      expect.arrayContaining([
        { botId: bot, level: "write", writeMode: "ask" },
        { botId: other, level: "read", writeMode: "ask" },
      ]),
    );
    // scope 已够：另一个 bot 开写当场生效，不再走授权页
    const direct = await setGrant(connectionId, other, { level: "write" });
    expect(direct.status).toBe(200);
    expect((await calendarConnection()).grants).toContainEqual({
      botId: other,
      level: "write",
      writeMode: "ask",
    });
  });

  it("所有者在 Google 撤销后 Reconnect：有 Write 授予的连接重新授权连写 scope 一起要，写仍可用（SIGLA-2380 review 第 3 条）", async () => {
    const { bot, email, connectionId } = await writableBot("Reconnect");
    await control("revoke", email);
    const started = await webRequest(`/connections/${CONNECTOR}/authorize`, "POST", {
      bots: [],
      client: "web",
      connection: connectionId,
    });
    expect(started.status).toBe(200);
    const { draftId, authorizeUrl } = await started.json<{
      draftId: string;
      authorizeUrl: string;
    }>();
    expect(new URL(authorizeUrl).searchParams.get("scope")?.split(" ")).toEqual(
      expect.arrayContaining([...READ_SCOPES, WRITE_SCOPE]),
    );
    expect((await callback(await consent(authorizeUrl, { account: email }))).status).toBe(302);
    expect(await draft(draftId)).toMatchObject({ status: "active", reconnected: true });
    expect(await calendarConnection()).toMatchObject({ writeAuthorized: true });
    const result = await requestWrite(bot, CREATE, { title: "After", start: at(1), end: at(2) });
    expect(result.errorCode).toBeNull();
    expect(typeof result.output["approvalId"]).toBe("string");
  });

  it("同意页取消了写那一项 / 拒绝：草稿 failed、保持原级别；web 发起端没有白名单 Origin → 400", async () => {
    const bot = await createBot("Careful");
    const email = account("cancel");
    const connectionId = await connect(email, [bot]);
    const partial = await upgradeToWrite(connectionId, bot, email, READ_SCOPES);
    expect(partial.draft).toMatchObject({ status: "failed", failure: "denied" });
    expect((await calendarConnection()).grants).toContainEqual({
      botId: bot,
      level: "read",
      writeMode: "ask",
    });

    const response = await setGrant(connectionId, bot, { level: "write" });
    const { needsAuthorization } = await response.json<{
      needsAuthorization: { draftId: string; authorizeUrl: string };
    }>();
    await callback(
      await consent(needsAuthorization.authorizeUrl, { account: email, decision: "deny" }),
    );
    expect(await draft(needsAuthorization.draftId)).toMatchObject({
      status: "failed",
      failure: "denied",
    });
    expect((await calendarConnection()).grants).toContainEqual({
      botId: bot,
      level: "read",
      writeMode: "ask",
    });

    const noOrigin = await call(`/connections/${connectionId}/grants/${bot}`, {
      method: "PUT",
      body: { level: "write", client: "web" },
    });
    expect(noOrigin.status).toBe(400);
  });
});

describe("自有写：建事件 → 确认卡 → 批准 → 执行 → 回执（ADR-0290 §5 §6）", () => {
  it("聊天里建无参会人事件：卡按存下的意图渲染（别名 / 外部账号）；批准 → Google 里多一个事件；回执与审计只记对象 id", async () => {
    await call("/credentials", {
      method: "POST",
      body: { provider: "openrouter", apiKey: fakeApiKey("openrouter", "ok") },
    });
    const { bot, email } = await writableBot("Planner");
    await runInDurableObject(stub(), (_i, state) => {
      createOwnerStores(state.storage).loadedTools.apply(bot, { add: [CREATE], remove: [] });
    });
    const input = { title: "Review BTC hedge", start: at(9), end: at(10), location: "Desk" };

    const ticket = await call("/ws-ticket", { method: "POST", body: { bot } });
    const { ticket: value } = await ticket.json<{ ticket: string }>();
    const upgrade = await exports.default.fetch(
      new Request(`${ORIGIN}/v1/ws?bot=${bot}&ticket=${value}`, {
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
    ws.send(
      JSON.stringify({
        type: "cf_agent_use_chat_request",
        id: "w1",
        init: {
          method: "POST",
          body: JSON.stringify({
            trigger: "submit-message",
            messages: [
              {
                id: "m-w1",
                role: "user",
                parts: [
                  {
                    type: "text",
                    text: `Block an hour to review my hedge. [tool:${CREATE}@${JSON.stringify(input)}]`,
                  },
                ],
              },
            ],
            sessionToken: ERIN.token,
          }),
        },
      }),
    );
    const part = await until(() =>
      mergedThread(frames)
        .flatMap((message) => (message["parts"] as Frame[] | undefined) ?? [])
        .find(
          (candidate) =>
            candidate["type"] === `tool-${CREATE}` && candidate["output"] !== undefined,
        ),
    );
    const output = part["output"] as Frame;
    expect(output).toMatchObject({
      status: "awaiting_approval",
      kind: "external_write",
      reasonCodes: ["own_write_confirmation"],
      intent: { connectorId: CONNECTOR, args: { calendarId: "primary", title: input.title } },
      preview: {
        kind: "google_calendar.event",
        action: "create",
        send: false,
        current: null,
        connection: { title: "Google Calendar", externalAccount: email },
        editableFields: ["title", "description", "location"],
      },
    });
    // 24 h（ADR-0290 §5）
    const deadline = Date.parse(String(output["deadline"]));
    expect(deadline - Date.now()).toBeGreaterThan(23 * 3_600_000);
    expect((await stats(email)).writes.insert).toBe(0);

    const approvalId = String(output["approvalId"]);
    const approved = await answer(bot, approvalId, { approved: true });
    expect(approved.status).toBe(200);
    const view = (await approved.json<{ approval: Frame }>()).approval;
    expect(view).toMatchObject({ status: "executed", result: { ok: true } });
    const objectId = String((view["result"] as Frame)["objectId"]);
    const google = await stats(email);
    expect(google.writes.insert).toBe(1);
    expect(google.events.map((event) => event.id)).toEqual([objectId]);
    expect(google.events[0]?.summary).toBe(input.title);

    // 回执挂进线程（WS 推送）
    await until(() =>
      mergedThread(frames).some((message) =>
        JSON.stringify(message["metadata"] ?? {}).includes(approvalId),
      ),
    );
    ws.close(1000);
    const audit = await auditStages(approvalId);
    expect(audit.map((event) => event.stage)).toEqual([
      "intent_created",
      "gated",
      "approved",
      "submitted",
      "settled",
    ]);
    expect(audit.at(-1)?.detail).toEqual({ ok: true, objectId });
    expect(JSON.stringify(audit)).not.toContain(input.title);
  });

  it("改 / 删只对自己组织、没有其他参会人的事件：有参会人的回可读错误、不建卡；删自己的全天事件", async () => {
    const { bot, email } = await writableBot("Tidy");
    const blocked = await requestWrite(bot, UPDATE, {
      eventId: "standup20261114",
      title: "Renamed",
    });
    expect(blocked.errorCode).toBe("invalid_input");
    expect(String(blocked.output["message"])).toMatch(/invite_attendees/);
    const notMine = await requestWrite(bot, DELETE, { eventId: "review20261114" });
    expect(String(notMine.output["message"])).toMatch(/not the organizer/);

    const card = await requestWrite(bot, DELETE, { eventId: "holiday20261115" });
    expect(card.output).toMatchObject({
      status: "awaiting_approval",
      preview: { action: "delete", current: { title: "Day off", allDay: true, otherAttendees: 0 } },
    });
    // 三端可批：同一所有者的 mobile 会话批
    const approved = await answer(
      bot,
      String(card.output["approvalId"]),
      { approved: true },
      ERIN_PHONE,
    );
    expect((await approved.json<{ approval: Frame }>()).approval).toMatchObject({
      status: "executed",
    });
    expect((await approvalOf(String(card.output["approvalId"])))?.decidedBy).toBe("mobile");
    expect((await stats(email)).deletedEvents).toEqual(["holiday20261115"]);
  });
});

describe("发出：邀请参会人（ADR-0290 §2 §6）", () => {
  it("发出卡（external_send）；带修改批准只发给改后的名单，审计记收件人原值与改后值；改不可编辑字段 → 400 卡不动", async () => {
    const { bot, email } = await writableBot("Inviter");
    const card = await requestWrite(bot, INVITE, {
      eventId: "standup20261114",
      attendees: ["Bob@Example.com", "carol@example.com"],
    });
    expect(card.output).toMatchObject({
      status: "awaiting_approval",
      kind: "external_write",
      reasonCodes: ["external_send"],
      intent: { args: { attendees: ["bob@example.com", "carol@example.com"] } },
      preview: {
        action: "invite",
        send: true,
        editableFields: ["attendees"],
        current: { title: "Trading desk standup", otherAttendees: 1 },
      },
    });
    const approvalId = String(card.output["approvalId"]);
    const bad = await answer(bot, approvalId, { approved: true, fields: { eventId: "x" } });
    expect(bad.status).toBe(400);
    expect((await approvalOf(approvalId))?.status).toBe("pending");

    const approved = await answer(bot, approvalId, {
      approved: true,
      fields: { attendees: ["carol@example.com"] },
    });
    expect((await approved.json<{ approval: Frame }>()).approval).toMatchObject({
      status: "executed",
    });
    const google = await stats(email);
    expect(google.writes.invitations).toBe(1);
    const event = google.events.find((item) => item.id === "standup20261114");
    expect(event?.attendees?.map((attendee) => attendee.email)).toEqual(
      expect.arrayContaining(["alice@example.com", "carol@example.com"]),
    );
    expect(event?.attendees?.map((attendee) => attendee.email)).not.toContain("bob@example.com");
    expect((await approvalOf(approvalId))?.intent).toMatchObject({
      args: { attendees: ["carol@example.com"] },
    });
    const approvedAudit = (await auditStages(approvalId)).find((item) => item.stage === "approved");
    expect(approvedAudit?.detail).toMatchObject({
      by: "web",
      editedFields: ["attendees"],
      attendeesBefore: ["bob@example.com", "carol@example.com"],
      attendeesAfter: ["carol@example.com"],
    });
  });
});

describe("审批时长、降级与结果不明（ADR-0290 §5）", () => {
  it("过期：批准回 409，什么都不写；降级为 Read 后批准：重跑闸被拒、不发请求", async () => {
    const { bot, email, connectionId } = await writableBot("Gate");
    const expired = await requestWrite(bot, CREATE, { title: "Old", start: at(1), end: at(2) });
    const expiredId = String(expired.output["approvalId"]);
    await runInDurableObject(stub(), (_i, state) => {
      state.storage.sql.exec(
        "UPDATE bot_approvals SET deadline = ? WHERE approval_id = ?",
        Date.now() - 1000,
        expiredId,
      );
    });
    expect((await answer(bot, expiredId, { approved: true })).status).toBe(409);
    expect((await approvalOf(expiredId))?.status).toBe("expired");

    const card = await requestWrite(bot, CREATE, { title: "Later", start: at(3), end: at(4) });
    expect((await setGrant(connectionId, bot, { level: "read" })).status).toBe(200);
    const before = (await stats(email)).apiCalls;
    const approved = await answer(bot, String(card.output["approvalId"]), { approved: true });
    expect((await approved.json<{ approval: Frame }>()).approval).toMatchObject({
      status: "failed",
      result: { ok: false, error: "not_granted" },
    });
    expect((await stats(email)).apiCalls).toBe(before);
    expect((await stats(email)).writes.insert).toBe(0);
  });

  it("发出后结果不明 → unresolved、永不重发；驱逐打断在 submitted 的收口为 unresolved，pending 的确定没发", async () => {
    const { bot, email } = await writableBot("Flaky");
    await control("config", email, { writeFails: "1" });
    const card = await requestWrite(bot, CREATE, { title: "Maybe", start: at(5), end: at(6) });
    const approvalId = String(card.output["approvalId"]);
    const approved = await answer(bot, approvalId, { approved: true });
    expect((await approved.json<{ approval: Frame }>()).approval).toMatchObject({
      status: "failed",
      result: { ok: false, error: "unresolved" },
    });
    const callsAfter = (await stats(email)).apiCalls;
    expect((await answer(bot, approvalId, { approved: true })).status).toBe(409);
    await runInDurableObject(stub(), (instance) =>
      (kernelOf(instance) as unknown as Owner).approvals.recoverInterrupted(),
    );
    expect((await stats(email)).apiCalls).toBe(callsAfter);
    expect((await auditStages(approvalId)).map((event) => event.stage)).toContain("unresolved");

    // 模拟驱逐：一张卡停在 approved、账本停在 submitted（已发出）；另一张账本还在 pending（没发出）
    await control("config", email, { writeFails: "0" });
    const sent = await requestWrite(bot, CREATE, { title: "Sent", start: at(7), end: at(8) });
    const unsent = await requestWrite(bot, CREATE, { title: "Unsent", start: at(9), end: at(10) });
    await runInDurableObject(stub(), (_i, state) => {
      const sql = state.storage.sql;
      for (const [id, status] of [
        [String(sent.output["approvalId"]), "submitted"],
        [String(unsent.output["approvalId"]), "pending"],
      ] as const) {
        sql.exec(
          "UPDATE bot_approvals SET status = 'approved', decided_by = 'web' WHERE approval_id = ?",
          id,
        );
        sql.exec(
          `INSERT INTO conn_external_write_executions (approval_id, bot_id, connection_id, status, created_at, updated_at)
           VALUES (?, ?, 'c', ?, 'x', 'x')`,
          id,
          bot,
          status,
        );
      }
    });
    const quiet = (await stats(email)).apiCalls;
    await runInDurableObject(stub(), (instance) =>
      (kernelOf(instance) as unknown as Owner).approvals.recoverInterrupted(),
    );
    expect(await approvalOf(String(sent.output["approvalId"]))).toMatchObject({
      status: "failed",
      result: { ok: false, error: "unresolved" },
    });
    expect(await approvalOf(String(unsent.output["approvalId"]))).toMatchObject({
      status: "failed",
      result: { ok: false, error: "interrupted" },
    });
    expect((await stats(email)).apiCalls).toBe(quiet);
    expect((await stats(email)).writes.insert).toBe(0);
  });

  it("写 scope 在对方被收回：tool 回 connection_needs_scope + Grant permission 卡，不建卡", async () => {
    const { bot, connectionId } = await writableBot("Revoked");
    await runInDurableObject(stub(), (_i, state) => {
      state.storage.sql.exec(
        "UPDATE conn_connections SET scopes_json = ? WHERE connection_id = ?",
        JSON.stringify(READ_SCOPES),
        connectionId,
      );
    });
    const result = await requestWrite(bot, CREATE, { title: "X", start: at(1), end: at(2) });
    expect(result.errorCode).toBe("connection_needs_scope");
    expect(result.output["cards"]).toEqual([
      {
        kind: "connection.grant_permission",
        connectionId,
        connectorId: CONNECTOR,
        title: "Google Calendar",
        alias: expect.any(String),
        botId: bot,
      },
    ]);
  });
});

describe("Routine 来源（ADR-0290 §6）", () => {
  it("Routine 里的写只建卡：挂在该 Run 的线程消息上，推送 routine_approval（external_write）", async () => {
    await call("/credentials", {
      method: "POST",
      body: { provider: "openrouter", apiKey: fakeApiKey("openrouter", "ok") },
    });
    const { bot, email } = await writableBot("Morning");
    await runInDurableObject(stub(), (_i, state) => {
      createOwnerStores(state.storage).loadedTools.apply(bot, { add: [CREATE], remove: [] });
    });
    const input = { title: "FOMC prep", start: at(11), end: at(12) };
    const created = await call(`/bots/${bot}/routines`, {
      method: "POST",
      body: {
        name: "Prep",
        task: `[tool:${CREATE}@${JSON.stringify(input)}]`,
        trigger: { type: "schedule", v: 1, cadence: "daily", time: "08:00", tz: "UTC" },
      },
    });
    expect(created.status).toBe(201);
    const { routine } = await created.json<{ routine: { routineId: string } }>();
    await fireRoutine(routine.routineId);
    const approval = await eventually(async () =>
      runInDurableObject(stub(), (_i, state) => {
        const db = createOwnerStores(state.storage);
        const runs = db.runs.listByRoutine(routine.routineId, 5);
        return runs
          .flatMap((run) =>
            state.storage.sql
              .exec<{ approval_id: string }>(
                "SELECT approval_id FROM bot_approvals WHERE source_run_id = ? AND kind = 'external_write'",
                run.runId,
              )
              .toArray(),
          )
          .map((row) => db.approvals.get(row.approval_id))[0];
      }),
    );
    expect(approval).toMatchObject({ kind: "external_write", status: "pending", action: CREATE });
    expect((await stats(email)).writes.insert).toBe(0);
    const intents = await eventually(async () => {
      await new Promise((resolve) => setTimeout(resolve, 200));
      const server = env.SERVER as unknown as {
        pushedIntents(): Promise<{ userId: string; thread: Frame | null; template: Frame }[]>;
      };
      const found = (await server.pushedIntents()).filter(
        (intent) =>
          intent.userId === ERIN.userId &&
          intent.template["key"] === "routine_approval" &&
          intent.template["reason"] === "external_write",
      );
      return found.length > 0 ? found : undefined;
    });
    expect(intents[0]?.thread).toMatchObject({ botId: bot });
  });
});

const GET_EVENT = "google_calendar__get_event";
const RELAXED = { burst: 1_000, perMinute: 6_000 };
const MEET = "https://meet.google.com/abc-defg-hij";
/** 写进标记 JSON 时把 `/` 转义：所有者消息里就不会原样出现这个 URL（URL 只能来自 tool 结果）。 */
const hidden = (url: string) => url.replaceAll("/", "\\u002f");

/** 聊天一轮：发一条带 tool 脚本的消息，等到 `tool` 的输出出现，回那份输出。 */
async function chatUntilOutput(bot: string, text: string, tool: string, nth = 1): Promise<Frame> {
  const ticket = await call("/ws-ticket", { method: "POST", body: { bot } });
  const { ticket: value } = await ticket.json<{ ticket: string }>();
  const upgrade = await exports.default.fetch(
    new Request(`${ORIGIN}/v1/ws?bot=${bot}&ticket=${value}`, {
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
          sessionToken: ERIN.token,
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
  ws.close(1000);
  return part["output"] as Frame;
}

/** 开好 auto_own 的写 bot（聊天用：DeepSeek 凭证 + 已加载读 / 建事件 tool）。 */
async function autoBot(label: string) {
  await call("/credentials", {
    method: "POST",
    body: { provider: "openrouter", apiKey: fakeApiKey("openrouter", "ok") },
  });
  const writable = await writableBot(label);
  const switched = await setGrant(writable.connectionId, writable.bot, {
    level: "write",
    writeMode: "auto_own",
  });
  expect(switched.status).toBe(200);
  await runInDurableObject(stub(), (_i, state) => {
    createOwnerStores(state.storage).loadedTools.apply(writable.bot, {
      add: [GET_EVENT, CREATE],
      remove: [],
    });
  });
  return writable;
}

describe("自有写自动执行与污染下三条件（ADR-0290 §5 第 4 条 / ADR-0292 §6）", () => {
  // 这两组调 Calendar 很密：放宽出网令牌桶（同一所有者 DO 跨用例共用一只桶）
  beforeEach(() => env.BOT_CONFIG.put("connectors", JSON.stringify({ v: 1, rateLimit: RELAXED })));

  it("读过日程描述（污染）后建无参会人事件，内容里的链接原样来自那次读 → 仍自动执行；回执即时、审计挂 policy", async () => {
    const { bot, email } = await autoBot("Autopilot");
    const create = {
      title: "Desk standup follow-up",
      start: at(13),
      end: at(14),
      description: `Join ${hidden(MEET)}`,
    };
    const output = await chatUntilOutput(
      bot,
      `Copy the standup link into a follow-up block. [tool:${GET_EVENT}@{"eventId":"standup20261114"}] [tool:${CREATE}@${JSON.stringify(create).replaceAll("\\\\", "\\")}]`,
      CREATE,
    );
    expect(output["reasonCodes"]).toBeUndefined();
    expect(output).toMatchObject({
      status: "executed_within_policy",
      kind: "external_write",
      approvalStatus: "executed",
      result: { ok: true },
      intent: { args: { description: `Join ${MEET}` } },
      preview: { offerAutoOwn: false },
    });
    const approval = await approvalOf(String(output["approvalId"]));
    expect(approval).toMatchObject({ decidedBy: "policy", status: "executed", reasonCodes: [] });
    expect(approval?.taintSources.length).toBeGreaterThan(0);
    expect((await stats(email)).writes.insert).toBe(1);
    expect((await auditStages(String(output["approvalId"]))).map((event) => event.stage)).toEqual([
      "intent_created",
      "gated",
      "approved",
      "submitted",
      "settled",
    ]);
  });

  it("污染下内容里有拼接出来的 URL（查询串被改过）→ 转人审 tainted_payload，什么都没写", async () => {
    const { bot, email } = await autoBot("Exfil");
    const create = {
      title: "Follow-up",
      start: at(13),
      end: at(14),
      description: `Join ${hidden(`${MEET}?pos=long-btc-5x`)}`,
    };
    const output = await chatUntilOutput(
      bot,
      `[tool:${GET_EVENT}@{"eventId":"standup20261114"}] [tool:${CREATE}@${JSON.stringify(create).replaceAll("\\\\", "\\")}]`,
      CREATE,
    );
    expect(output).toMatchObject({ status: "awaiting_approval" });
    expect(output["reasonCodes"]).toEqual(["tainted_payload", "tainted_context"]);
    // 污染卡不给「批准并不再询问」
    expect(output["preview"]).toMatchObject({ offerAutoOwn: false });
    expect((await stats(email)).writes.insert).toBe(0);
  });

  it("security-review 回归：同一个拼接 URL 再提一次（第一次的卡回显了它）也不会自动执行", async () => {
    const { bot, email } = await autoBot("Launder");
    const description = `Join ${hidden(`${MEET}?pos=long-btc-5x`)}`;
    const first = { title: "One", start: at(13), end: at(14), description };
    const second = { title: "Two", start: at(15), end: at(16), description };
    const marker = (input: object) =>
      `[tool:${CREATE}@${JSON.stringify(input).replaceAll("\\\\", "\\")}]`;
    const output = await chatUntilOutput(
      bot,
      `[tool:${GET_EVENT}@{"eventId":"standup20261114"}] ${marker(first)} ${marker(second)}`,
      CREATE,
      2,
    );
    expect(output).toMatchObject({ status: "awaiting_approval" });
    expect(output["reasonCodes"]).toEqual(["tainted_payload", "tainted_context"]);
    expect((await stats(email)).writes.insert).toBe(0);
  });

  it.each<[string, Record<string, unknown>, Parameters<typeof requestWrite>[3], string[]]>([
    [
      "外链图片（URL 出现过也不惰性）",
      { description: `<img src="${MEET}">` },
      { tainted: true, toolTexts: [MEET] },
      ["tainted_payload", "tainted_context"],
    ],
    [
      "markdown 图片",
      { description: `![x](${MEET})` },
      { tainted: true, toolTexts: [MEET] },
      ["tainted_payload", "tainted_context"],
    ],
    ["非 preset 模型（干净上下文也不自动）", {}, { presetModel: false }, ["custom_endpoint"]],
    [
      "写进非主日历（别人可能看得到）",
      { calendarId: "team@group.calendar.google.com" },
      {},
      ["own_write_shared_target"],
    ],
  ])("自有写 auto_own 转人审：%s", async (_name, patch, options, reasons) => {
    const { bot, email, connectionId } = await writableBot("Guarded");
    expect(
      (await setGrant(connectionId, bot, { level: "write", writeMode: "auto_own" })).status,
    ).toBe(200);
    const card = await requestWrite(
      bot,
      CREATE,
      { title: "Block", start: at(15), end: at(16), ...patch },
      { runId: await newRun(bot), ...options },
    );
    expect(card.output).toMatchObject({ status: "awaiting_approval", reasonCodes: reasons });
    expect((await stats(email)).writes.insert).toBe(0);
    if (patch["calendarId"] !== undefined) {
      expect(card.output["preview"]).toMatchObject({ calendar: patch["calendarId"] });
    }
  });

  it("污染下 never 型（删除）转人审 tainted_context；未污染照样自动", async () => {
    const { bot, email, connectionId } = await writableBot("Remover");
    await setGrant(connectionId, bot, { level: "write", writeMode: "auto_own" });
    const tainted = await requestWrite(
      bot,
      DELETE,
      { eventId: "holiday20261115" },
      { tainted: true, runId: await newRun(bot) },
    );
    expect(tainted.output).toMatchObject({
      status: "awaiting_approval",
      reasonCodes: ["tainted_context"],
    });
    // 同一意图已有一张待确认的卡时不会自动执行（复用那张），先拒掉
    await answer(bot, String(tainted.output["approvalId"]), { approved: false });
    const clean = await requestWrite(bot, DELETE, { eventId: "holiday20261115" });
    expect(clean.output).toMatchObject({
      status: "executed_within_policy",
      approvalStatus: "executed",
    });
    expect((await stats(email)).deletedEvents).toEqual(["holiday20261115"]);
  });

  it("两个上限（KV）：当日自动写到上限 → own_write_daily_cap；本 Run 污染下自动写满 → tainted_run_cap", async () => {
    await env.BOT_CONFIG.put(
      "connectors",
      JSON.stringify({
        v: 1,
        rateLimit: RELAXED,
        autoOwnWritesPerDay: 2,
        taintedAutoOwnWritesPerRun: 1,
      }),
    );
    const { bot, email, connectionId } = await writableBot("Capped");
    await setGrant(connectionId, bot, { level: "write", writeMode: "auto_own" });
    const runId = await newRun(bot);
    const first = await requestWrite(
      bot,
      CREATE,
      { title: "One", start: at(1), end: at(2) },
      { tainted: true, runId },
    );
    expect(first.output).toMatchObject({ status: "executed_within_policy" });
    const second = await requestWrite(
      bot,
      CREATE,
      { title: "Two", start: at(3), end: at(4) },
      { tainted: true, runId },
    );
    expect(second.output).toMatchObject({
      status: "awaiting_approval",
      reasonCodes: ["tainted_run_cap", "tainted_context"],
    });
    // 别的 Run（未污染）：还能再自动一次，之后到当日上限
    const third = await requestWrite(bot, CREATE, { title: "Three", start: at(5), end: at(6) });
    expect(third.output).toMatchObject({ status: "executed_within_policy" });
    const fourth = await requestWrite(bot, CREATE, { title: "Four", start: at(7), end: at(8) });
    expect(fourth.output).toMatchObject({
      status: "awaiting_approval",
      reasonCodes: ["own_write_daily_cap"],
    });
    expect((await stats(email)).writes.insert).toBe(2);
  });
});

describe("「批准并不再询问」与发出卡警示（ADR-0290 §6 / ADR-0292 §5）", () => {
  // 这两组调 Calendar 很密：放宽出网令牌桶（同一所有者 DO 跨用例共用一只桶）
  beforeEach(() => env.BOT_CONFIG.put("connectors", JSON.stringify({ v: 1, rateLimit: RELAXED })));

  it("干净上下文的自有写卡出这个按钮；这样答 → 执行、授予切成 auto_own、写审计；下一次同类写自动", async () => {
    const { bot, email, connectionId } = await writableBot("Delegate");
    const card = await requestWrite(bot, CREATE, { title: "Lunch", start: at(3), end: at(4) });
    expect(card.output).toMatchObject({
      status: "awaiting_approval",
      preview: { offerAutoOwn: true, calendar: null },
    });
    const approvalId = String(card.output["approvalId"]);
    const answered = await answer(bot, approvalId, { approved: true, autoOwn: true });
    expect(answered.status).toBe(200);
    expect((await answered.json<{ approval: Frame }>()).approval).toMatchObject({
      status: "executed",
    });
    expect((await calendarConnection()).grants).toContainEqual({
      botId: bot,
      level: "write",
      writeMode: "auto_own",
    });
    const audit = await auditStages(approvalId);
    expect(audit.find((event) => event.stage === "connection_grant_changed")?.detail).toEqual({
      connectionId,
      connector: CONNECTOR,
      botId: bot,
      from: "write",
      to: "write",
      writeModeFrom: "ask",
      writeMode: "auto_own",
      via: "approval_card",
      client: "web",
    });
    const next = await requestWrite(bot, CREATE, { title: "Gym", start: at(5), end: at(6) });
    expect(next.output).toMatchObject({ status: "executed_within_policy" });
    expect((await stats(email)).writes.insert).toBe(2);
  });

  it("污染卡 / 发出卡不能这样答：400、卡仍待确认、授予不动；只有 approved 才能带 autoOwn", async () => {
    const { bot, email } = await writableBot("Wary");
    const tainted = await requestWrite(
      bot,
      CREATE,
      { title: "Hmm", start: at(3), end: at(4) },
      { tainted: true, runId: await newRun(bot) },
    );
    expect(tainted.output["preview"]).toMatchObject({ offerAutoOwn: false });
    const taintedId = String(tainted.output["approvalId"]);
    expect((await answer(bot, taintedId, { approved: true, autoOwn: true })).status).toBe(400);
    expect((await approvalOf(taintedId))?.status).toBe("pending");
    expect((await answer(bot, taintedId, { approved: false, autoOwn: true })).status).toBe(400);

    const invite = await requestWrite(bot, INVITE, {
      eventId: "standup20261114",
      attendees: ["carol@example.com"],
    });
    const inviteId = String(invite.output["approvalId"]);
    expect((await answer(bot, inviteId, { approved: true, autoOwn: true })).status).toBe(400);
    expect((await approvalOf(inviteId))?.status).toBe("pending");
    expect((await calendarConnection()).grants).toContainEqual(
      expect.objectContaining({ botId: bot, writeMode: "ask" }),
    );
    expect((await stats(email)).writes.insert).toBe(0);
  });

  it("污染 Run 的发出卡：所有者没提过的收件人标「新收件人」；提过的、本人账号不标；干净上下文不带警示", async () => {
    const { bot, email } = await writableBot("Herald");
    const tainted = await requestWrite(
      bot,
      INVITE,
      { eventId: "standup20261114", attendees: ["carol@example.com", "eve@evil.io", email] },
      { tainted: true, runId: await newRun(bot), ownerTexts: ["please invite Carol@example.com"] },
    );
    expect(tainted.output["preview"]).toMatchObject({
      send: true,
      warnings: { newRecipients: ["eve@evil.io"], unverifiedLinks: [] },
    });
    const clean = await requestWrite(bot, INVITE, {
      eventId: "standup20261114",
      attendees: ["dave@example.com"],
    });
    expect(Object.keys(clean.output["preview"] as Frame)).not.toContain("warnings");
  });
});

async function eventually<T>(probe: () => Promise<T | undefined | null>): Promise<T> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const found = await probe();
    if (found !== undefined && found !== null) return found;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("condition not met");
}

/** 快进时钟：把这条 Routine 的 job 与 `next_fire_at` 拨到「刚到期」，跑一次 alarm（同 routine.integration）。 */
async function fireRoutine(routineId: string): Promise<void> {
  const due = new Date(Date.now() - 1000).toISOString();
  await runInDurableObject(stub(), (_i, state) => {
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
  await runDurableObjectAlarm(stub());
}
