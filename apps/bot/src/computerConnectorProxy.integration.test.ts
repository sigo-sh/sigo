// 云电脑连接代理与 restricted_content（SIGLA-2407，ADR-0300 §2 §4）经真入口：BotOwner 起聊天 Run 调 `computer__exec`，替身机器把命令
// 挂住（`waitForRelease`），用例拿替身记下的 `SIGLA_EXEC_ID` 像容器里的脚本一样打 `exports.ComputerEgress` 的内部 host，再放行命令。
// Notion 授权服务器 / MCP endpoint 与 Google 是 `@sigla/bot/testing` 的替身（按真实主机拦截）。
import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, describe, expect, it } from "vitest";

import { CONNECTOR_PROXY_MAX_CALLS } from "@sigla/agent-tooling";
import { CONNECTOR_PROXY_EXEC_HEADER } from "@sigla/connectors/server";
import { fakeGoogleConsentUrl, fakeNotionConsentUrl } from "@sigla/connectors/testing";
import { fakeApiKey } from "@sigla/model-access/testing";

import {
  call,
  chat,
  computerMachine,
  computerState,
  connect,
  createBot,
  exec,
  execParts,
  latestRun,
  ORIGIN,
  ownerStub,
  registerComputerHooks,
  scriptComputer,
  tool,
  waitFor,
  type Frame,
} from "../tests/testing/computerHarness";
import { isThreadFrame, mergedThread } from "../tests/testing/threadFrames";
import { createOwnerStores } from "./owner/ownerStores";

const PROXY_OWNER = { token: "A".repeat(43), userId: "a7a7a7a7-a7a7-4a7a-8a7a-a7a7a7a7a7a7" };
registerComputerHooks(PROXY_OWNER);

const WEB_ORIGIN = "https://testnet.sigla.pro";
const NOTION = "https://mcp.notion.com";
const SEARCH = "notion__search_pages";
const COMMAND = "python3 pull_journal.py";
const PROXY = "http://connectors.sigla.internal";

function webRequest(path: string, body: unknown): Promise<Response> {
  return exports.default.fetch(
    new Request(`${ORIGIN}/v1${path}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${PROXY_OWNER.token}`,
        "Content-Type": "application/json",
        Origin: WEB_ORIGIN,
      },
      body: JSON.stringify(body),
    }),
  );
}

/** 授权 → 同意 → 完成码确认：bots 拿到 read 授予；回连接 id。 */
async function connectNotion(bots: readonly string[]): Promise<string> {
  const workspace = `Desk ${crypto.randomUUID().slice(0, 8)}`;
  await fetch(`${NOTION}/__fake/reset?workspace=${encodeURIComponent(workspace)}`, {
    method: "POST",
  });
  const started = await webRequest("/connections/notion/authorize", { bots, client: "web" });
  expect(started.status).toBe(200);
  const { draftId, authorizeUrl } = await started.json<{ draftId: string; authorizeUrl: string }>();
  const consent = await fetch(fakeNotionConsentUrl(authorizeUrl, { workspace }), {
    redirect: "manual",
  });
  return confirmDraft(draftId, consent.headers.get("location")!);
}

async function connectCalendar(bots: readonly string[]): Promise<string> {
  const started = await webRequest("/connections/google_calendar/authorize", {
    bots,
    client: "web",
  });
  expect(started.status).toBe(200);
  const { draftId, authorizeUrl } = await started.json<{ draftId: string; authorizeUrl: string }>();
  const consent = await fetch(
    fakeGoogleConsentUrl(authorizeUrl, {
      account: `proxy-${crypto.randomUUID().slice(0, 8)}@example.com`,
    }),
    { redirect: "manual" },
  );
  return confirmDraft(draftId, consent.headers.get("location")!);
}

async function confirmDraft(draftId: string, callbackUrl: string): Promise<string> {
  const done = await exports.default.fetch(new Request(callbackUrl, { redirect: "manual" }));
  const code = new URLSearchParams(
    new URL(done.headers.get("location")!, ORIGIN).hash.slice(1),
  ).get("c")!;
  await call(`/connections/drafts/${draftId}/review`, { method: "POST", body: { code } });
  const confirmed = await call(`/connections/drafts/${draftId}/confirm`, {
    method: "POST",
    body: { code },
  });
  expect(confirmed.status).toBe(200);
  const draft = (await (await call(`/connections/drafts/${draftId}`)).json<{ draft: Frame }>())
    .draft;
  return String(draft["connectionId"]);
}

/** 像容器里的脚本那样打内部 host（经出网 Worker 入口）。 */
function proxy(execId: string | null, path: string, body?: unknown): Promise<Response> {
  const entry = exports.ComputerEgress({ props: { ownerId: PROXY_OWNER.userId } });
  return entry.fetch(
    new Request(`${PROXY}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        ...(execId === null ? {} : { [CONNECTOR_PROXY_EXEC_HEADER]: execId }),
        "Content-Type": "application/json",
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
  );
}

/** 起一轮聊天（命令被替身挂住），等替身记下这条命令的 exec id。 */
async function startExec(
  botId: string,
): Promise<{ execId: string; reply: Promise<{ thread: Frame[] }> }> {
  const seen = new Set((await computerState()).execs.map((record) => record.execId));
  const reply = chat(botId, `pull my journal ${exec({ command: COMMAND })}`);
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const found = (await computerState()).execs.find(
      (record) => record.command === COMMAND && !seen.has(record.execId),
    );
    if (found !== undefined) return { execId: found.execId, reply };
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("exec never reached the machine");
}

async function release(): Promise<void> {
  const response = await computerMachine().fetch(
    `http://computer-machine.test/control/${PROXY_OWNER.userId}/release`,
    { method: "POST" },
  );
  expect(response.status).toBe(204);
}

/** 同一 bot 的又一轮（harness 的 `chat` 只认每个 bot 的第一轮）：等这轮的回答，回本轮之后的线程片段。 */
async function nextTurn(botId: string, text: string): Promise<Frame[]> {
  const { ws, frames } = await connect(botId);
  await waitFor(frames, () => frames.some((frame) => isThreadFrame(frame)));
  const id = crypto.randomUUID();
  const messageId = `m-${id}`;
  ws.send(
    JSON.stringify({
      type: "cf_agent_use_chat_request",
      id,
      init: {
        method: "POST",
        body: JSON.stringify({
          trigger: "submit-message",
          messages: [{ id: messageId, role: "user", parts: [{ type: "text", text }] }],
          sessionToken: PROXY_OWNER.token,
        }),
      },
    }),
  );
  await waitFor(frames, () =>
    frames.some(
      (frame) =>
        frame["type"] === "cf_agent_use_chat_response" &&
        frame["id"] === id &&
        frame["done"] === true,
    ),
  );
  const after = () => {
    const thread = mergedThread(frames) as Frame[];
    return thread.slice(thread.findIndex((message) => message["id"] === messageId) + 1);
  };
  await waitFor(frames, () => after().some((message) => message["role"] === "assistant"));
  ws.close(1000);
  return after();
}

afterEach(async () => {
  await runInDurableObject(ownerStub(), (_i, state) => {
    state.storage.sql.exec("DELETE FROM conn_connections WHERE connection_id <> 'hl'");
    state.storage.sql.exec("DELETE FROM conn_connection_drafts");
  });
});

describe("连接代理（ADR-0300 §2）", () => {
  it("只读与授予过滤：list 只给本 bot 授予了的合格 connector 的只读 tool；写 tool / hl / 未授予的 bot 不开放", async () => {
    await scriptComputer({ commands: { [COMMAND]: { waitForRelease: true, output: "ok\n" } } });
    const bot = await createBot();
    const other = await createBot();
    await connectNotion([bot]);
    const { execId, reply } = await startExec(bot);

    const listed = await proxy(execId, "/v1/tools");
    expect(listed.status).toBe(200);
    const { tools } = await listed.json<{ tools: Frame[] }>();
    expect(tools.map((entry) => entry["tool"])).toEqual([
      "notion__search_pages",
      "notion__fetch_page",
    ]);
    expect(tools[0]).toMatchObject({ connector: "notion", title: "Notion" });

    for (const name of ["notion__create_page", "hl__get_account", "google_calendar__list_events"]) {
      const refused = await proxy(execId, "/v1/call", { tool: name, args: {} });
      expect(refused.status).toBe(403);
      expect(await refused.json()).toMatchObject({ error: "tool_unavailable" });
    }
    await release();
    await reply;

    // 没授予 Notion 的 bot：同一所有者、同一台电脑，代理里什么都没有
    const second = await startExec(other);
    const empty = await (await proxy(second.execId, "/v1/tools")).json<{ tools: Frame[] }>();
    expect(empty.tools).toEqual([]);
    await release();
    await second.reply;
  });

  it("调用走 connector 路径、结果给脚本是原值；终端卡附 connectorCalls；Run 加连接污染来源；exec 结束后旧 id 被拒", async () => {
    await scriptComputer({ commands: { [COMMAND]: { waitForRelease: true, output: "saved\n" } } });
    const bot = await createBot();
    const connectionId = await connectNotion([bot]);
    const { execId, reply } = await startExec(bot);

    const called = await proxy(execId, "/v1/call", { tool: SEARCH, args: { query: "journal" } });
    expect(called.status).toBe(200);
    const { result } = await called.json<{ result: Frame }>();
    expect(String(result["result"])).toContain("Trading journal (journal)");
    expect(String(result["result"])).not.toMatch(/untrusted_content/);
    await proxy(execId, "/v1/call", { tool: SEARCH, args: { query: "risk" } });
    // 入参不合 connector 的 schema：connector 自己的失败原样透传，计一次失败
    const bad = await proxy(execId, "/v1/call", { tool: SEARCH, args: { nope: 1 } });
    expect(bad.status).toBe(422);

    await release();
    const { thread } = await reply;
    const [part] = execParts(thread);
    expect(part?.["output"]).toMatchObject({
      exitCode: 0,
      connectorCalls: [
        { tool: SEARCH, title: "Notion", connection: expect.any(String), count: 3, errors: 1 },
      ],
    });

    // 旧 id：exec 已结束，残留进程拿它调用一律拒
    const stale = await proxy(execId, "/v1/call", { tool: SEARCH, args: { query: "journal" } });
    expect(stale.status).toBe(401);
    expect(await stale.json()).toMatchObject({ error: "exec_expired" });
    expect((await proxy(null, "/v1/tools")).status).toBe(401);
    expect((await proxy("forged-id", "/v1/tools")).status).toBe(401);

    const { run } = await latestRun(bot);
    expect(run.taintSources).toEqual(
      expect.arrayContaining([{ kind: "connector", connector: "notion", ref: connectionId }]),
    );
  });

  it(`上限：每 exec 至多 ${String(CONNECTOR_PROXY_MAX_CALLS)} 次，超出 proxy_limit`, async () => {
    await scriptComputer({ commands: { [COMMAND]: { waitForRelease: true } } });
    // connector 令牌桶放宽，量的是代理自己的次数上限
    await env.BOT_CONFIG.put(
      "connectors",
      JSON.stringify({ v: 1, rateLimit: { burst: 500, perMinute: 500 } }),
    );
    const bot = await createBot();
    await connectNotion([bot]);
    const { execId, reply } = await startExec(bot);
    for (let index = 0; index < CONNECTOR_PROXY_MAX_CALLS; index += 1) {
      const response = await proxy(execId, "/v1/call", {
        tool: SEARCH,
        args: { query: `q${String(index)}` },
      });
      expect(response.status).not.toBe(429);
    }
    const limited = await proxy(execId, "/v1/call", { tool: SEARCH, args: { query: "one more" } });
    expect(limited.status).toBe(429);
    expect(await limited.json()).toMatchObject({ error: "proxy_limit" });
    await release();
    const { thread } = await reply;
    const calls = (execParts(thread)[0]?.["output"] as Frame)["connectorCalls"] as Frame[];
    expect(calls).toEqual([
      expect.objectContaining({ tool: SEARCH, count: CONNECTOR_PROXY_MAX_CALLS }),
    ]);
    await env.BOT_CONFIG.delete("connectors");
  }, 120_000);
});

describe("restricted_content（ADR-0300 §4）", () => {
  async function useNoTrainingModel(): Promise<void> {
    const added = await call("/credentials", {
      method: "POST",
      body: { provider: "openrouter", apiKey: fakeApiKey("openrouter", "ok") },
    });
    expect([201, 409]).toContain(added.status);
    const { credentials } = await (
      await call("/credentials")
    ).json<{ credentials: { id: string; provider: string }[] }>();
    const credentialId = credentials.find((credential) => credential.provider === "openrouter")!.id;
    const slot = { credentialId, modelId: "anthropic/claude-sonnet-5.5" };
    expect(
      (await call("/model-slots", { method: "PUT", body: { chat: slot, check: slot } })).status,
    ).toBe(200);
  }

  afterEach(async () => {
    await runInDurableObject(ownerStub(), (_i, state) => {
      state.storage.sql.exec("DELETE FROM model_slots");
    });
  });

  it("上下文里有 Google 内容：exec / write_file / edit_file 不执行、回 restricted_content，不碰机器；read_file 照常", async () => {
    await useNoTrainingModel();
    const bot = await createBot();
    await connectCalendar([bot]);
    // 第一轮读日程（不可训练内容进了线程）
    await chat(
      bot,
      `Read my standup. ${tool("google_calendar__get_event", { eventId: "standup20261114" })}`,
    );
    // 第二轮：上下文（投影前）里有日程 → 往电脑里写的三个调用都拒
    const thread = await nextTurn(
      bot,
      `Crunch it. ${exec({ command: "echo hi" })}${tool("computer__write_file", { path: "a.txt", content: "x" })}${tool("computer__edit_file", { path: "a.txt", oldText: "x", newText: "y" })}${tool("computer__read_file", { path: "a.txt" })}`,
    );
    for (const name of ["computer__exec", "computer__write_file", "computer__edit_file"]) {
      const [part] = thread
        .flatMap((message) => (message["parts"] as Frame[] | undefined) ?? [])
        .filter((item) => item["type"] === `tool-${name}`);
      expect(part?.["output"]).toMatchObject({
        error: "restricted_content",
        connector: "google_calendar",
      });
      expect(String((part?.["output"] as Frame)["message"])).toContain("Google Calendar content");
    }
    const state = await computerState();
    expect(state.execs).toEqual([]);
    // read_file 照常唤醒机器（数据从电脑往外走）
    expect(state.boots).toBe(1);
  });

  it("同一轮里先读 Google 内容再调 exec：同样拒（本 Run 的调用记录兜住）", async () => {
    await useNoTrainingModel();
    const bot = await createBot();
    await connectCalendar([bot]);
    const { thread } = await chat(
      bot,
      `Read and crunch. ${tool("google_calendar__get_event", { eventId: "standup20261114" })}${exec({ command: "echo hi" })}`,
    );
    expect(execParts(thread)[0]?.["output"]).toMatchObject({ error: "restricted_content" });
    expect((await computerState()).execs).toEqual([]);
  });

  it("上下文没有 Google 内容（只授予、没读）：exec 照常跑", async () => {
    await useNoTrainingModel();
    const bot = await createBot();
    await connectCalendar([bot]);
    const { thread } = await chat(bot, `Run it. ${exec({ command: "echo hi" })}`);
    expect(execParts(thread)[0]?.["output"]).toMatchObject({ exitCode: 0 });
    await runInDurableObject(ownerStub(), (_i, state) => {
      expect(createOwnerStores(state.storage).runs.listByBot(bot, 1)).toHaveLength(1);
    });
  });
});
