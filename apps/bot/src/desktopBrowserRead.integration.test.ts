// 桌面节点首片：`desktop__browser_read` 经 DO 下发（SIGLA-2246，规格 `docs/bot/desktop-node.md` §3 / §4 / §7）。
// 接缝 B：`FakeDesktopNode` 用真 WS 连所有者 DO，只断言外部可观察行为——线程里的 tool part 与卡片、节点线协议上收到的
// 下发帧、客户端收到的确认展示帧、Run 的污染位。假节点在本票扮演执行器（确认 + 结果）。
import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { RUN_TOOL_CALL_BUDGET } from "@sigla/agent-harness";
import { DESKTOP_CONFIRMATION_FRAME, desktopCardsOf } from "@sigla/execution-target/server";
import {
  FAKE_DESKTOP_MIRROR,
  FakeDesktopNode,
  type FakeDesktopDispatch,
} from "@sigla/execution-target/testing";
import { fakeApiKey } from "@sigla/model-access/testing";

import { preloadDeferredTools } from "../tests/testing/loadedTools";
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
import { isThreadFrame, mergedThread } from "../tests/testing/threadFrames";
import { createOwnerStores } from "./owner/ownerStores";

const USER_ID = "d5d5d5d5-d5d5-4d5d-8d5d-d5d5d5d5d5d5";
/** 电脑会话：只用它接入（enroll 只认 `client = desktop`）。 */
const DESKTOP: TestAccount = { token: "T".repeat(43), userId: USER_ID };
/** 同一所有者的 web 会话：聊天与看线程用。 */
const WEB: TestAccount = { token: "X".repeat(43), userId: USER_ID };

const SNAPSHOT = {
  tabId: "3",
  url: "https://example.com/post/1",
  title: "A post",
  capturedAt: "2026-11-10T00:00:00.000Z",
  text: "Visible text of the page",
};

type Frame = Record<string, unknown>;

const fetchWorker = (request: Request) => exports.default.fetch(request);
const nodes: FakeDesktopNode[] = [];
/** 每轮一个请求 id（同一 bot 连发两轮时 "r1" 会被当成重复请求）。 */
let requestSequence = 0;

async function pair(name = "MacBook Pro"): Promise<FakeDesktopNode> {
  const node = await FakeDesktopNode.pair({
    fetch: fetchWorker,
    origin: ORIGIN,
    sessionToken: DESKTOP.token,
    name,
  });
  nodes.push(node);
  return node;
}

/** 一台已接上、镜像已上报的电脑。 */
async function online(name = "MacBook Pro"): Promise<FakeDesktopNode> {
  const node = await pair(name);
  expect(await node.connect()).toBe(101);
  return node;
}

async function createBot(): Promise<string> {
  const created = await callAs(WEB, "/bots", { method: "POST", body: { name: "Quant" } });
  expect(created.status).toBe(201);
  const { botId } = (await created.json<{ bot: { botId: string } }>()).bot;
  await preloadDeferredTools(ownerStubOf(WEB), botId);
  return botId;
}

const browserRead = (input: Record<string, unknown>, times?: number) =>
  `[tool:desktop__browser_read${times === undefined ? "" : `*${String(times)}`}@${JSON.stringify(input)}]`;

/** 起一轮聊天并等它跑完；回线程帧与合并后的线程。 */
async function chat(
  botId: string,
  text: string,
): Promise<{ frames: Frame[]; thread: Frame[]; reply: string }> {
  const ws = await upgradeAs(WEB, botId);
  if (typeof ws === "number") throw new Error(`ws upgrade failed: ${String(ws)}`);
  const frames: Frame[] = [];
  ws.addEventListener("message", (event) => {
    frames.push(JSON.parse(String(event.data)) as Frame);
  });
  ws.accept();
  await waitFor(() => frames.some((frame) => isThreadFrame(frame)), 10_000, 25);
  requestSequence += 1;
  const requestId = `r${String(requestSequence)}`;
  ws.send(submitMessageFrame(WEB, requestId, text));
  await waitFor(
    () =>
      frames.some(
        (frame) =>
          frame["type"] === "cf_agent_use_chat_response" &&
          frame["id"] === requestId &&
          frame["done"] === true,
      ),
    20_000,
    25,
  );
  const thread = mergedThread(frames);
  await waitFor(() => (thread.at(-1)?.["role"] ?? "") === "assistant", 10_000, 25);
  const reply = (mergedThread(frames).at(-1)?.["parts"] as Frame[] | undefined)
    ?.flatMap((part) => (part["type"] === "text" ? [String(part["text"])] : []))
    .join("");
  return { frames, thread: mergedThread(frames), reply: reply ?? "" };
}

function parts(thread: Frame[], tool = "desktop__browser_read"): Frame[] {
  return thread
    .flatMap((message) => (message["parts"] as Frame[] | undefined) ?? [])
    .filter((part) => part["type"] === `tool-${tool}`);
}

/** 假执行器：收到下发就按脚本回确认状态与结果。 */
function respond(
  node: FakeDesktopNode,
  options: {
    readonly confirmation?: "allowed" | "denied" | "timeout" | "user_away" | "trusted";
    readonly by?: "desktop" | "phone";
    readonly status?: "ok" | "error";
    readonly output?: unknown;
  } = {},
): void {
  node.onDispatch((dispatch) => {
    const confirmation = options.confirmation ?? "allowed";
    if (confirmation === "denied" || confirmation === "timeout" || confirmation === "user_away") {
      node.send({
        type: "confirmation_status",
        actionId: dispatch.actionId,
        state: confirmation,
      });
      return;
    }
    node.send({
      type: "confirmation_status",
      actionId: dispatch.actionId,
      state: "pending",
    });
    node.send({
      type: "confirmation_status",
      actionId: dispatch.actionId,
      state: confirmation,
      by: options.by ?? "desktop",
    });
    node.send({
      type: "result",
      actionId: dispatch.actionId,
      status: options.status ?? "ok",
      output: options.output ?? SNAPSHOT,
    });
  });
}

async function latestRun(botId: string) {
  return runInDurableObject(ownerStubOf(WEB), (_i, state) => {
    const repos = createOwnerStores(state.storage);
    const [run] = repos.runs.listByBot(botId, 1);
    return run;
  });
}

beforeAll(installKek);
beforeEach(async () => {
  await env.BOT_CONFIG.put("paused", JSON.stringify({ v: 1, paused: false }));
  await env.BOT_CONFIG.delete("desktop");
  const credential = await callAs(WEB, "/credentials", {
    method: "POST",
    body: { provider: "deepseek", apiKey: fakeApiKey("deepseek", "ok") },
  });
  expect([201, 409]).toContain(credential.status);
});
afterEach(async () => {
  for (const node of nodes.splice(0)) node.disconnect();
  const { bots } = await (await callAs(WEB, "/bots")).json<{ bots: { botId: string }[] }>();
  for (const bot of bots) await callAs(WEB, `/bots/${bot.botId}`, { method: "DELETE" });
  await runInDurableObject(ownerStubOf(WEB), (_i, state) => {
    state.storage.sql.exec("DELETE FROM xt_desktop_actions");
    state.storage.sql.exec("DELETE FROM xt_desktop_nodes");
  });
});

describe("desktop__browser_read（聊天 Run，规格 §3 / §4.3）", () => {
  it("下发 → 确认状态帧 → 结果：线程落网页卡、正文 nonce 包裹、Run 打污染位", async () => {
    const node = await online();
    respond(node);
    const botId = await createBot();

    const { frames, thread } = await chat(botId, browserRead({ tabId: "3" }));

    // 节点收到一条下发：结构化动作带类别 / 精确参数 / nodeId / toolCallId / actionHash
    const dispatch = node.lastDispatch;
    expect(dispatch?.action).toMatchObject({
      category: "browser_read",
      params: { tabId: "3", url: null },
      nodeId: node.nodeId,
      actionHash: expect.stringMatching(/^[0-9a-f]{64}$/) as unknown as string,
    });

    // 确认展示帧：等待 → 已允许（由电脑）
    const confirms = frames.filter((frame) => frame["type"] === DESKTOP_CONFIRMATION_FRAME);
    expect(confirms.map((frame) => frame["state"])).toEqual(["pending", "allowed"]);
    expect(confirms.at(-1)).toMatchObject({ nodeName: "MacBook Pro", by: "desktop" });

    const [part] = parts(thread);
    expect(part).toMatchObject({ state: "output-available", input: { tabId: "3" } });
    const output = part!["output"] as Record<string, unknown>;
    expect(output["snapshot"]).toMatchObject({
      tabId: "3",
      url: SNAPSHOT.url,
      title: SNAPSHOT.title,
      capturedAt: SNAPSHOT.capturedAt,
      text: expect.stringMatching(
        /^<<<untrusted_content id="[^"]+">>>\nVisible text of the page\n<<<end_untrusted_content id="[^"]+">>>$/,
      ) as unknown as string,
    });
    expect(output["cards"]).toEqual([
      {
        kind: "desktop.browser",
        url: SNAPSHOT.url,
        title: SNAPSHOT.title,
        tabId: "3",
        capturedAt: SNAPSHOT.capturedAt,
        executionTarget: { kind: "desktop", nodeId: node.nodeId, name: "MacBook Pro" },
      },
      // 经人确认放行的，落定后仍留一张「已允许（由电脑）」（SIGLA-2253）
      {
        kind: "desktop.confirmation",
        state: "allowed",
        by: "desktop",
        action: "desktop__browser_read",
        executionTarget: { kind: "desktop", nodeId: node.nodeId, name: "MacBook Pro" },
      },
    ]);

    const run = await latestRun(botId);
    expect(run).toMatchObject({ readUntrusted: true, toolCallCount: 1 });
  });

  it("下发帧带 Run 与展示上下文（bot 名 / 污染）；Run 结束通知电脑收尾（SIGLA-2248）", async () => {
    const node = await online();
    respond(node);
    const botId = await createBot();

    await chat(botId, browserRead({ url: "https://example.com/post/1" }));

    const dispatch = node.frames.find((frame) => frame.type === "dispatch");
    const run = await latestRun(botId);
    expect(dispatch).toMatchObject({
      runId: run?.["runId"],
      context: { botName: "Quant", tainted: false },
    });
    // 「你的请求」（SIGLA-2266）：本 Run 的输入消息压成一行；用户来源不带 Routine 名
    expect(dispatch?.type === "dispatch" ? dispatch.context : null).toMatchObject({
      userIntent: browserRead({ url: "https://example.com/post/1" }),
    });
    expect(dispatch?.type === "dispatch" ? dispatch.context?.routineName : "x").toBeUndefined();
    // 展示上下文不进 actionHash：哈希只认结构化动作本身
    expect(dispatch?.type === "dispatch" ? Object.keys(dispatch.action).sort() : []).toEqual([
      "actionHash",
      "category",
      "nodeId",
      "params",
      "toolCallId",
    ]);
    await node.waitFrame(
      (frame) => frame.type === "run_finished" && frame.runId === run?.["runId"],
    );
  });

  it("拒绝：回 confirmation_denied 与确认终态卡，不执行", async () => {
    const node = await online();
    respond(node, { confirmation: "denied" });
    const botId = await createBot();

    const { thread } = await chat(botId, browserRead({ url: "https://example.com/a" }));
    const [part] = parts(thread);
    expect(part!["output"]).toMatchObject({ error: "confirmation_denied" });
    expect((part!["output"] as Record<string, unknown>)["cards"]).toMatchObject([
      {
        kind: "desktop.confirmation",
        state: "denied",
        action: "desktop__browser_read",
        executionTarget: { kind: "desktop", nodeId: node.nodeId, name: "MacBook Pro" },
      },
    ]);
  });

  it("电脑离线：直接回 desktop_offline（带名字与最后在线），不排队、不下发", async () => {
    const node = await online();
    respond(node);
    node.disconnect();
    const deadline = Date.now() + 5_000;
    for (;;) {
      const view = await (
        await callAs(WEB, "/desktop-nodes")
      ).json<{
        nodes: { online: boolean }[];
      }>();
      if (view.nodes[0]?.online === false) break;
      if (Date.now() > deadline) throw new Error("node stayed online");
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    const botId = await createBot();

    const { thread } = await chat(botId, browserRead({ tabId: "3" }));
    const [part] = parts(thread);
    expect(part!["output"]).toMatchObject({
      error: "desktop_offline",
      name: "MacBook Pro",
      lastSeenAt: expect.any(String) as unknown as string,
    });
    expect(node.frames.filter((frame) => frame.type === "dispatch")).toEqual([]);
  });

  it("多台电脑没说是哪台：node_ambiguous 附候选列表", async () => {
    const first = await online("MacBook Pro");
    respond(first);
    const second = await online("Studio");
    respond(second);
    const botId = await createBot();

    const { thread } = await chat(botId, browserRead({ tabId: "3" }));
    const [part] = parts(thread);
    expect(part!["output"]).toMatchObject({
      error: "node_ambiguous",
      candidates: [{ name: "MacBook Pro" }, { name: "Studio" }],
    });
    expect(first.frames.filter((frame) => frame.type === "dispatch")).toEqual([]);
    expect(second.frames.filter((frame) => frame.type === "dispatch")).toEqual([]);
  });

  it("多台电脑点了名：只下发给那台；改名后卡头用新名（SIGLA-2258）", async () => {
    const first = await online("MacBook Pro");
    respond(first);
    const second = await online("Studio");
    respond(second);
    const botId = await createBot();

    const named = await chat(botId, browserRead({ tabId: "3", node: "studio" }));
    const namedPart = parts(named.thread).at(-1)!;
    expect(namedPart["output"]).toMatchObject({ snapshot: { url: SNAPSHOT.url } });
    expect((namedPart["output"] as { cards: unknown[] }).cards).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "desktop.browser",
          executionTarget: { kind: "desktop", nodeId: second.nodeId, name: "Studio" },
        }),
      ]),
    );
    expect(first.frames.filter((frame) => frame.type === "dispatch")).toEqual([]);
    expect(second.frames.filter((frame) => frame.type === "dispatch")).toHaveLength(1);

    // 三端都能改名（这里用 web 会话）；之后新卡的卡头随新名。
    const renamed = await callAs(WEB, `/desktop-nodes/${second.nodeId}`, {
      method: "PATCH",
      body: { name: "Loft" },
    });
    expect(renamed.status).toBe(200);
    const after = await chat(botId, browserRead({ tabId: "3", node: "loft" }));
    const afterPart = parts(after.thread).at(-1)!;
    expect(afterPart["output"]).toMatchObject({ snapshot: { url: SNAPSHOT.url } });
    expect((afterPart["output"] as { cards: unknown[] }).cards).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "desktop.browser",
          executionTarget: { kind: "desktop", nodeId: second.nodeId, name: "Loft" },
        }),
      ]),
    );
    expect(first.frames.filter((frame) => frame.type === "dispatch")).toEqual([]);
    expect(second.frames.filter((frame) => frame.type === "dispatch")).toHaveLength(2);
  });

  it("每台在途至多 2 条：同时来的第 3 条回 desktop_busy、不排队", async () => {
    const node = await online();
    const held: FakeDesktopDispatch[] = [];
    node.onDispatch((dispatch) => {
      held.push(dispatch);
      node.send({
        type: "confirmation_status",
        actionId: dispatch.actionId,
        state: "trusted",
      });
    });
    // 三条来自三个 bot 的 Run：前两条挂在确认上，第三条撞并发上限。
    const [botA, botB, botC] = await Promise.all([createBot(), createBot(), createBot()]);
    const first = chat(botA, browserRead({ tabId: "3" }));
    const second = chat(botB, browserRead({ tabId: "3" }));
    await waitFor(() => held.length === 2, 10_000, 25);

    const { thread } = await chat(botC, browserRead({ tabId: "3" }));
    const [busyPart] = parts(thread);
    expect(busyPart!["output"]).toMatchObject({ error: "desktop_busy" });
    expect(held).toHaveLength(2);

    for (const dispatch of held) {
      node.send({ type: "result", actionId: dispatch.actionId, status: "ok", output: SNAPSHOT });
    }
    const [a, b] = await Promise.all([first, second]);
    expect(parts(a.thread)[0]!["output"]).toMatchObject({ snapshot: { url: SNAPSHOT.url } });
    expect(parts(b.thread)[0]!["output"]).toMatchObject({ snapshot: { url: SNAPSHOT.url } });
  });

  it("断线后补交：重连的 hello 带 inflight 结果，只结一次账、不重发", async () => {
    const node = await online();
    let dropped: FakeDesktopDispatch | null = null;
    node.onDispatch((dispatch) => {
      node.send({ type: "confirmation_status", actionId: dispatch.actionId, state: "allowed" });
      dropped = dispatch;
      node.disconnect(1001);
    });
    const botId = await createBot();

    const chatPromise = chat(botId, browserRead({ tabId: "3" }));
    await waitFor(() => dropped !== null, 10_000, 25);
    const twin = node.twin();
    nodes.push(twin);
    expect(await twin.connect({ hello: false })).toBe(101);
    twin.send({
      type: "hello",
      appVersion: "1.0.0",
      mirror: FAKE_DESKTOP_MIRROR,
      inflight: [{ actionId: dropped!.actionId, status: "ok", output: SNAPSHOT }],
      background: [],
    });

    const { thread } = await chatPromise;
    expect(parts(thread)).toHaveLength(1);
    expect((parts(thread)[0]!["output"] as Record<string, unknown>)["snapshot"]).toMatchObject({
      url: SNAPSHOT.url,
    });

    // 账本已结算；同一 actionId 再补交一次不重复结、也不重复唤醒。
    const ledger = () =>
      runInDurableObject(ownerStubOf(WEB), (_i, state) =>
        state.storage.sql.exec<{ state: string }>("SELECT state FROM xt_desktop_actions").toArray(),
      );
    expect(await ledger()).toEqual([{ state: "settled" }]);
    twin.send({
      type: "hello",
      appVersion: "1.0.0",
      mirror: FAKE_DESKTOP_MIRROR,
      inflight: [{ actionId: dropped!.actionId, status: "ok", output: SNAPSHOT }],
      background: [],
    });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(await ledger()).toEqual([{ state: "settled" }]);
  });

  it("计入每 Run 12 次预算：第 13 次不下发", async () => {
    const node = await online();
    respond(node);
    const botId = await createBot();
    const calls = RUN_TOOL_CALL_BUDGET + 1;

    const { thread } = await chat(botId, browserRead({ tabId: "3" }, calls));
    const outputs = parts(thread).map((part) => part["output"] as Record<string, unknown>);
    expect(outputs).toHaveLength(calls);
    expect(outputs.at(-1)).toMatchObject({ error: "tool_budget_exceeded" });
    expect(node.frames.filter((frame) => frame.type === "dispatch")).toHaveLength(
      RUN_TOOL_CALL_BUDGET,
    );
  });
});

describe("desktop__browser_act（SIGLA-2250，规格 §5.1 / §7）", () => {
  const browserAct = (input: Record<string, unknown>) =>
    `[tool:desktop__browser_act@${JSON.stringify(input)}]`;

  it("H1 拦截：节点回 blocked_finance_site → 结果形状（reason / host / 文案）与固定出卡", async () => {
    const node = await online();
    respond(node, {
      status: "error",
      output: { error: "blocked_finance_site", reason: "finance", host: "app.hyperliquid.xyz" },
    });
    const botId = await createBot();

    const { thread } = await chat(
      botId,
      browserAct({ tabId: "9", action: { type: "click", ref: "3" } }),
    );
    const [part] = parts(thread, "desktop__browser_act");
    expect(part).toMatchObject({
      state: "output-available",
      input: { tabId: "9", action: { type: "click", ref: "3" } },
    });
    const output = part!["output"] as Record<string, unknown>;
    expect(output).toMatchObject({
      error: "blocked_finance_site",
      reason: "finance",
      host: "app.hyperliquid.xyz",
      message: expect.stringMatching(/read-only/i) as unknown as string,
      executionTarget: { kind: "desktop", nodeId: node.nodeId, name: "MacBook Pro" },
    });
    // 出卡：线程读模型从同一份结果里解出固定文案卡（卡上只有导航动作，无放宽）
    const cards = desktopCardsOf({
      id: "m",
      role: "assistant",
      parts: [{ ...part, type: "tool-desktop__browser_act" }],
    } as never);
    expect(cards).toEqual([
      {
        kind: "error",
        toolCallId: part!["toolCallId"],
        code: "blocked_finance_site",
        name: null,
        lastSeenAt: null,
      },
    ]);
    // 下发帧带动作类别与精确参数（DO 已落账并下发；执行器那一侧才是拦点）
    expect(node.lastDispatch?.action).toMatchObject({
      category: "browser_act",
      params: { tabId: "9", kind: "click", ref: "3", url: null, text: null },
      nodeId: node.nodeId,
    });
  });

  it("浏览器内部页：reason browser_internal 同样出卡；标签 / 截图各自回自己的输出形状", async () => {
    const node = await online();
    respond(node, {
      status: "error",
      output: { error: "blocked_finance_site", reason: "browser_internal", host: "chrome://" },
    });
    const botId = await createBot();
    const { thread } = await chat(
      botId,
      browserAct({ tabId: "10", action: { type: "press", key: "Enter" } }),
    );
    const [part] = parts(thread, "desktop__browser_act");
    expect(part!["output"]).toMatchObject({
      error: "blocked_finance_site",
      reason: "browser_internal",
      host: "chrome://",
    });
    expect(
      desktopCardsOf({
        id: "m",
        role: "assistant",
        parts: [{ ...part, type: "tool-desktop__browser_act" }],
      } as never),
    ).toMatchObject([{ kind: "error", code: "blocked_finance_site" }]);
  });

  it("标签列表与截图：DO 包成各自的输出（卡片标执行端）", async () => {
    const node = await online();
    let dispatchCount = 0;
    node.onDispatch((dispatch) => {
      dispatchCount += 1;
      node.send({ type: "confirmation_status", actionId: dispatch.actionId, state: "trusted" });
      node.send({
        type: "result",
        actionId: dispatch.actionId,
        status: "ok",
        output:
          dispatch.action["category"] === "browser_tabs"
            ? {
                tabs: [{ tabId: "3", url: "https://example.com/a", title: "A", active: true }],
              }
            : {
                tabId: "3",
                url: "https://example.com/a",
                title: "A",
                capturedAt: "2026-11-10T00:00:00.000Z",
                mediaType: "image/jpeg",
                data: "AAAA",
              },
      });
    });
    const botId = await createBot();
    const tabsResult = await chat(botId, "[tool:desktop__browser_tabs@{}]");
    const [tabsPart] = parts(tabsResult.thread, "desktop__browser_tabs");
    expect(tabsPart!["output"]).toMatchObject({
      tabs: [{ tabId: "3", url: "https://example.com/a", title: "A", active: true }],
    });

    const shotResult = await chat(botId, '[tool:desktop__browser_screenshot@{"tabId":"3"}]');
    const [shotPart] = parts(shotResult.thread, "desktop__browser_screenshot");
    expect(shotPart!["output"]).toMatchObject({
      snapshot: { tabId: "3", image: { mediaType: "image/jpeg", sizeBytes: 3 } },
      cards: [
        {
          kind: "desktop.browser",
          url: "https://example.com/a",
          tabId: "3",
          capturedAt: "2026-11-10T00:00:00.000Z",
        },
      ],
    });
    expect(dispatchCount).toBe(2);
  });
});

describe("desktop 文件三件（SIGLA-2254，规格 §3.1 / §5.2 / §5.3 / §7）", () => {
  const tool = (name: string, input: Record<string, unknown>) =>
    `[tool:${name}@${JSON.stringify(input)}]`;

  /** 假执行器：按动作类别回 helper 的 wire 形状（已信任，不弹确认）。 */
  function respondFiles(node: FakeDesktopNode): FakeDesktopDispatch[] {
    const seen: FakeDesktopDispatch[] = [];
    node.onDispatch((dispatch) => {
      seen.push(dispatch);
      node.send({ type: "confirmation_status", actionId: dispatch.actionId, state: "trusted" });
      const category = dispatch.action["category"];
      node.send({
        type: "result",
        actionId: dispatch.actionId,
        status: "ok",
        output:
          category === "list_files"
            ? {
                dir: "/Users/a/notes",
                entries: [
                  {
                    path: "/Users/a/notes/todo.md",
                    type: "file",
                    sizeBytes: 12,
                    mtime: "2026-11-10T00:00:00Z",
                  },
                  { path: "/Users/a/notes/old", type: "dir" },
                ],
                truncated: null,
              }
            : category === "read_file"
              ? {
                  path: "/Users/a/notes/todo.md",
                  firstLine: 1,
                  lines: ["- buy milk", "- ship it"],
                  totalLines: 2,
                  sizeBytes: 20,
                }
              : { path: "/Users/a/notes/todo.md", sizeBytes: 5, overwrote: true },
      });
    });
    return seen;
  }

  it("list / read / write：下发结构化动作，结果 nonce 包裹并带文件卡（标执行端）", async () => {
    const node = await online();
    const seen = respondFiles(node);
    const botId = await createBot();
    const target = { kind: "desktop", nodeId: node.nodeId, name: "MacBook Pro" };

    const listed = await chat(botId, tool("desktop__list_files", { dir: "~/notes", glob: "*.md" }));
    const [listPart] = parts(listed.thread, "desktop__list_files");
    expect(listPart!["output"]).toMatchObject({
      count: 2,
      content: expect.stringContaining(
        "file\t12\t2026-11-10T00:00:00Z\t/Users/a/notes/todo.md",
      ) as unknown as string,
      cards: [
        {
          kind: "desktop.file",
          op: "list",
          path: "/Users/a/notes",
          count: 2,
          executionTarget: target,
        },
      ],
    });
    expect(String((listPart!["output"] as Frame)["content"])).toMatch(/^<<<untrusted_content id="/);

    const read = await chat(
      botId,
      tool("desktop__read_file", { path: "~/notes/todo.md", offset: 1 }),
    );
    const [readPart] = parts(read.thread, "desktop__read_file");
    expect(readPart!["output"]).toMatchObject({
      offset: 1,
      totalLines: 2,
      content: expect.stringContaining("1\t- buy milk\n2\t- ship it") as unknown as string,
      cards: [{ kind: "desktop.file", op: "read", lines: { from: 1, count: 2, total: 2 } }],
    });

    const written = await chat(
      botId,
      tool("desktop__write_file", { path: "~/notes/todo.md", content: "hello" }),
    );
    const [writePart] = parts(written.thread, "desktop__write_file");
    expect(writePart!["output"]).toMatchObject({
      sizeBytes: 5,
      overwrote: true,
      cards: [
        {
          kind: "desktop.file",
          op: "write",
          sizeBytes: 5,
          overwrote: true,
          executionTarget: target,
        },
      ],
    });
    // 文件卡在线程读模型里出成 `file`
    expect(
      desktopCardsOf({
        id: "m",
        role: "assistant",
        parts: [{ ...writePart, type: "tool-desktop__write_file" }],
      } as never),
    ).toMatchObject([{ kind: "file", card: { op: "write", path: "/Users/a/notes/todo.md" } }]);

    // 精确参数（缺省写 null；写入带全文——确认窗看到的就是会写的那一份）
    expect(seen.map((dispatch) => dispatch.action)).toMatchObject([
      { category: "list_files", params: { dir: "~/notes", glob: "*.md" } },
      { category: "read_file", params: { path: "~/notes/todo.md", offset: "1", limit: null } },
      { category: "write_file", params: { path: "~/notes/todo.md", content: "hello" } },
    ]);
  });

  it("KV disabledCapabilities 含 files：回 capability_unavailable 不下发；浏览器照常", async () => {
    const node = await online();
    respond(node);
    await env.BOT_CONFIG.put("desktop", JSON.stringify({ v: 1, disabledCapabilities: ["files"] }));
    const botId = await createBot();

    const { thread } = await chat(botId, tool("desktop__read_file", { path: "/tmp/a" }));
    const [part] = parts(thread, "desktop__read_file");
    expect(part!["output"]).toMatchObject({ error: "capability_unavailable", capability: "files" });
    expect(node.lastDispatch).toBeNull();
    expect(
      desktopCardsOf({
        id: "m",
        role: "assistant",
        parts: [{ ...part, type: "tool-desktop__read_file" }],
      } as never),
    ).toMatchObject([{ kind: "error", code: "capability_unavailable" }]);

    const browser = await chat(botId, browserRead({ tabId: "3" }));
    expect(parts(browser.thread)[0]!["output"]).toMatchObject({ snapshot: { tabId: "3" } });
  });

  it("fail-closed：disabledCapabilities 坏值 = 四类全停", async () => {
    const node = await online();
    respond(node);
    await env.BOT_CONFIG.put("desktop", JSON.stringify({ v: 1, disabledCapabilities: "files" }));
    const botId = await createBot();
    const stopped = await chat(botId, tool("desktop__list_files", { dir: "~" }));
    expect(parts(stopped.thread, "desktop__list_files")[0]!["output"]).toMatchObject({
      error: "capability_unavailable",
      capability: "files",
    });

    expect(node.lastDispatch).toBeNull();
  });

  it("fail-closed：KV desktop 整体坏 = 急停（desktop_unavailable）", async () => {
    const node = await online();
    respond(node);
    await env.BOT_CONFIG.put("desktop", "{not json");
    const botId = await createBot();
    const paused = await chat(botId, tool("desktop__list_files", { dir: "~" }));
    expect(parts(paused.thread, "desktop__list_files")[0]!["output"]).toMatchObject({
      error: "desktop_unavailable",
    });
    expect(node.lastDispatch).toBeNull();
  });

  it("执行器金丝雀停用 files：节点回 capability_unavailable → 结果带 capability，出固定卡", async () => {
    const node = await online();
    respond(node, {
      confirmation: "trusted",
      status: "error",
      output: { error: "capability_unavailable", capability: "files", path: "/secret" },
    });
    const botId = await createBot();
    const { thread } = await chat(
      botId,
      tool("desktop__write_file", { path: "/tmp/a", content: "x" }),
    );
    const output = parts(thread, "desktop__write_file")[0]!["output"] as Frame;
    expect(output).toMatchObject({ error: "capability_unavailable", capability: "files" });
    // 白名单外字段（如路径）不进模型上下文
    expect(output).not.toHaveProperty("path");
  });

  it("H2：节点回 blocked_protected_path → 固定出卡", async () => {
    const node = await online();
    respond(node, {
      confirmation: "trusted",
      status: "error",
      output: { error: "blocked_protected_path" },
    });
    const botId = await createBot();
    const { thread } = await chat(
      botId,
      tool("desktop__read_file", { path: "~/Library/Application Support/Sigla/agent-keys.json" }),
    );
    const [part] = parts(thread, "desktop__read_file");
    expect(part!["output"]).toMatchObject({ error: "blocked_protected_path" });
    expect(
      desktopCardsOf({
        id: "m",
        role: "assistant",
        parts: [{ ...part, type: "tool-desktop__read_file" }],
      } as never),
    ).toMatchObject([{ kind: "error", code: "blocked_protected_path" }]);
  });
});
