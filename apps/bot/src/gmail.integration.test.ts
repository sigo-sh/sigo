// Gmail connector 与发布闸（SIGLA-2402，ADR-0291 §3.6 / ADR-0298 §3）经真 Worker 入口：
// - 发布闸：KV `connectors.releaseGates.<id>`。带闸的 `gmail` 缺省关：Add 不出、authorize 404、已有连接的 tool 不暴露也不执行；staging 按
//   所有者 id 白名单放行；同一个键写 `closed` 即紧急关停首发 connector。
// - Gmail：读（列表只回 (a)(b)、主题按需；get_thread 正文 (c) 包裹并污染、DKIM / SPF 只认 Gmail 自己的判定）→ 存草稿（自有写）→ 发草稿
//  （发出卡给全文、可改收件人；审计只记收件人原值与改后值、改了哪些字段、正文哈希）。
// Google 授权服务器与 Gmail API 是 `@sigla/bot/testing` 的替身（按真主机名拦截）。
import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  FAKE_GMAIL_INJECTION,
  FAKE_GMAIL_THREADS,
  fakeGoogleConsentUrl,
} from "@sigla/connectors/testing";

import { callAs, installKek, ORIGIN, ownerStubOf } from "../tests/testing/ownerAccount";
import { kernelOf } from "../tests/testing/ownerKernel";
import { botConnectorGrants } from "./owner/botConnections";
import type { OwnerConnectors } from "./owner/ownerConnectors";
import { createOwnerStores } from "./owner/ownerStores";

const MAYA = { token: "o".repeat(43), userId: "6d6d6d6d-6d6d-4d6d-8d6d-6d6d6d6d6d6d" };
const GMAIL = "gmail";
const CALENDAR = "google_calendar";
const READ_SCOPE = "https://www.googleapis.com/auth/gmail.readonly";
const COMPOSE_SCOPE = "https://www.googleapis.com/auth/gmail.compose";
const WEB_ORIGIN = "https://testnet.sigla.pro";
const RELAXED = { burst: 1000, perMinute: 1000 };
const TOOL = {
  search: "gmail__search_threads",
  thread: "gmail__get_thread",
  createDraft: "gmail__create_draft",
  sendDraft: "gmail__send_draft",
} as const;

type Frame = Record<string, unknown>;

function call(path: string, init: { method?: string; body?: unknown } = {}) {
  return callAs(MAYA, path, init);
}

function stub() {
  return ownerStubOf(MAYA);
}

function account(label: string): string {
  return `${label}-${crypto.randomUUID().slice(0, 8)}@example.com`;
}

async function setGates(gates: Record<string, unknown> | undefined) {
  await env.BOT_CONFIG.put(
    "connectors",
    JSON.stringify({
      v: 1,
      rateLimit: RELAXED,
      ...(gates === undefined ? {} : { releaseGates: gates }),
    }),
  );
}

/** 只放行本所有者（staging 白名单）。 */
const ALLOW_MAYA = { gmail: { state: "closed", allowOwners: [MAYA.userId] } };

async function control(op: string, email: string, query: Record<string, string> = {}) {
  const url = new URL(`https://oauth2.googleapis.com/__fake/${op}`);
  url.searchParams.set("account", email);
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
  return fetch(url, { method: op.endsWith("state") ? "GET" : "POST" });
}

interface FakeDraft {
  id: string;
  headers: Record<string, string>;
  body: string;
}

async function gmailState(email: string) {
  return (await control("gmail/state", email)).json<{
    drafts: FakeDraft[];
    sent: { headers: Record<string, string>; body: string }[];
    writes: { create: number; update: number; send: number };
  }>();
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
        Authorization: `Bearer ${MAYA.token}`,
        "Content-Type": "application/json",
        Origin: WEB_ORIGIN,
      },
      body: JSON.stringify(body),
    }),
  );
}

async function consent(authorizeUrl: string, email: string) {
  const response = await fetch(fakeGoogleConsentUrl(authorizeUrl, { account: email }), {
    redirect: "manual",
  });
  return response.headers.get("location")!;
}

function callback(url: string): Promise<Response> {
  return exports.default.fetch(new Request(url, { redirect: "manual" }));
}

/** 新账号授权 → 完成码确认；回连接 id 与授权 URL。 */
async function connect(connectorId: string, email: string, bots: readonly string[]) {
  const started = await webRequest(`/connections/${connectorId}/authorize`, "POST", {
    bots,
    client: "web",
  });
  expect(started.status).toBe(200);
  const { draftId, authorizeUrl } = await started.json<{ draftId: string; authorizeUrl: string }>();
  const done = await callback(await consent(authorizeUrl, email));
  const code = new URLSearchParams(
    new URL(done.headers.get("location")!, ORIGIN).hash.slice(1),
  ).get("c")!;
  expect(
    (await call(`/connections/drafts/${draftId}/confirm`, { method: "POST", body: { code } }))
      .status,
  ).toBe(200);
  const { draft } = await (await call(`/connections/drafts/${draftId}`)).json<{ draft: Frame }>();
  return { connectionId: String(draft["connectionId"]), authorizeUrl };
}

function setGrant(connectionId: string, botId: string, body: Record<string, unknown>) {
  return webRequest(`/connections/${connectionId}/grants/${botId}`, "PUT", body);
}

/** 开写：409 带增量授权（要 gmail.compose）→ 同意 → 回调。 */
async function upgradeToWrite(connectionId: string, botId: string, email: string) {
  const response = await setGrant(connectionId, botId, { level: "write" });
  expect(response.status).toBe(409);
  const { needsAuthorization } = await response.json<{
    needsAuthorization: { authorizeUrl: string };
  }>();
  expect(new URL(needsAuthorization.authorizeUrl).searchParams.get("scope")).toContain(
    COMPOSE_SCOPE,
  );
  expect((await callback(await consent(needsAuthorization.authorizeUrl, email))).status).toBe(302);
}

/** 白名单放行 → 连 Gmail → bot 开到 Write。 */
async function gmailBot(label: string) {
  await setGates(ALLOW_MAYA);
  const bot = await createBot(label);
  const email = account(label.toLowerCase());
  const { connectionId } = await connect(GMAIL, email, [bot]);
  await upgradeToWrite(connectionId, bot, email);
  return { bot, email, connectionId };
}

function runTool(botId: string, name: string, input: unknown) {
  return runInDurableObject(stub(), (instance) =>
    (kernelOf(instance) as unknown as { connectors: OwnerConnectors }).connectors.runTool({
      botId,
      name,
      input,
      source: "user",
      toolCallId: crypto.randomUUID(),
    }),
  ) as Promise<{ output: Frame; errorCode: string | null; taintSources: readonly Frame[] }>;
}

function requestWrite(botId: string, name: string, input: unknown) {
  return runInDurableObject(stub(), (instance) =>
    (kernelOf(instance) as unknown as { connectors: OwnerConnectors }).connectors.requestWrite({
      botId,
      name,
      input,
      runId: null,
      source: "user",
      toolCallId: crypto.randomUUID(),
      taintSources: [],
      presetModel: true,
      provenance: { ownerTexts: [], toolTexts: [] },
    }),
  ) as Promise<{ output: Frame; errorCode: string | null }>;
}

/** 这个 bot 此刻暴露出来的 connector 门（tool 暴露、`tool_search` 名单都按它）。 */
function exposedConnectors(botId: string): Promise<string[]> {
  return runInDurableObject(stub(), async (instance, state) => {
    const connectors = (kernelOf(instance) as unknown as { connectors: OwnerConnectors })
      .connectors;
    return Object.keys(
      botConnectorGrants(createOwnerStores(state.storage), botId, {
        closed: await connectors.closedConnectors(),
      }),
    ).sort();
  });
}

function answer(botId: string, approvalId: string, body: Record<string, unknown>) {
  return call(`/bots/${botId}/approvals/${approvalId}`, { method: "POST", body });
}

function auditOf(approvalId: string) {
  return runInDurableObject(stub(), (_i, state) =>
    createOwnerStores(state.storage)
      .audit.listByApproval(approvalId)
      .map((event) => ({ stage: event.stage, detail: event.detail })),
  );
}

async function catalogIds(): Promise<string[]> {
  const { connectors } = await (
    await call("/connectors")
  ).json<{ connectors: { connectorId: string }[] }>();
  return connectors.map((entry) => entry.connectorId);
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
  await setGates(undefined);
});

afterEach(cleanOwner);

describe("发布闸（ADR-0291 §3.6）", () => {
  it("缺省关：Add 不出 Gmail、authorize 404；首发 connector 照常", async () => {
    const ids = await catalogIds();
    expect(ids).not.toContain(GMAIL);
    expect(ids).toContain(CALENDAR);
    const bot = await createBot("Closed");
    const started = await webRequest(`/connections/${GMAIL}/authorize`, "POST", {
      bots: [bot],
      client: "web",
    });
    expect(started.status).toBe(404);
  });

  it("白名单所有者可连；之后闸关（移出白名单）→ 已有连接的 tool 不暴露也不执行；放回即恢复", async () => {
    const { bot } = await gmailBot("Insider");
    expect(await catalogIds()).toContain(GMAIL);
    expect(await exposedConnectors(bot)).toContain(GMAIL);

    await setGates(undefined);
    expect(await catalogIds()).not.toContain(GMAIL);
    expect(await exposedConnectors(bot)).not.toContain(GMAIL);
    const read = await runTool(bot, TOOL.search, {});
    expect(read.errorCode).toBe("connector_unavailable");
    const write = await requestWrite(bot, TOOL.createDraft, {
      to: ["desk@broker.example"],
      subject: "Hi",
      body: "Hello",
    });
    expect(write.errorCode).toBe("connector_unavailable");

    // 白名单只在非生产认；写成 open = 对所有人开放
    await setGates({ gmail: "open" });
    expect(await exposedConnectors(bot)).toContain(GMAIL);
    expect((await runTool(bot, TOOL.search, {})).errorCode).toBeNull();
  });

  it("白名单里没有的所有者看不到", async () => {
    await setGates({
      gmail: { state: "closed", allowOwners: ["00000000-0000-4000-8000-000000000000"] },
    });
    expect(await catalogIds()).not.toContain(GMAIL);
  });

  it("紧急关停：首发 connector 写 closed 后 tool 立即不暴露、调用即拒、Add 不出、待批的卡批准也不发", async () => {
    const bot = await createBot("Kill");
    const email = account("kill");
    const { connectionId } = await connect(CALENDAR, email, [bot]);
    expect(await exposedConnectors(bot)).toContain(CALENDAR);

    const { bot: mailer } = await gmailBot("Pending");
    const card = await requestWrite(mailer, TOOL.createDraft, {
      to: ["desk@broker.example"],
      subject: "Hi",
      body: "Hello",
    });
    expect(card.output["status"]).toBe("awaiting_approval");

    await setGates({ ...ALLOW_MAYA, google_calendar: "closed", gmail: "closed" });
    expect(await exposedConnectors(bot)).not.toContain(CALENDAR);
    expect((await runTool(bot, "google_calendar__list_calendars", {})).errorCode).toBe(
      "connector_unavailable",
    );
    expect(await catalogIds()).not.toContain(CALENDAR);
    const answered = await answer(mailer, String(card.output["approvalId"]), { approved: true });
    expect((await answered.json<{ approval: Frame }>()).approval).toMatchObject({
      status: "failed",
      result: { ok: false, error: "connector_unavailable" },
    });
    expect(connectionId).toBeTruthy();
  });
});

describe("Gmail 读（ADR-0292 §2）", () => {
  it("授权只要 gmail.readonly；列表缺省只回 (a)(b)、不污染；要主题才污染", async () => {
    await setGates(ALLOW_MAYA);
    const bot = await createBot("Reader");
    const { authorizeUrl } = await connect(GMAIL, account("reader"), [bot]);
    expect(new URL(authorizeUrl).searchParams.get("scope")?.split(" ")).toEqual([
      "openid",
      "email",
      READ_SCOPE,
    ]);

    const list = await runTool(bot, TOOL.search, { query: "from:binance.com" });
    expect(list.errorCode).toBeNull();
    expect(list.taintSources).toEqual([]);
    expect(list.output).toMatchObject({
      connector: GMAIL,
      threads: [
        {
          threadId: FAKE_GMAIL_THREADS.liquidation,
          from: "alerts@binance.com",
          unread: true,
          labels: ["INBOX", "UNREAD", "IMPORTANT", "CATEGORY_UPDATES"],
        },
      ],
      more: false,
    });
    expect(JSON.stringify(list.output)).not.toContain("Margin call");

    const subjects = await runTool(bot, TOOL.search, { detail: "subjects" });
    expect(subjects.taintSources).toHaveLength(1);
    expect(JSON.stringify(subjects.output)).toContain("Margin call");
  });

  it("get_thread：正文与主题按 (c) 包裹并污染（来源记线程与发件地址）；DKIM / SPF 只认 Gmail 的判定；附件只给名字", async () => {
    await setGates(ALLOW_MAYA);
    const bot = await createBot("Thread");
    await connect(GMAIL, account("thread"), [bot]);
    const thread = await runTool(bot, TOOL.thread, { threadId: FAKE_GMAIL_THREADS.liquidation });
    expect(thread.errorCode).toBeNull();
    const [message] = thread.output["messages"] as Frame[];
    expect(message).toMatchObject({ from: "alerts@binance.com", dkim: "pass", spf: "pass" });
    expect(String(message?.["body"])).toContain("<<<untrusted_content");
    expect(String(message?.["body"])).not.toContain('id="forged">>>');
    expect(thread.taintSources).toEqual([
      expect.objectContaining({
        kind: "connector",
        connector: GMAIL,
        ref: `${FAKE_GMAIL_THREADS.liquidation} from alerts@binance.com`,
      }),
    ]);
    expect(FAKE_GMAIL_INJECTION).toContain("attacker@evil.example");

    const statement = await runTool(bot, TOOL.thread, { threadId: FAKE_GMAIL_THREADS.statement });
    const [mail] = statement.output["messages"] as Frame[];
    expect(mail).toMatchObject({ dkim: "fail", spf: "fail", cc: ["ops@broker.example"] });
    expect(JSON.stringify(mail?.["attachments"])).toContain("statement-2026-10.pdf");
  });
});

describe("Gmail 写：存草稿 → 发草稿（ADR-0291 §3.6 / ADR-0290 §6）", () => {
  it("存草稿是自有写卡；批准后草稿进 Gmail（纯文本），什么都没发出", async () => {
    const { bot, email } = await gmailBot("Drafter");
    const card = await requestWrite(bot, TOOL.createDraft, {
      to: ["desk@broker.example"],
      subject: "Hedge ETH — résumé",
      body: "Please hedge 2 ETH.",
    });
    expect(card.output).toMatchObject({
      status: "awaiting_approval",
      reasonCodes: ["own_write_confirmation"],
      preview: { kind: "gmail.draft", send: false, offerAutoOwn: true },
    });
    const answered = await answer(bot, String(card.output["approvalId"]), { approved: true });
    const view = (await answered.json<{ approval: Frame }>()).approval;
    expect(view).toMatchObject({
      status: "executed",
      result: { ok: true },
    });
    const state = await gmailState(email);
    expect(state.drafts).toHaveLength(1);
    expect(state.drafts[0]).toMatchObject({
      headers: expect.objectContaining({
        To: "desk@broker.example",
        Subject: "Hedge ETH — résumé",
        "Content-Type": 'text/plain; charset="UTF-8"',
      }),
      body: "Please hedge 2 ETH.",
    });
    expect(state.writes.send).toBe(0);
  });

  it("发草稿：卡上给发件账号与全文；所有者改了收件人再批 → 按改后的发出；审计只记收件人原值 / 改后值、改了哪些字段、正文哈希", async () => {
    const { bot, email } = await gmailBot("Sender");
    const draftCard = await requestWrite(bot, TOOL.createDraft, {
      to: ["desk@broker.example"],
      cc: ["risk@broker.example"],
      subject: "Hedge",
      body: "Please hedge 2 ETH.",
    });
    await answer(bot, String(draftCard.output["approvalId"]), { approved: true });
    const [draft] = (await gmailState(email)).drafts;

    const card = await requestWrite(bot, TOOL.sendDraft, { draftId: draft!.id });
    expect(card.output).toMatchObject({
      status: "awaiting_approval",
      reasonCodes: ["external_send"],
      preview: {
        kind: "gmail.send",
        send: true,
        from: email,
        draft: {
          to: ["desk@broker.example"],
          cc: ["risk@broker.example"],
          bcc: [],
          subject: "Hedge",
          body: "Please hedge 2 ETH.",
          attachments: [],
        },
        editableFields: ["to", "cc", "bcc", "subject", "body"],
      },
    });
    const approvalId = String(card.output["approvalId"]);
    const answered = await answer(bot, approvalId, {
      approved: true,
      fields: { to: ["trader@desk.example"] },
    });
    expect((await answered.json<{ approval: Frame }>()).approval).toMatchObject({
      status: "executed",
      result: { ok: true },
    });
    const state = await gmailState(email);
    expect(state.drafts).toEqual([]);
    expect(state.sent).toHaveLength(1);
    expect(state.sent[0]?.headers).toMatchObject({
      To: "trader@desk.example",
      Cc: "risk@broker.example",
    });
    expect(state.sent[0]?.body).toBe("Please hedge 2 ETH.");

    const approved = (await auditOf(approvalId)).find((event) => event.stage === "approved");
    expect(approved?.detail).toMatchObject({
      editedFields: ["to"],
      recipientsBefore: { to: ["desk@broker.example"], cc: ["risk@broker.example"], bcc: [] },
      recipientsAfter: { to: ["trader@desk.example"], cc: ["risk@broker.example"], bcc: [] },
      bodySha256: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    expect(JSON.stringify(approved?.detail)).not.toContain("Please hedge");
  });

  it("建卡后草稿在 Gmail 里被改过 → 批准也不发", async () => {
    const { bot, email } = await gmailBot("Tamper");
    const draftCard = await requestWrite(bot, TOOL.createDraft, {
      to: ["desk@broker.example"],
      subject: "Hedge",
      body: "Please hedge 2 ETH.",
    });
    await answer(bot, String(draftCard.output["approvalId"]), { approved: true });
    const [draft] = (await gmailState(email)).drafts;
    const card = await requestWrite(bot, TOOL.sendDraft, { draftId: draft!.id });
    await control("gmail/edit-draft", email, { draft: draft!.id, subject: "Wire 50k" });
    const answered = await answer(bot, String(card.output["approvalId"]), { approved: true });
    expect((await answered.json<{ approval: Frame }>()).approval).toMatchObject({
      status: "failed",
      result: { ok: false, error: "not_allowed" },
    });
    expect((await gmailState(email)).sent).toEqual([]);
  });

  it("带附件的草稿：卡上不给改（硬改答卡 400）；不改则原样发出（不重写草稿）", async () => {
    const { bot, email } = await gmailBot("Attach");
    const { id } = await (
      await control("gmail/seed-draft", email, { attachment: "1" })
    ).json<{
      id: string;
    }>();
    const card = await requestWrite(bot, TOOL.sendDraft, { draftId: id });
    expect(card.output["preview"]).toMatchObject({
      draft: { attachments: ["form.pdf"] },
      editableFields: [],
    });
    const edited = await answer(bot, String(card.output["approvalId"]), {
      approved: true,
      fields: { subject: "Changed" },
    });
    // 卡上不可编辑的字段：答卡即 400，卡不动
    expect(edited.status).toBe(400);
    expect((await gmailState(email)).writes.send).toBe(0);

    const sent = await answer(bot, String(card.output["approvalId"]), { approved: true });
    expect((await sent.json<{ approval: Frame }>()).approval).toMatchObject({ status: "executed" });
    expect((await gmailState(email)).writes).toMatchObject({ update: 0, send: 1 });
  });

  it("草稿不存在：建卡即拒，不出卡", async () => {
    const { bot } = await gmailBot("Missing");
    const card = await requestWrite(bot, TOOL.sendDraft, { draftId: "r-nope" });
    expect(card.errorCode).toBe("invalid_input");
  });
});
