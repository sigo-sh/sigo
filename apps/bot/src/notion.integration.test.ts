// Notion 远端 MCP（SIGLA-2399，ADR-0288 §9 §10，ADR-0291 §3.4）经真 Worker 入口：RFC 9728 / 8414 发现 → DCR（或 CIMD）→ 授权码 + PKCE +
// `resource` → 完成码确认 → 落连接；读经 MCP（initialize + tools/list + tools/call）结果按 (c) 包裹并污染、image 丢弃并注明；叠加层哈希
// 漂移的 tool 下线（`connector_unavailable`）并告警运维、其余 tool 照常；建页走自有写卡、批准后经 MCP 执行。授权服务器与 MCP endpoint
// 是 `@sigla/bot/testing` 的替身（按真实主机 `mcp.notion.com` 拦截）。
import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { mcpToolSchemaHash, NOTION_MCP_OVERLAY } from "@sigla/connectors/server";
import {
  FAKE_NOTION_INJECTION,
  FAKE_NOTION_REMOTE_TOOLS,
  fakeNotionConsentUrl,
} from "@sigla/connectors/testing";

import {
  callAs,
  installKek,
  ORIGIN,
  ownerStubOf,
  type TestAccount,
} from "../tests/testing/ownerAccount";
import { kernelOf } from "../tests/testing/ownerKernel";
import type { OwnerConnectors } from "./owner/ownerConnectors";
import { createOwnerStores } from "./owner/ownerStores";

const HANA: TestAccount = { token: "H".repeat(43), userId: "a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1" };
const IKE: TestAccount = { token: "I".repeat(43), userId: "b2b2b2b2-b2b2-4b2b-8b2b-b2b2b2b2b2b2" };
const CONNECTOR = "notion";
const SEARCH = "notion__search_pages";
const FETCH = "notion__fetch_page";
const CREATE = "notion__create_page";
const WEB_ORIGIN = "https://testnet.sigla.pro";
const NOTION = "https://mcp.notion.com";

type Frame = Record<string, unknown>;
type Owner = { connectors: OwnerConnectors };

function workspaceName(label: string): string {
  return `${label} ${crypto.randomUUID().slice(0, 8)}`;
}

async function control(op: string, workspace: string, query: Record<string, string> = {}) {
  const url = new URL(`${NOTION}/__fake/${op}`);
  url.searchParams.set("workspace", workspace);
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
  return fetch(url, { method: op === "stats" ? "GET" : "POST" });
}

async function stats(workspace: string) {
  return (await control("stats", workspace)).json<{
    registrations: number;
    calls: number;
    createdPages: { id: string; title: string; content: string; parent: string | null }[];
    issuedAccess: string[];
    issuedRefresh: string[];
  }>();
}

async function createBot(account: TestAccount, name: string): Promise<string> {
  const response = await callAs(account, "/bots", { method: "POST", body: { name } });
  expect(response.status).toBe(201);
  return (await response.json<{ bot: { botId: string } }>()).bot.botId;
}

function webRequest(account: TestAccount, path: string, method: string, body: unknown) {
  return exports.default.fetch(
    new Request(`${ORIGIN}/v1${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${account.token}`,
        "Content-Type": "application/json",
        Origin: WEB_ORIGIN,
      },
      body: JSON.stringify(body),
    }),
  );
}

async function consent(authorizeUrl: string, workspace: string): Promise<string> {
  const response = await fetch(fakeNotionConsentUrl(authorizeUrl, { workspace }), {
    redirect: "manual",
  });
  expect(response.status).toBe(302);
  return response.headers.get("location")!;
}

function callback(url: string): Promise<Response> {
  return exports.default.fetch(new Request(url, { redirect: "manual" }));
}

/** 新 workspace 授权 → 完成码确认，回连接 id 与授权 URL。 */
async function connect(account: TestAccount, workspace: string, bots: readonly string[]) {
  const started = await webRequest(account, `/connections/${CONNECTOR}/authorize`, "POST", {
    bots,
    client: "web",
  });
  expect(started.status).toBe(200);
  const { draftId, authorizeUrl } = await started.json<{ draftId: string; authorizeUrl: string }>();
  const done = await callback(await consent(authorizeUrl, workspace));
  expect(done.status).toBe(302);
  const code = new URLSearchParams(
    new URL(done.headers.get("location")!, ORIGIN).hash.slice(1),
  ).get("c")!;
  const reviewed = await callAs(account, `/connections/drafts/${draftId}/review`, {
    method: "POST",
    body: { code },
  });
  expect((await reviewed.json<{ draft: Frame }>()).draft).toMatchObject({
    status: "confirming",
    externalAccount: workspace,
  });
  expect(
    (
      await callAs(account, `/connections/drafts/${draftId}/confirm`, {
        method: "POST",
        body: { code },
      })
    ).status,
  ).toBe(200);
  const draft = (
    await (await callAs(account, `/connections/drafts/${draftId}`)).json<{ draft: Frame }>()
  ).draft;
  expect(draft).toMatchObject({ status: "active" });
  return { connectionId: String(draft["connectionId"]), authorizeUrl };
}

function runTool(account: TestAccount, botId: string, name: string, input: unknown, runId: string) {
  return runInDurableObject(ownerStubOf(account), (instance) =>
    (kernelOf(instance) as unknown as Owner).connectors.runTool({
      botId,
      name,
      input,
      source: "user",
      toolCallId: crypto.randomUUID(),
      runId,
    }),
  ) as Promise<{ output: Frame; errorCode: string | null; taintSources: readonly Frame[] }>;
}

function endRun(account: TestAccount, runId: string) {
  return runInDurableObject(ownerStubOf(account), (instance) =>
    (kernelOf(instance) as unknown as Owner).connectors.endRun(runId),
  );
}

async function cleanOwner(account: TestAccount) {
  const { bots } = await (await callAs(account, "/bots")).json<{ bots: { botId: string }[] }>();
  for (const bot of bots) await callAs(account, `/bots/${bot.botId}`, { method: "DELETE" });
  await runInDurableObject(ownerStubOf(account), (_i, state) => {
    state.storage.sql.exec("DELETE FROM conn_connections WHERE connection_id <> 'hl'");
    state.storage.sql.exec("DELETE FROM conn_connection_drafts");
  });
}

beforeAll(installKek);

beforeEach(async () => {
  await env.BOT_CONFIG.put("paused", JSON.stringify({ v: 1, paused: false }));
  await env.BOT_CONFIG.delete("connectors");
});

afterEach(async () => {
  await cleanOwner(HANA);
  await cleanOwner(IKE);
});

describe("叠加层与替身一致（ADR-0291 §3.4）", () => {
  it("冻结哈希 = 替身远端 tool 的 name + description + inputSchema 哈希", async () => {
    for (const entry of Object.values(NOTION_MCP_OVERLAY.tools)) {
      const remote = FAKE_NOTION_REMOTE_TOOLS.find((tool) => tool.name === entry.remote)!;
      expect(await mcpToolSchemaHash(remote)).toBe(entry.schemaHash);
    }
  });
});

describe("授权（ADR-0289 §4 远端 MCP 段）", () => {
  it("目录列出 Notion；DCR 注册一次按 issuer 复用；授权带 PKCE 与 resource；同意 → 完成码确认 → 落连接（外部账号 = workspace）", async () => {
    const bot = await createBot(HANA, "Journal");
    const catalog = await (await callAs(HANA, "/connectors")).json<{ connectors: Frame[] }>();
    expect(catalog.connectors).toContainEqual(
      expect.objectContaining({ connectorId: CONNECTOR, title: "Notion", provider: "Notion" }),
    );
    const workspace = workspaceName("Desk");
    await control("reset", workspace);
    const { connectionId, authorizeUrl } = await connect(HANA, workspace, [bot]);
    const url = new URL(authorizeUrl);
    expect(url.origin + url.pathname).toBe(`${NOTION}/authorize`);
    expect(url.searchParams.get("resource")).toBe(`${NOTION}/mcp`);
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("client_id")).toMatch(/^dcr-/);
    expect(url.searchParams.get("redirect_uri")).toBe(`${ORIGIN}/v1/connect/callback`);
    const stored = await runInDurableObject(ownerStubOf(HANA), (_i, state) =>
      createOwnerStores(state.storage).mcpClients.get(NOTION),
    );
    expect(stored).toBe(url.searchParams.get("client_id"));

    // 再连另一个 workspace：沿用同一个 DCR client，不再注册
    const second = workspaceName("Research");
    const again = await webRequest(HANA, `/connections/${CONNECTOR}/authorize`, "POST", {
      bots: [bot],
      client: "web",
    });
    const { authorizeUrl: secondUrl } = await again.json<{ authorizeUrl: string }>();
    expect(new URL(secondUrl).searchParams.get("client_id")).toBe(stored);
    void second;

    const { connections } = await (
      await callAs(HANA, "/connections")
    ).json<{
      connections: Frame[];
    }>();
    expect(connections.find((item) => item["connectionId"] === connectionId)).toMatchObject({
      connectorId: CONNECTOR,
      externalAccount: workspace,
      // 授权一次即覆盖读写：开写不走增量授权
      writable: true,
      writeAuthorized: true,
    });
  });

  it("授权服务器声明 CIMD：client_id 用本环境的 client metadata 文档 URL，文档里的回调与共用回调一致", async () => {
    const workspace = workspaceName("Cimd");
    await control("config", workspace, { cimd: "1" });
    try {
      const started = await webRequest(IKE, `/connections/${CONNECTOR}/authorize`, "POST", {
        bots: [],
        client: "web",
      });
      expect(started.status).toBe(200);
      const { authorizeUrl } = await started.json<{ authorizeUrl: string }>();
      expect(new URL(authorizeUrl).searchParams.get("client_id")).toBe(
        `${ORIGIN}/v1/oauth/client-metadata.json`,
      );
      const document = await exports.default.fetch(
        new Request(`${ORIGIN}/v1/oauth/client-metadata.json`),
      );
      expect(document.status).toBe(200);
      expect(await document.json()).toMatchObject({
        client_id: `${ORIGIN}/v1/oauth/client-metadata.json`,
        redirect_uris: [`${ORIGIN}/v1/connect/callback`],
        token_endpoint_auth_method: "none",
      });
    } finally {
      await control("config", workspace, { cimd: "0" });
    }
  });
});

describe("读（ADR-0288 §9）", () => {
  it("search / fetch 经 MCP：结果按 (c) 包裹并污染 Run，图片丢弃并注明；同 Run 复用会话", async () => {
    const bot = await createBot(HANA, "Reader");
    const workspace = workspaceName("Reader");
    await connect(HANA, workspace, [bot]);
    const runId = crypto.randomUUID();
    const search = await runTool(HANA, bot, SEARCH, { query: "journal" }, runId);
    expect(search.errorCode).toBeNull();
    expect(search.output).toMatchObject({ connector: CONNECTOR, omitted: ["image"] });
    expect(String(search.output["result"])).toMatch(/untrusted/);
    expect(String(search.output["result"])).toContain("Trading journal (journal)");
    expect(search.taintSources).toEqual([
      expect.objectContaining({ kind: "connector", connector: CONNECTOR }),
    ]);
    const fetched = await runTool(
      HANA,
      bot,
      FETCH,
      { id: "1f2e3d4c5b6a79881f2e3d4c5b6a7988" },
      runId,
    );
    expect(fetched.output).toMatchObject({ omitted: [] });
    const body = String(fetched.output["result"]);
    expect(body).toMatch(/untrusted/);
    // 注入文本里伪造的结束标记被剥掉（包裹只认构建器的 nonce）
    expect(body).not.toContain('id="forged"');
    expect(body).toContain("Closed BTC long");
    await endRun(HANA, runId);
    const google = await stats(workspace);
    expect(google.calls).toBe(2);
    // 凭据不出现在结果里
    for (const token of [...google.issuedAccess, ...google.issuedRefresh]) {
      expect(JSON.stringify([search.output, fetched.output])).not.toContain(token);
    }
    void FAKE_NOTION_INJECTION;
  });

  it("叠加层漂移：变了的 tool 回 connector_unavailable 并告警运维（KV 去重标记），其余 tool 照常", async () => {
    const bot = await createBot(HANA, "Drift");
    const workspace = workspaceName("Drift");
    await connect(HANA, workspace, [bot]);
    await control("config", workspace, { drift: "notion-fetch" });
    const runId = crypto.randomUUID();
    const fetched = await runTool(
      HANA,
      bot,
      FETCH,
      { id: "1f2e3d4c5b6a79881f2e3d4c5b6a7988" },
      runId,
    );
    expect(fetched.errorCode).toBe("connector_unavailable");
    expect(String(fetched.output["message"])).toMatch(/temporarily unavailable/);
    const search = await runTool(HANA, bot, SEARCH, { query: "plan" }, runId);
    expect(search.errorCode).toBeNull();
    await endRun(HANA, runId);
    const marks = await env.BOT_CONFIG.list({ prefix: "alert:catalog-drift:notion:notion-fetch:" });
    expect(marks.keys.length).toBeGreaterThan(0);
    // fetch 一次都没真调（下线的 tool 不发请求）
    expect((await stats(workspace)).calls).toBe(1);
    await control("config", workspace, { drift: "" });
  });
});

describe("自有写（ADR-0290 §5）", () => {
  it("建页 → notion.page 自有写卡 → 批准 → 经 MCP 建出来；回执只记页 id", async () => {
    const bot = await createBot(HANA, "Writer");
    const workspace = workspaceName("Writer");
    const { connectionId } = await connect(HANA, workspace, [bot]);
    const upgraded = await webRequest(HANA, `/connections/${connectionId}/grants/${bot}`, "PUT", {
      level: "write",
    });
    expect(upgraded.status).toBe(200);
    const card = await runInDurableObject(ownerStubOf(HANA), (instance) =>
      (kernelOf(instance) as unknown as Owner).connectors.requestWrite({
        botId: bot,
        name: CREATE,
        input: { title: "Daily journal", content: "- BTC flat" },
        runId: null,
        source: "user",
        toolCallId: crypto.randomUUID(),
        taintSources: [],
        presetModel: true,
        provenance: { ownerTexts: [], toolTexts: [] },
      }),
    );
    const output = card.output as Frame;
    expect(output).toMatchObject({
      status: "awaiting_approval",
      kind: "external_write",
      reasonCodes: ["own_write_confirmation"],
      preview: {
        kind: "notion.page",
        action: "create",
        send: false,
        connection: { title: "Notion", externalAccount: workspace },
        editableFields: ["title", "content"],
      },
    });
    expect((await stats(workspace)).createdPages).toEqual([]);
    const approved = await callAs(HANA, `/bots/${bot}/approvals/${String(output["approvalId"])}`, {
      method: "POST",
      body: { approved: true },
    });
    const view = (await approved.json<{ approval: Frame }>()).approval;
    expect(view).toMatchObject({ status: "executed", result: { ok: true } });
    const created = (await stats(workspace)).createdPages;
    expect(created).toEqual([
      expect.objectContaining({ title: "Daily journal", content: "- BTC flat", parent: null }),
    ]);
    expect((view["result"] as Frame)["objectId"]).toBe(created[0]?.id);
  });
});
