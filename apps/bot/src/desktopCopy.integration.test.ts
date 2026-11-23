// `desktop__copy_to_computer`（SIGLA-2257，规格 `docs/bot/desktop-node.md` §3.1 / §5.3 / §8，ADR-0261 §3 / ADR-0266 §3）。
// 接缝 B + 云电脑替身：`FakeDesktopNode` 用真 WS 讲节点线协议（读文件 → 分片上行 → result），DO 把字节交给云电脑的上传落盘
// 入口（SIGLA-2204）。只断言外部可观察行为：线程里的 tool part 与卡片、云电脑工作区 / R2 暂存、机器有没有被唤醒。
import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { type EntitlementSnapshot } from "@sigla/agent-tooling";
import { DESKTOP_COPY_TO_COMPUTER_TOOL } from "@sigla/execution-target/server";
import { FAKE_DESKTOP_MIRROR, FakeDesktopNode } from "@sigla/execution-target/testing";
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

// 独立所有者（tests/fakeServer.js）：一条电脑会话接入 + 一条 web 会话聊天，免与其他文件共享云电脑 / DO 状态。
const DESKTOP: TestAccount = {
  token: "M".repeat(43),
  userId: "d7d7d7d7-d7d7-4d7d-8d7d-d7d7d7d7d7d7",
};
const WEB: TestAccount = { token: "N".repeat(43), userId: DESKTOP.userId };

const COMPUTER_ON: EntitlementSnapshot = {
  planKey: "free",
  accessUntil: null,
  version: 0,
  features: { "bot.computer": 1, "bot.platform_allowance_daily": 100000 },
};
const COMPUTER_OFF: EntitlementSnapshot = {
  ...COMPUTER_ON,
  features: { "bot.platform_allowance_daily": 100000 },
};

type Frame = Record<string, unknown>;

const fetchWorker = (request: Request) => exports.default.fetch(request);
const nodes: FakeDesktopNode[] = [];
let requestSequence = 0;

function fakeServer() {
  return env.SERVER as unknown as {
    setEntitlement(userId: string, entitlement: EntitlementSnapshot | null): Promise<void>;
  };
}

/** 云电脑替身（只在 vitest 配置的 miniflare bindings 里）。 */
function computerMachine(): Fetcher {
  return (env as unknown as { readonly COMPUTER_MACHINE: Fetcher }).COMPUTER_MACHINE;
}

async function scriptComputer(script: Record<string, unknown> = {}): Promise<void> {
  const response = await computerMachine().fetch(
    `http://computer-machine.test/control/${DESKTOP.userId}`,
    { method: "PUT", body: JSON.stringify(script) },
  );
  expect(response.status).toBe(204);
}

async function computerState(): Promise<{
  readonly running: boolean;
  readonly boots: number;
  readonly files: readonly string[];
}> {
  const response = await computerMachine().fetch(
    `http://computer-machine.test/control/${DESKTOP.userId}`,
  );
  return response.json();
}

async function resetComputer(): Promise<void> {
  await runInDurableObject(env.COMPUTER.getByName(DESKTOP.userId), async (_i, state) => {
    await state.storage.deleteAlarm();
    await state.storage.deleteAll();
  });
  const prefix = `upload-staging/${DESKTOP.userId}/`;
  let cursor: string | undefined;
  do {
    const listed = await env.COMPUTER_WORKSPACE.list({
      prefix,
      ...(cursor === undefined ? {} : { cursor }),
    });
    await Promise.all(listed.objects.map((object) => env.COMPUTER_WORKSPACE.delete(object.key)));
    cursor = listed.truncated ? listed.cursor : undefined;
  } while (cursor !== undefined);
}

async function stagedCount(): Promise<number> {
  const listed = await env.COMPUTER_WORKSPACE.list({
    prefix: `upload-staging/${DESKTOP.userId}/`,
  });
  return listed.objects.length;
}

async function online(name = "MacBook Pro"): Promise<FakeDesktopNode> {
  const node = await FakeDesktopNode.pair({
    fetch: fetchWorker,
    origin: ORIGIN,
    sessionToken: DESKTOP.token,
    name,
  });
  nodes.push(node);
  // 已信任：本票只测复制落盘，确认链路归 SIGLA-2253。
  expect(await node.connect({ mirror: { ...FAKE_DESKTOP_MIRROR, trusted: true } })).toBe(101);
  return node;
}

async function createBot(): Promise<string> {
  const created = await callAs(WEB, "/bots", { method: "POST", body: { name: "Quant" } });
  expect(created.status).toBe(201);
  const { botId } = (await created.json<{ bot: { botId: string } }>()).bot;
  await preloadDeferredTools(ownerStubOf(WEB), botId);
  return botId;
}

const tool = (name: string, input: Record<string, unknown>) =>
  `[tool:${name}@${JSON.stringify(input)}]`;
const exec = (input: Record<string, unknown>) => tool("computer__exec", input);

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
    30_000,
    25,
  );
  const thread = mergedThread(frames);
  await waitFor(() => (thread.at(-1)?.["role"] ?? "") === "assistant", 10_000, 25);
  const reply = (mergedThread(frames).at(-1)?.["parts"] as Frame[] | undefined)
    ?.flatMap((part) => (part["type"] === "text" ? [String(part["text"])] : []))
    .join("");
  ws.close(1000);
  return { frames, thread: mergedThread(frames), reply: reply ?? "" };
}

function parts(thread: Frame[], name = DESKTOP_COPY_TO_COMPUTER_TOOL): Frame[] {
  const type = `tool-${name}`;
  return thread
    .flatMap((message) => (message["parts"] as Frame[] | undefined) ?? [])
    .filter((part) => part["type"] === type);
}

/** 假执行器：收到复制动作就按真执行器的顺序回「信任放行 + 分片 + result」。 */
function respondCopy(node: FakeDesktopNode, bytes: Uint8Array): void {
  node.onDispatch((dispatch) => {
    node.send({ type: "confirmation_status", actionId: dispatch.actionId, state: "trusted" });
    node.sendCopyChunks(dispatch.actionId, bytes);
    node.send({
      type: "result",
      actionId: dispatch.actionId,
      status: "ok",
      output: { path: "/Users/a/trades.csv", sizeBytes: bytes.byteLength },
    });
  });
}

async function until(probe: () => Promise<boolean>): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (await probe()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("timed out waiting for the computer");
}

async function standby(botId: string): Promise<void> {
  await env.BOT_CONFIG.put("computer", JSON.stringify({ v: 1, idleStandbySec: 1 }));
  await chat(botId, exec({ command: "true" }));
  await until(async () => {
    const state = await computerState();
    return !state.running && state.boots > 0;
  });
}

beforeAll(installKek);
beforeEach(async () => {
  await env.BOT_CONFIG.put("paused", JSON.stringify({ v: 1, paused: false }));
  await env.BOT_CONFIG.delete("desktop");
  await env.BOT_CONFIG.delete("computer");
  await fakeServer().setEntitlement(DESKTOP.userId, COMPUTER_ON);
  await resetComputer();
  await scriptComputer();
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

describe("desktop__copy_to_computer（SIGLA-2257，规格 §3.1 / §5.3）", () => {
  const text = "a,b\n1,2\n";

  it("运行中：字节经节点 WS 分片落到 /workspace/uploads/，重名加序号；文件卡带云电脑路径", async () => {
    const node = await online();
    const bytes = new TextEncoder().encode(text);
    respondCopy(node, bytes);
    const botId = await createBot();
    await chat(botId, exec({ command: "true" }));
    expect((await computerState()).running).toBe(true);

    const first = await chat(botId, tool(DESKTOP_COPY_TO_COMPUTER_TOOL, { path: "~/trades.csv" }));
    const [part] = parts(first.thread);
    expect(part).toMatchObject({ state: "output-available" });
    const output = part!["output"] as Record<string, unknown>;
    expect(output["computerPath"]).toContain("/workspace/uploads/trades.csv");
    expect(output["sizeBytes"]).toBe(bytes.byteLength);
    expect(output["cards"]).toEqual([
      {
        kind: "desktop.file",
        op: "copy",
        path: "/Users/a/trades.csv",
        computerPath: "/workspace/uploads/trades.csv",
        sizeBytes: bytes.byteLength,
        executionTarget: { kind: "desktop", nodeId: node.nodeId, name: "MacBook Pro" },
      },
    ]);
    // 结构化动作：只有源路径（与执行器复验逐字节一致）
    expect(node.frames.filter((frame) => frame.type === "dispatch").at(-1)).toMatchObject({
      action: { category: "copy_to_computer", params: { path: "~/trades.csv" } },
    });

    const second = await chat(botId, tool(DESKTOP_COPY_TO_COMPUTER_TOOL, { path: "~/trades.csv" }));
    const [again] = parts(second.thread).slice(-1);
    expect((again!["output"] as Record<string, unknown>)["computerPath"]).toContain(
      "/workspace/uploads/trades-1.csv",
    );
    expect((await computerState()).files).toEqual(
      expect.arrayContaining(["/workspace/uploads/trades.csv", "/workspace/uploads/trades-1.csv"]),
    );
    expect(await stagedCount()).toBe(0);
  });

  it("待机：先暂存 R2、不唤醒机器；下一次 computer__* 唤醒后落盘，内容一字不差", async () => {
    const node = await online();
    const bytes = new TextEncoder().encode(text);
    respondCopy(node, bytes);
    const botId = await createBot();
    await standby(botId);
    const before = await computerState();
    expect(before.running).toBe(false);

    await chat(botId, tool(DESKTOP_COPY_TO_COMPUTER_TOOL, { path: "~/trades.csv" }));
    expect(await computerState()).toMatchObject({ running: false, boots: before.boots });
    expect(await stagedCount()).toBe(1);
    expect((await computerState()).files).not.toContain("/workspace/uploads/trades.csv");

    // 下一次 cloud computer 调用：唤醒 → 先落盘 → 再执行（换一个 bot 唤醒，同一工作区共用）。
    const { thread } = await chat(
      await createBot(),
      tool("computer__read_file", { path: "/workspace/uploads/trades.csv" }),
    );
    const [read] = parts(thread, "computer__read_file");
    expect(String((read!["output"] as Record<string, unknown>)["content"])).toContain("a,b");
    expect((await computerState()).files).toEqual(
      expect.arrayContaining(["/workspace/uploads/trades.csv"]),
    );
    expect(await stagedCount()).toBe(0);
  });

  it("无 bot.computer 权益：工具不可见、臆造的调用不执行（不下发、不读文件）", async () => {
    const node = await online();
    respondCopy(node, new TextEncoder().encode(text));
    await fakeServer().setEntitlement(DESKTOP.userId, COMPUTER_OFF);

    const tools = await chat(await createBot(), "[tools]");
    expect(tools.reply).toContain("desktop__read_file");
    expect(tools.reply).not.toContain(DESKTOP_COPY_TO_COMPUTER_TOOL);

    const { thread } = await chat(
      await createBot(),
      tool(DESKTOP_COPY_TO_COMPUTER_TOOL, { path: "~/trades.csv" }),
    );
    expect(parts(thread).filter((part) => part["state"] === "output-available")).toEqual([]);
    expect(node.lastDispatch).toBeNull();
    expect(await stagedCount()).toBe(0);
  });

  it("超过云电脑上传上限（KV 调小到 1 MB）：file_too_large，什么都不落盘", async () => {
    const node = await online();
    respondCopy(node, new Uint8Array(1024 * 1024 + 8).fill(65));
    await env.BOT_CONFIG.put("computer", JSON.stringify({ v: 1, artifactMaxMb: 1 }));
    const botId = await createBot();
    await chat(botId, exec({ command: "true" }));

    const { thread } = await chat(
      botId,
      tool(DESKTOP_COPY_TO_COMPUTER_TOOL, { path: "~/big.bin" }),
    );
    const [part] = parts(thread);
    expect(part!["output"]).toMatchObject({
      error: "file_too_large",
      sizeBytes: 1024 * 1024 + 8,
      limitBytes: 1024 * 1024,
    });
    expect((await computerState()).files).toEqual([]);
    expect(await stagedCount()).toBe(0);
  });

  it("复制只在 files 能力下：KV 停用 files 回 capability_unavailable，不下发", async () => {
    const node = await online();
    respondCopy(node, new TextEncoder().encode(text));
    await env.BOT_CONFIG.put("desktop", JSON.stringify({ v: 1, disabledCapabilities: ["files"] }));
    const botId = await createBot();
    const { thread } = await chat(
      botId,
      tool(DESKTOP_COPY_TO_COMPUTER_TOOL, { path: "~/trades.csv" }),
    );
    expect(parts(thread)[0]!["output"]).toMatchObject({
      error: "capability_unavailable",
      capability: "files",
    });
    expect(node.lastDispatch).toBeNull();
  });
});
