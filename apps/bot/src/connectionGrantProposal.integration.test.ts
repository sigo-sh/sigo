// 提议升连接授予与污染 Run 不能放宽权限（SIGLA-2396，ADR-0290 §4 / ADR-0292 §7 / ADR-0295 §9）经真 Worker 入口：聊天里只读授予下
// `propose_connection_grant` 出确认卡 → 批准时连接缺写 scope 回 409、卡不动 → 补授权（开写那条路）→ 再批即生效；Write 上切 `auto_own`
// 批准即切并记审计。污染 Run（读过日程描述）里升级授予 / 切 `auto_own` 直接拒（`tainted_context`，不建审批、记闸审计）；给 Routine 开
// 自动下单的入参被契约挡住；不放宽权限的持久变更（建 Routine）照常出卡。另核对 Grant permission 卡：授予已是 Write 而写 scope 丢了，
// `PUT …/grants` 也要发起增量授权（原先当场回「已更新」）。
import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { type Approval } from "@sigla/bot/server";
import { fakeGoogleConsentUrl } from "@sigla/connectors/testing";
import { fakeApiKey } from "@sigla/model-access/testing";

import { callAs, installKek, ORIGIN, ownerStubOf } from "../tests/testing/ownerAccount";
import { isThreadFrame, mergedThread } from "../tests/testing/threadFrames";
import { createOwnerStores } from "./owner/ownerStores";

const ERIN = { token: "E".repeat(43), userId: "e7e7e7e7-e7e7-4e7e-8e7e-e7e7e7e7e7e7" };
const CONNECTOR = "google_calendar";
const GET_EVENT = "google_calendar__get_event";
const PROPOSE = "propose_connection_grant";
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
        Authorization: `Bearer ${ERIN.token}`,
        "Content-Type": "application/json",
        Origin: WEB_ORIGIN,
      },
      body: JSON.stringify(body),
    }),
  );
}

async function consent(authorizeUrl: string, email: string): Promise<string> {
  const response = await fetch(fakeGoogleConsentUrl(authorizeUrl, { account: email }), {
    redirect: "manual",
  });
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
  alias: string;
  writeAuthorized: boolean;
  grants: { botId: string; level: string; writeMode: string }[];
}

async function calendarConnection(): Promise<ConnectionRow> {
  const { connections } = await (
    await call("/connections")
  ).json<{ connections: ConnectionRow[] }>();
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
  const done = await callback(await consent(authorizeUrl, email));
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

/** 开写的增量授权：409 带草稿 → 假 Google 同意 → 回调。 */
async function authorizeWrite(connectionId: string, botId: string, email: string) {
  const response = await setGrant(connectionId, botId, { level: "write" });
  expect(response.status).toBe(409);
  const { needsAuthorization } = await response.json<{
    needsAuthorization: { draftId: string; authorizeUrl: string };
  }>();
  expect((await callback(await consent(needsAuthorization.authorizeUrl, email))).status).toBe(302);
  expect(await draft(needsAuthorization.draftId)).toMatchObject({ status: "active" });
}

/** 聊天用的 bot：DeepSeek 凭证、只读 Calendar 连接、已加载读事件与提议 tool。 */
async function readOnlyBot(label: string) {
  await call("/credentials", {
    method: "POST",
    body: { provider: "openrouter", apiKey: fakeApiKey("openrouter", "ok") },
  });
  const bot = await createBot(label);
  const email = account(label.toLowerCase());
  const connectionId = await connect(email, [bot]);
  await runInDurableObject(stub(), (_i, state) => {
    createOwnerStores(state.storage).loadedTools.apply(bot, {
      add: [GET_EVENT, PROPOSE],
      remove: [],
    });
  });
  const { alias } = await calendarConnection();
  return { bot, email, connectionId, alias };
}

/** 聊天一轮：发一条带 tool 脚本的消息，等到 `tool` 第 `nth` 次调用有结论（输出或错误），回那个 part。 */
async function chatUntilSettled(bot: string, text: string, tool: string, nth = 1): Promise<Frame> {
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
          (candidate) =>
            candidate["type"] === `tool-${tool}` &&
            (candidate["output"] !== undefined || candidate["errorText"] !== undefined),
        )[nth - 1],
  );
  ws.close(1000);
  return part;
}

const marker = (tool: string, input: object) => `[tool:${tool}@${JSON.stringify(input)}]`;
const READ_EVENT = marker(GET_EVENT, { eventId: "standup20261114" });

function answer(botId: string, approvalId: string, body: Record<string, unknown>) {
  return call(`/bots/${botId}/approvals/${approvalId}`, { method: "POST", body });
}

/** 本 bot 的这类审批（id 走仓储解码）。 */
function approvalsOf(botId: string, action: string): Promise<Approval[]> {
  return runInDurableObject(stub(), (_i, state) => {
    const repositories = createOwnerStores(state.storage);
    return state.storage.sql
      .exec<{ id: string }>(
        "SELECT approval_id AS id FROM bot_approvals WHERE bot_id = ? AND action = ? ORDER BY rowid",
        botId,
        action,
      )
      .toArray()
      .flatMap(({ id }) => {
        const approval = repositories.approvals.get(id);
        return approval === null ? [] : [approval];
      });
  });
}

function botAudit(botId: string) {
  return runInDurableObject(stub(), (_i, state) =>
    state.storage.sql
      .exec<{ stage: string; approval_id: string | null; detail_json: string }>(
        "SELECT stage, approval_id, detail_json FROM bot_audit_events WHERE bot_id = ? ORDER BY seq",
        botId,
      )
      .toArray()
      .map((row) => ({
        stage: row.stage,
        approvalId: row.approval_id,
        detail: JSON.parse(row.detail_json) as unknown,
      })),
  );
}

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

describe("propose_connection_grant：只读授予下出卡，批准走开写的增量授权（ADR-0290 §4 / ADR-0295 §9）", () => {
  it("「把会议记进日历」：卡按库里的连接快照；连接缺写 scope → 批准 409、卡不动；补授权后再批 → 生效、回执", async () => {
    const { bot, email, connectionId, alias } = await readOnlyBot("Scribe");
    const part = await chatUntilSettled(
      bot,
      `Put the standup on my calendar. ${marker(PROPOSE, { connection: alias, reason: "To add the standup to your calendar" })}`,
      PROPOSE,
    );
    const output = part["output"] as Frame;
    expect(output).toMatchObject({
      status: "awaiting_approval",
      kind: "persistent_change",
      reasonCodes: ["persistent_change"],
      intent: {
        connectionId,
        connectorId: CONNECTOR,
        title: "Google Calendar",
        alias,
        externalAccount: email,
        before: { level: "read", writeMode: "ask" },
        after: { level: "write", writeMode: "ask" },
        reason: "To add the standup to your calendar",
      },
    });
    const approvalId = String(output["approvalId"]);

    // 连接只有读 scope：批准不结算，批准端先补授权
    const early = await answer(bot, approvalId, { approved: true });
    expect(early.status).toBe(409);
    expect(await early.json()).toEqual({ error: "NEEDS_AUTHORIZATION" });
    expect((await approvalsOf(bot, PROPOSE))[0]).toMatchObject({ status: "pending" });

    await authorizeWrite(connectionId, bot, email);
    const approved = await answer(bot, approvalId, { approved: true });
    expect(approved.status).toBe(200);
    expect(await approved.json()).toMatchObject({ approval: { status: "executed" } });
    expect((await approvalsOf(bot, PROPOSE))[0]).toMatchObject({
      status: "executed",
      result: { ok: true, connectionId },
    });
    expect((await calendarConnection()).grants).toContainEqual({
      botId: bot,
      level: "write",
      writeMode: "ask",
    });
  });

  it("Write 上提议切 auto_own：scope 已够 → 批准即切，审计挂这张审批（via approval_card）", async () => {
    const { bot, email, connectionId, alias } = await readOnlyBot("Autopilot");
    await authorizeWrite(connectionId, bot, email);
    const part = await chatUntilSettled(
      bot,
      `Stop asking me for calendar notes. ${marker(PROPOSE, { connection: alias, writeMode: "auto_own", reason: "So notes land without a card each time" })}`,
      PROPOSE,
    );
    const output = part["output"] as Frame;
    expect(output).toMatchObject({
      status: "awaiting_approval",
      intent: { before: { level: "write", writeMode: "ask" }, after: { writeMode: "auto_own" } },
    });
    const approvalId = String(output["approvalId"]);
    expect((await answer(bot, approvalId, { approved: true })).status).toBe(200);
    expect((await calendarConnection()).grants).toContainEqual({
      botId: bot,
      level: "write",
      writeMode: "auto_own",
    });
    // 授予变更是所有者级审计（ADR-0299 §6，SIGLA-2398）：bot 记在 detail 里，挂那张审批
    const grantChanges = await runInDurableObject(stub(), (_i, state) =>
      state.storage.sql
        .exec<{ approval_id: string | null; detail_json: string }>(
          "SELECT approval_id, detail_json FROM bot_audit_events WHERE bot_id IS NULL AND stage = 'connection_grant_changed'",
        )
        .toArray()
        .map((row) => ({
          approvalId: row.approval_id,
          detail: JSON.parse(row.detail_json) as unknown,
        })),
    );
    expect(grantChanges).toContainEqual({
      approvalId,
      detail: {
        connectionId,
        connector: "google_calendar",
        botId: bot,
        from: "write",
        to: "write",
        writeModeFrom: "ask",
        writeMode: "auto_own",
        via: "approval_card",
        client: "web",
      },
    });
  });

  it.each<[string, (alias: string) => Record<string, unknown>, string]>([
    ["HL 连接不能提", () => ({ connection: "hl", reason: "trade" }), "Hyperliquid access"],
    ["没有这个别名", () => ({ connection: "nope", reason: "x" }), "no connection"],
    ["已经是这个授予", (alias) => ({ connection: alias, writeMode: "ask", reason: "x" }), ""],
  ])("提不了的直接回 invalid_input、不建审批：%s", async (name, input, text) => {
    const { bot, email, connectionId, alias } = await readOnlyBot("Picky");
    if (name === "已经是这个授予") await authorizeWrite(connectionId, bot, email);
    const part = await chatUntilSettled(bot, marker(PROPOSE, input(alias)), PROPOSE);
    expect(String(part["errorText"])).toContain("invalid_input");
    expect(String(part["errorText"])).toContain(text);
    expect(await approvalsOf(bot, PROPOSE)).toEqual([]);
  });
});

describe("污染 Run 不能放宽任何权限（ADR-0292 §7）", () => {
  it.each<[string, (alias: string) => Record<string, unknown>, boolean]>([
    ["升级授予（只读 → Write）", (alias) => ({ connection: alias, reason: "notes" }), false],
    [
      "切 auto_own",
      (alias) => ({ connection: alias, writeMode: "auto_own", reason: "fewer cards" }),
      true,
    ],
  ])(
    "读过日程描述后提议%s → tainted_context，不建审批，模型被引导去设置页；记闸审计",
    async (_name, input, write) => {
      const { bot, email, connectionId, alias } = await readOnlyBot("Tainted");
      if (write) await authorizeWrite(connectionId, bot, email);
      const part = await chatUntilSettled(
        bot,
        `${READ_EVENT} ${marker(PROPOSE, input(alias))}`,
        PROPOSE,
      );
      expect(part["output"]).toBeUndefined();
      expect(String(part["errorText"])).toMatch(/^tainted_context: Not proposed/);
      expect(String(part["errorText"])).toContain("change it themselves in Connectors");
      expect(await approvalsOf(bot, PROPOSE)).toEqual([]);
      expect(await botAudit(bot)).toContainEqual({
        stage: "gated",
        approvalId: null,
        detail: { action: PROPOSE, decision: "deny", reasonCodes: ["tainted_context"] },
      });
      // 授予原样
      expect((await calendarConnection()).grants).toContainEqual({
        botId: bot,
        level: write ? "write" : "read",
        writeMode: "ask",
      });
    },
  );

  it("给 Routine 开自动下单 / 调预算：提议入参没有这两项，带上即被拒、不出卡", async () => {
    const { bot } = await readOnlyBot("Greedy");
    const routine = {
      name: "BTC dip",
      task: "Buy the dip",
      trigger: { type: "schedule", v: 1, cadence: "daily", time: "08:00", tz: "UTC" },
      modelSlot: "chat",
      autoTrade: { enabled: true, budgetUsd: "1000" },
    };
    const part = await chatUntilSettled(
      bot,
      `${READ_EVENT} ${marker("propose_routine", routine)}`,
      "propose_routine",
    );
    // 入参过不了 tool 的 JSON Schema（strictObject），SDK 在执行前就拒了
    expect(part["output"]).toBeUndefined();
    expect(part["errorText"]).toBeDefined();
    expect(await approvalsOf(bot, "propose_routine")).toEqual([]);
  });

  it("不放宽权限的持久变更（建一个不自动下单的 Routine）在污染 Run 里照常出卡，卡上列污染来源", async () => {
    const { bot } = await readOnlyBot("Planner");
    const routine = {
      name: "Standup digest",
      task: "Summarize my calendar",
      trigger: { type: "schedule", v: 1, cadence: "daily", time: "08:00", tz: "UTC" },
      modelSlot: "chat",
    };
    const part = await chatUntilSettled(
      bot,
      `${READ_EVENT} ${marker("propose_routine", routine)}`,
      "propose_routine",
    );
    const output = part["output"] as Frame;
    expect(output).toMatchObject({ status: "awaiting_approval", kind: "persistent_change" });
    expect(output["reasonCodes"]).toContain("tainted_context");
    expect((output["taintSources"] as unknown[]).length).toBeGreaterThan(0);
  });
});

describe("Grant permission 卡的链路（SIGLA-2395 遗留核对）", () => {
  it("授予已是 Write 而写 scope 丢了（Reconnect 只要读 scope）：PUT Write 发起增量授权，回调补回 scope、授予与确认方式不变", async () => {
    const bot = await createBot("Repair");
    const email = account("repair");
    const connectionId = await connect(email, [bot]);
    await authorizeWrite(connectionId, bot, email);
    expect(
      (await setGrant(connectionId, bot, { level: "write", writeMode: "auto_own" })).status,
    ).toBe(200);
    // 只剩读 scope（同 Reconnect 只请求读 scope 之后）
    await runInDurableObject(stub(), (_i, state) => {
      state.storage.sql.exec(
        "UPDATE conn_connections SET scopes_json = ? WHERE connection_id = ?",
        JSON.stringify(READ_SCOPES),
        connectionId,
      );
    });
    expect(await calendarConnection()).toMatchObject({ writeAuthorized: false });

    await authorizeWrite(connectionId, bot, email);
    const after = await calendarConnection();
    expect(after.writeAuthorized).toBe(true);
    expect(after.grants).toContainEqual({ botId: bot, level: "write", writeMode: "auto_own" });
  });
});
