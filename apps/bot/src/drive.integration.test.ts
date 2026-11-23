// Google Drive connector（SIGLA-2401，ADR-0291 §3.3）经真 Worker 入口：`drive.file` 授权 → Picker 页（一次性票据、领一次 token、交回
// 选择逐个向 Drive 核过）→ 连接的文件清单 → 读（Doc 出 markdown、Sheet 出行，(c) 包裹并污染）/ 「去选文件」卡 → 自有写（建 Doc / 建
// Sheet / 追加行 / 改范围，写入一律 RAW）走对外写管线（确认卡、auto_own、共享文件按共享目标转人审）→ 断开即清文件清单。Google 授权
// 服务器、Drive / Sheets API 与 Picker 脚本是 `@sigla/bot/testing` 的替身（按真主机名拦截）。
import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  FAKE_DRIVE_FILES,
  FAKE_DRIVE_INJECTION,
  fakeGoogleConsentUrl,
} from "@sigla/connectors/testing";

import { callAs, installKek, ORIGIN, ownerStubOf } from "../tests/testing/ownerAccount";
import { kernelOf } from "../tests/testing/ownerKernel";
import type { OwnerConnectors } from "./owner/ownerConnectors";
import { createOwnerStores } from "./owner/ownerStores";
import { DRIVE_PICKER_SCRIPT } from "./routes/uncontracted/drivePicker";

const CAROL = { token: "C".repeat(43), userId: "c4c4c4c4-c4c4-4c4c-8c4c-c4c4c4c4c4c4" };
/** 同一所有者的桌面会话。 */
const CAROL_DESKTOP = { token: "B".repeat(43), userId: CAROL.userId };
const CONNECTOR = "google_drive";
const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
const WEB_ORIGIN = "https://testnet.sigla.pro";
const RELAXED = { burst: 1000, perMinute: 1000 };
const TOOL = {
  list: "google_drive__list_files",
  read: "google_drive__read_file",
  request: "google_drive__request_files",
  createDoc: "google_drive__create_doc",
  createSheet: "google_drive__create_sheet",
  append: "google_drive__append_rows",
  update: "google_drive__update_range",
} as const;

type Frame = Record<string, unknown>;

function call(path: string, init: { method?: string; body?: unknown } = {}) {
  return callAs(CAROL, path, init);
}

function stub() {
  return ownerStubOf(CAROL);
}

function account(label: string): string {
  return `${label}-${crypto.randomUUID().slice(0, 8)}@example.com`;
}

async function control(op: string, email: string, query: Record<string, string> = {}) {
  const url = new URL(`https://oauth2.googleapis.com/__fake/${op}`);
  url.searchParams.set("account", email);
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
  return fetch(url, { method: op.endsWith("state") || op === "stats" ? "GET" : "POST" });
}

async function driveState(email: string) {
  return (await control("drive/state", email)).json<{
    writes: { createDoc: number; createSheet: number; append: number; update: number };
    valueInputOptions: string[];
    files: {
      id: string;
      name: string;
      markdown: string | null;
      sheets: Record<string, unknown[][]> | null;
    }[];
  }>();
}

async function issuedAccess(email: string): Promise<string[]> {
  return (await (await control("stats", email)).json<{ issuedAccess: string[] }>()).issuedAccess;
}

async function createBot(name: string): Promise<string> {
  const response = await call("/bots", { method: "POST", body: { name } });
  expect(response.status).toBe(201);
  return (await response.json<{ bot: { botId: string } }>()).bot.botId;
}

function webRequest(path: string, method: string, body: unknown, as = CAROL): Promise<Response> {
  return exports.default.fetch(
    new Request(`${ORIGIN}/v1${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${as.token}`,
        "Content-Type": "application/json",
        Origin: WEB_ORIGIN,
      },
      body: JSON.stringify(body),
    }),
  );
}

/** Picker 页自己发的请求（同源、不带会话）。 */
function pageRequest(path: string, body: unknown): Promise<Response> {
  return exports.default.fetch(
    new Request(`${ORIGIN}/v1${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ORIGIN },
      body: JSON.stringify(body),
    }),
  );
}

interface ConnectionRow {
  connectionId: string;
  connectorId: string;
  writable: boolean;
  writeAuthorized: boolean;
  files: { fileId: string; name: string; kind: string; source: string; shared: boolean }[] | null;
}

async function driveConnection(): Promise<ConnectionRow | undefined> {
  const { connections } = await (
    await call("/connections")
  ).json<{ connections: ConnectionRow[] }>();
  return connections.find((item) => item.connectorId === CONNECTOR);
}

/** 新账号授权 → 完成码确认，回连接 id 与授权 URL。 */
async function connect(email: string, bots: readonly string[]) {
  const started = await webRequest(`/connections/${CONNECTOR}/authorize`, "POST", {
    bots,
    client: "web",
  });
  expect(started.status).toBe(200);
  const { draftId, authorizeUrl } = await started.json<{ draftId: string; authorizeUrl: string }>();
  const consented = await fetch(fakeGoogleConsentUrl(authorizeUrl, { account: email }), {
    redirect: "manual",
  });
  const done = await exports.default.fetch(
    new Request(consented.headers.get("location")!, { redirect: "manual" }),
  );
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

/** 发起端拿 Picker 地址 → 拆出 fragment 里的票据。 */
async function startPicker(connectionId: string, as = CAROL, client = "web") {
  const response = await webRequest(`/connections/${connectionId}/picker`, "POST", { client }, as);
  expect(response.status).toBe(200);
  const { pickerUrl } = await response.json<{ pickerUrl: string }>();
  const url = new URL(pickerUrl);
  expect(url.origin + url.pathname).toBe(`${ORIGIN}/v1/connect/drive-picker`);
  expect(url.search).toBe("");
  return { pickerUrl, ticket: url.hash.replace(/^#t=/, "") };
}

/** 整条 Picker：领 token → 交回选择。 */
async function pick(connectionId: string, fileIds: readonly string[]) {
  const { ticket } = await startPicker(connectionId);
  expect((await pageRequest("/connect/drive-picker/session", { ticket })).status).toBe(200);
  const done = await pageRequest("/connect/drive-picker/files", { ticket, fileIds });
  expect(done.status).toBe(200);
  return done.json<{ added: number; returnUrl: string | null }>();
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
  ) as Promise<{ output: Frame; errorCode: string | null; taintSources: readonly unknown[] }>;
}

function requestWrite(
  botId: string,
  name: string,
  input: unknown,
  options: { readonly tainted?: boolean } = {},
) {
  return runInDurableObject(stub(), (instance) =>
    (kernelOf(instance) as unknown as { connectors: OwnerConnectors }).connectors.requestWrite({
      botId,
      name,
      input,
      runId: null,
      source: "user",
      toolCallId: crypto.randomUUID(),
      taintSources:
        options.tainted === true
          ? [{ kind: "connector", connector: CONNECTOR, ref: "thesis" }]
          : [],
      presetModel: true,
      provenance: { ownerTexts: [], toolTexts: [] },
    }),
  ) as Promise<{ output: Frame; errorCode: string | null }>;
}

function answer(botId: string, approvalId: string, body: Record<string, unknown>) {
  return call(`/bots/${botId}/approvals/${approvalId}`, { method: "POST", body });
}

function setGrant(connectionId: string, botId: string, body: Record<string, unknown>) {
  return webRequest(`/connections/${connectionId}/grants/${botId}`, "PUT", body);
}

/** 连好 Drive、选好交易日志与研究文档、bot 开到 Write。 */
async function driveBot(
  label: string,
  files: readonly string[] = [FAKE_DRIVE_FILES.tradeLog, FAKE_DRIVE_FILES.research],
) {
  const bot = await createBot(label);
  const email = account(label.toLowerCase());
  const { connectionId } = await connect(email, [bot]);
  if (files.length > 0) await pick(connectionId, files);
  expect((await setGrant(connectionId, bot, { level: "write" })).status).toBe(200);
  return { bot, email, connectionId };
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
  await env.BOT_CONFIG.put("connectors", JSON.stringify({ v: 1, rateLimit: RELAXED }));
});

afterEach(cleanOwner);

describe("连接与 Picker（ADR-0291 §3.3）", () => {
  it("Add 段有 Drive；授权只要 drive.file；连上即可开写（同一个 scope），文件清单从空开始", async () => {
    const { connectors } = await (
      await call("/connectors")
    ).json<{
      connectors: { connectorId: string; title: string }[];
    }>();
    expect(connectors).toContainEqual(
      expect.objectContaining({ connectorId: CONNECTOR, title: "Google Drive" }),
    );
    const bot = await createBot("Scribe");
    const { authorizeUrl } = await connect(account("scope"), [bot]);
    expect(new URL(authorizeUrl).searchParams.get("scope")?.split(" ")).toEqual([
      "openid",
      "email",
      DRIVE_SCOPE,
    ]);
    // 不带增量授权并集：Drive 的 token 要交给 Picker（SIGLA-2380 review 第 6 条）
    expect(new URL(authorizeUrl).searchParams.has("include_granted_scopes")).toBe(false);
    expect(await driveConnection()).toMatchObject({
      writable: true,
      writeAuthorized: true,
      files: [],
    });
  });

  it("Picker 页：票据只在 fragment；领一次 token（就是这个连接的 access token）；交回选择逐个向 Drive 核过、名字与共享状态以 Drive 为准；票据用过即废", async () => {
    const bot = await createBot("Picker");
    const email = account("picker");
    const { connectionId } = await connect(email, [bot]);
    const { ticket } = await startPicker(connectionId);

    const page = await exports.default.fetch(new Request(`${ORIGIN}/v1/connect/drive-picker`));
    expect(page.status).toBe(200);
    const csp = page.headers.get("content-security-policy") ?? "";
    expect(csp).toContain("script-src 'self' https://apis.google.com");
    expect(csp).toContain("connect-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(page.headers.get("referrer-policy")).toBe("strict-origin");
    expect(page.headers.get("cache-control")).toBe("no-store");
    expect(await page.text()).toContain('<script src="/v1/connect/drive-picker.js">');
    const script = await exports.default.fetch(new Request(`${ORIGIN}/v1/connect/drive-picker.js`));
    expect(await script.text()).toBe(DRIVE_PICKER_SCRIPT);

    // 跨站提交即拒（票据才是凭证，这是多一道）
    const crossSite = await exports.default.fetch(
      new Request(`${ORIGIN}/v1/connect/drive-picker/session`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: "https://evil.example" },
        body: JSON.stringify({ ticket }),
      }),
    );
    expect(crossSite.status).toBe(404);

    const session = await pageRequest("/connect/drive-picker/session", { ticket });
    expect(session.status).toBe(200);
    expect(session.headers.get("cache-control")).toBe("no-store");
    const config = await session.json<Frame>();
    expect(config).toMatchObject({
      apiKey: "fake-picker-api-key",
      appId: "123456789012",
      scriptUrl: "https://apis.google.com/js/api.js",
      returnUrl: null,
    });
    expect(await issuedAccess(email)).toContain(config["accessToken"]);
    // 只能领一次
    expect((await pageRequest("/connect/drive-picker/session", { ticket })).status).toBe(404);

    const done = await pageRequest("/connect/drive-picker/files", {
      ticket,
      fileIds: [
        FAKE_DRIVE_FILES.tradeLog,
        FAKE_DRIVE_FILES.shared,
        "1NoSuchFileZZZZZZZZZZZZZZZZZZZ",
      ],
    });
    expect(await done.json()).toEqual({ added: 2, returnUrl: null });
    expect((await driveConnection())?.files).toEqual([
      {
        fileId: FAKE_DRIVE_FILES.tradeLog,
        name: "Trade log",
        kind: "sheet",
        source: "picked",
        shared: false,
      },
      {
        fileId: FAKE_DRIVE_FILES.shared,
        name: "Team desk log",
        kind: "sheet",
        source: "picked",
        shared: true,
      },
    ]);
    // 交回也只能一次
    expect(
      (
        await pageRequest("/connect/drive-picker/files", {
          ticket,
          fileIds: [FAKE_DRIVE_FILES.pdf],
        })
      ).status,
    ).toBe(404);
  });

  it("连接的 scope 带了 drive.file 与身份类以外的（别的 Google connector 并进来的）→ Picker 不发 token（SIGLA-2380 review 第 6 条）", async () => {
    const bot = await createBot("Wide");
    const { connectionId } = await connect(account("wide"), [bot]);
    const { ticket } = await startPicker(connectionId);
    await runInDurableObject(stub(), (_i, state) => {
      state.storage.sql.exec(
        "UPDATE conn_connections SET scopes_json = ? WHERE connection_id = ?",
        JSON.stringify([
          "openid",
          "https://www.googleapis.com/auth/userinfo.email",
          DRIVE_SCOPE,
          "https://www.googleapis.com/auth/gmail.readonly",
        ]),
        connectionId,
      );
    });
    const session = await pageRequest("/connect/drive-picker/session", { ticket });
    expect(session.status).toBe(404);
  });

  it("没在 Picker 里授权给这个 app 的文件（drive.file 下 Drive 回 404）不进清单；坏票据 404", async () => {
    const bot = await createBot("Strict");
    const email = account("strict");
    const { connectionId } = await connect(email, [bot]);
    await control("drive/config", email, { pickRequired: "1" });
    await control("drive/pick", email, { file: FAKE_DRIVE_FILES.research });
    expect(
      await pick(connectionId, [FAKE_DRIVE_FILES.research, FAKE_DRIVE_FILES.tradeLog]),
    ).toEqual({
      added: 1,
      returnUrl: null,
    });
    expect((await driveConnection())?.files?.map((file) => file.fileId)).toEqual([
      FAKE_DRIVE_FILES.research,
    ]);
    expect(
      (
        await pageRequest("/connect/drive-picker/session", {
          ticket: `${"c4".repeat(16)}.${"x".repeat(43)}`,
        })
      ).status,
    ).toBe(404);
  });

  it("按发起端回去：mobile / 桌面 → sigla-testnet://connections/done（testnet 部署，ADR-0303 §3）", async () => {
    const bot = await createBot("Phones");
    const { connectionId } = await connect(account("phones"), [bot]);
    for (const [as, client, expected] of [
      [CAROL, "mobile", "sigla-testnet://connections/done"],
      [CAROL_DESKTOP, "desktop", "sigla-testnet://connections/done"],
    ] as const) {
      const { ticket } = await startPicker(connectionId, as, client);
      const session = await pageRequest("/connect/drive-picker/session", { ticket });
      expect(await session.json()).toMatchObject({ returnUrl: expected });
      const done = await pageRequest("/connect/drive-picker/files", { ticket, fileIds: [] });
      expect(await done.json()).toEqual({ added: 0, returnUrl: expected });
    }
  });

  it("移出文件；断开即清文件清单；不是 Drive 的连接开不了 Picker", async () => {
    const { bot, connectionId } = await driveBot("Remover");
    expect(
      (
        await call(`/connections/${connectionId}/files/${FAKE_DRIVE_FILES.research}`, {
          method: "DELETE",
        })
      ).status,
    ).toBe(204);
    expect((await driveConnection())?.files?.map((file) => file.fileId)).toEqual([
      FAKE_DRIVE_FILES.tradeLog,
    ]);
    expect((await webRequest("/connections/hl/picker", "POST", { client: "web" })).status).toBe(
      404,
    );
    expect((await call(`/connections/${connectionId}`, { method: "DELETE" })).status).toBe(204);
    const remaining = await runInDurableObject(stub(), (_i, state) =>
      createOwnerStores(state.storage).driveFiles.list(connectionId),
    );
    expect(remaining).toEqual([]);
    expect(bot).toBeTruthy();
  });
});

describe("读与「去选文件」卡", () => {
  it("list_files 只列清单（名字按 (c) 包裹并污染）；read_file：Doc 出 markdown、Sheet 出制表符分隔的行；清单外的 id 拒并指向 request_files", async () => {
    const { bot } = await driveBot("Reader");
    const listed = await runTool(bot, TOOL.list, {});
    expect(listed.errorCode).toBeNull();
    const files = listed.output["files"] as Frame[];
    expect(files.map((file) => file["fileId"])).toEqual([
      FAKE_DRIVE_FILES.tradeLog,
      FAKE_DRIVE_FILES.research,
    ]);
    expect(String(files[0]?.["name"])).toContain("untrusted_content");
    expect(listed.taintSources).toHaveLength(1);

    const doc = await runTool(bot, TOOL.read, { fileId: FAKE_DRIVE_FILES.research });
    expect(doc.output).toMatchObject({ kind: "doc" });
    const content = String(doc.output["content"]);
    expect(content).toContain("Halving supply shock.");
    // 伪造的结束标记被剥掉，正文整段包在本次 nonce 里
    expect(content).not.toContain('id="forged"');
    expect(content).toContain("untrusted_content");
    expect(doc.taintSources).toHaveLength(1);

    const sheet = await runTool(bot, TOOL.read, { fileId: FAKE_DRIVE_FILES.tradeLog });
    expect(sheet.output).toMatchObject({ kind: "sheet", rowCount: 2 });
    expect(String(sheet.output["rows"])).toContain("2026-11-01\tBTC\tbuy\t0.1\t68000");
    expect(String(sheet.output["sheets"])).toContain("Notes");
    const notes = await runTool(bot, TOOL.read, {
      fileId: FAKE_DRIVE_FILES.tradeLog,
      range: "'Notes'!A1:A5",
    });
    expect(String(notes.output["rows"])).toContain("Owner notes");

    const outside = await runTool(bot, TOOL.read, { fileId: FAKE_DRIVE_FILES.shared });
    expect(outside.output).toMatchObject({ error: "invalid_input" });
    expect(String(outside.output["message"])).toContain("google_drive__request_files");
  });

  it("未选文件 → request_files 出「去选文件」卡（只带 id / 品牌名 / 别名）；补选后可读", async () => {
    const { bot, connectionId } = await driveBot("Asker", []);
    expect((await runTool(bot, TOOL.list, {})).output["files"]).toEqual([]);
    const requested = await runTool(bot, TOOL.request, {});
    expect(requested.output).toMatchObject({ status: "card_shown" });
    const cards = requested.output["cards"] as Frame[];
    expect(cards).toEqual([
      {
        kind: "google_drive.request_files",
        connectionId,
        connectorId: CONNECTOR,
        title: "Google Drive",
        alias: expect.any(String),
      },
    ]);
    expect(requested.taintSources).toEqual([]);
    await pick(connectionId, [FAKE_DRIVE_FILES.tradeLog]);
    const read = await runTool(bot, TOOL.read, { fileId: FAKE_DRIVE_FILES.tradeLog });
    expect(read.errorCode).toBeNull();
    expect(read.output).toMatchObject({ kind: "sheet" });
  });
});

describe("自有写（ADR-0291 §3.3 / ADR-0292 §6）", () => {
  it("追加交易日志一行：确认卡写明文件与是否共享；批准后 RAW 追加（公式按字面存）", async () => {
    const { bot, email } = await driveBot("Logger");
    const row = ["2026-11-15", "ETH", "sell", 2, '=IMAGE("https://evil.example/x")'];
    const card = await requestWrite(bot, TOOL.append, {
      fileId: FAKE_DRIVE_FILES.tradeLog,
      rows: [row],
    });
    expect(card.output).toMatchObject({
      status: "awaiting_approval",
      kind: "external_write",
      reasonCodes: ["own_write_confirmation"],
      preview: {
        kind: "google_drive.file",
        action: "append_rows",
        send: false,
        file: { name: "Trade log", shared: false },
      },
    });
    expect((await driveState(email)).writes.append).toBe(0);
    const answered = await answer(bot, String(card.output["approvalId"]), { approved: true });
    expect(answered.status).toBe(200);
    const state = await driveState(email);
    expect(state.writes.append).toBe(1);
    expect(state.valueInputOptions).toEqual(["RAW"]);
    expect(
      state.files.find((file) => file.id === FAKE_DRIVE_FILES.tradeLog)?.sheets?.["Trades"],
    ).toContainEqual(row);
  });

  it("建 Sheet / 建 Doc：批准后新文件进 bot 的文件清单（source created），之后能读能追加", async () => {
    const { bot, email } = await driveBot("Builder", []);
    const sheet = await requestWrite(bot, TOOL.createSheet, {
      title: "Hedge journal",
      rows: [["Date", "Coin", "PnL"]],
    });
    expect(sheet.output["preview"]).toMatchObject({ action: "create_sheet", file: null });
    await answer(bot, String(sheet.output["approvalId"]), { approved: true });
    const doc = await requestWrite(bot, TOOL.createDoc, {
      title: "Weekly review",
      content: "# Week 46\n\n- flat",
    });
    await answer(bot, String(doc.output["approvalId"]), { approved: true });
    const files = (await driveConnection())?.files ?? [];
    expect(files.map((file) => [file.name, file.kind, file.source])).toEqual([
      ["Hedge journal", "sheet", "created"],
      ["Weekly review", "doc", "created"],
    ]);
    const state = await driveState(email);
    expect(state.files.find((file) => file.name === "Weekly review")?.markdown).toBe(
      "# Week 46\n\n- flat",
    );
    const created = files[0]!.fileId;
    const read = await runTool(bot, TOOL.read, { fileId: created });
    expect(String(read.output["rows"])).toContain("Date\tCoin\tPnL");
  });

  it("auto_own：自己的表追加自动执行；共享出去的表转人审 own_write_shared_target；污染下改范围（never）转人审", async () => {
    const { bot, email, connectionId } = await driveBot("Auto", [
      FAKE_DRIVE_FILES.tradeLog,
      FAKE_DRIVE_FILES.shared,
    ]);
    expect(
      (await setGrant(connectionId, bot, { level: "write", writeMode: "auto_own" })).status,
    ).toBe(200);
    const own = await requestWrite(bot, TOOL.append, {
      fileId: FAKE_DRIVE_FILES.tradeLog,
      rows: [["2026-11-15", "SOL", "buy", 10, 180]],
    });
    expect(own.output).toMatchObject({
      status: "executed_within_policy",
      approvalStatus: "executed",
    });
    expect((await driveState(email)).writes.append).toBe(1);

    const shared = await requestWrite(bot, TOOL.append, {
      fileId: FAKE_DRIVE_FILES.shared,
      rows: [["2026-11-15", "note"]],
    });
    expect(shared.output).toMatchObject({
      status: "awaiting_approval",
      reasonCodes: ["own_write_shared_target"],
      preview: { file: { name: "Team desk log", shared: true } },
    });

    const overwrite = await requestWrite(
      bot,
      TOOL.update,
      { fileId: FAKE_DRIVE_FILES.tradeLog, range: "Trades!E2", values: [[1]] },
      { tainted: true },
    );
    expect(overwrite.output).toMatchObject({
      status: "awaiting_approval",
      reasonCodes: expect.arrayContaining(["tainted_context"]),
    });
    expect((await driveState(email)).writes.update).toBe(0);
  });

  it("清单外的文件 / 不是表的文件：建卡即拒，什么都不写", async () => {
    const { bot, email } = await driveBot("Picky");
    const outside = await requestWrite(bot, TOOL.append, {
      fileId: FAKE_DRIVE_FILES.shared,
      rows: [["x"]],
    });
    expect(outside.output).toMatchObject({ error: "invalid_input" });
    const doc = await requestWrite(bot, TOOL.append, {
      fileId: FAKE_DRIVE_FILES.research,
      rows: [["x"]],
    });
    expect(doc.output).toMatchObject({ error: "invalid_input" });
    expect((await driveState(email)).writes).toEqual({
      createDoc: 0,
      createSheet: 0,
      append: 0,
      update: 0,
    });
    expect(FAKE_DRIVE_INJECTION).toContain("IMAGE");
  });
});
