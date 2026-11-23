// 桌面节点：后台命令（SIGLA-2256，规格 `docs/bot/desktop-node.md` §5.4.1，ADR-0277）。
// 接缝 B：`FakeDesktopNode` 用真 WS 连所有者 DO，只断言外部可观察行为——线程里的 tool part 与后台命令卡、DO 镜像（`GET
// /desktop-nodes`）、节点线协议上的下发 / 回执 / 停止帧、`command_finished` 唤起的 `desktop_command` Run 与推送意图。
import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { AgentRuntime } from "@sigla/bot/server";
import { FAKE_DESKTOP_MIRROR, FakeDesktopNode } from "@sigla/execution-target/testing";
import { fakeApiKey } from "@sigla/model-access/testing";
import type { BotPushIntent } from "@sigla/notifications/contract";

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
import { kernelOf } from "../tests/testing/ownerKernel";
import { isThreadFrame, mergedThread } from "../tests/testing/threadFrames";

const USER_ID = "d6d6d6d6-d6d6-4d6d-8d6d-d6d6d6d6d6d6";
const DESKTOP: TestAccount = { token: "K".repeat(43), userId: USER_ID };
const WEB: TestAccount = { token: "L".repeat(43), userId: USER_ID };

type Frame = Record<string, unknown>;

const fetchWorker = (request: Request) => exports.default.fetch(request);
/**
 * 命令时刻相对「现在」取（真时钟）：镜像只回 24 h 内的命令（`DESKTOP_BACKGROUND_RETENTION_MS`），写死日期过一天就被筛掉。
 * 基准取 7 h 前，最晚的那条（+6 h）也已经过去。
 */
const BASE_MS = Date.now() - 7 * 60 * 60_000;
const at = (minutes: number) => new Date(BASE_MS + minutes * 60_000).toISOString();
const nodes: FakeDesktopNode[] = [];
let requestSequence = 0;

async function online(): Promise<FakeDesktopNode> {
  const node = await FakeDesktopNode.pair({
    fetch: fetchWorker,
    origin: ORIGIN,
    sessionToken: DESKTOP.token,
    name: "MacBook Pro",
  });
  nodes.push(node);
  expect(await node.connect({ mirror: FAKE_DESKTOP_MIRROR })).toBe(101);
  return node;
}

async function createBot(name = "Quant"): Promise<string> {
  const created = await callAs(WEB, "/bots", { method: "POST", body: { name } });
  expect(created.status).toBe(201);
  const { botId } = (await created.json<{ bot: { botId: string } }>()).bot;
  await preloadDeferredTools(ownerStubOf(WEB), botId);
  return botId;
}

const tool = (name: string, input: Record<string, unknown>) =>
  `[tool:${name}@${JSON.stringify(input)}]`;

async function say(botId: string, text: string): Promise<Frame[]> {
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
  ws.close();
  return mergedThread(frames);
}

function toolParts(thread: Frame[], name: string): Frame[] {
  return thread
    .flatMap((message) => (message["parts"] as Frame[] | undefined) ?? [])
    .filter((part) => part["type"] === `tool-${name}`);
}

/** 节点替身：后台启动直接已信任放行并回 id；读 / 停 / 列按脚本回。 */
function scriptNode(node: FakeDesktopNode, commandId = "cmd-1"): void {
  node.onDispatch((dispatch) => {
    node.send({ type: "confirmation_status", actionId: dispatch.actionId, state: "trusted" });
    const category = dispatch.action["category"];
    node.send({
      type: "result",
      actionId: dispatch.actionId,
      status: "ok",
      output:
        category === "run"
          ? { commandId, startedAt: at(0) }
          : category === "command_output"
            ? {
                commandId,
                state: "exited",
                exitCode: 0,
                output: "all tests passed\n",
                nextCursor: 17,
                skippedBytes: 0,
              }
            : { commands: [] },
    });
  });
}

async function runsOf(): Promise<{ source: string; run_id: string }[]> {
  return runInDurableObject(ownerStubOf(WEB), (_i, state) =>
    state.storage.sql
      .exec<{ source: string; run_id: string }>(
        "SELECT source, run_id FROM bot_runs ORDER BY started_at",
      )
      .toArray(),
  );
}

/** 唤起 Run 的输入消息正文（给模型看的提示）：`desktop_command` 来源 Run 的第一条消息。 */
async function wakePrompt(): Promise<string> {
  return runInDurableObject(ownerStubOf(WEB), async (instance, state) => {
    const row = state.storage.sql
      .exec<{ bot_id: string; first_message_id: string | null }>(
        "SELECT bot_id, first_message_id FROM bot_runs WHERE source = 'desktop_command' LIMIT 1",
      )
      .toArray()[0];
    if (row === undefined) return "";
    const { runtime } = kernelOf(instance) as unknown as { runtime: AgentRuntime };
    const thread = await runtime.thread(row.bot_id);
    return thread.messages.find((message) => message.id === row.first_message_id)?.text ?? "";
  });
}

async function mirrorOf(): Promise<Frame[]> {
  const response = await callAs(WEB, "/desktop-nodes");
  const body = await response.json<{ nodes: { commands: Frame[] }[] }>();
  return body.nodes.flatMap((node) => node.commands);
}

async function intents(match: (intent: BotPushIntent) => boolean): Promise<BotPushIntent[]> {
  const server = env.SERVER as unknown as { pushedIntents(): Promise<BotPushIntent[]> };
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const found = (await server.pushedIntents()).filter(
      (intent) => intent.userId === USER_ID && match(intent),
    );
    if (found.length > 0) return found;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return [];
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
    state.storage.sql.exec("DELETE FROM xt_desktop_commands");
    state.storage.sql.exec("DELETE FROM xt_desktop_nodes");
    state.storage.sql.exec("UPDATE bot_owner SET status = 'active'");
  });
});

describe("后台命令（规格 §5.4.1，ADR-0277）", () => {
  it("启动：下发带 background 与 botId，立即回 id + 后台命令卡；DO 镜像记 running（只存摘要不存输出）", async () => {
    const node = await online();
    scriptNode(node);
    const botId = await createBot();
    const thread = await say(
      botId,
      tool("desktop__run", { command: "claude -p 'fix the failing tests'", background: true }),
    );
    expect(node.lastDispatch?.action).toMatchObject({
      category: "run",
      params: {
        command: "claude -p 'fix the failing tests'",
        timeoutSec: null,
        background: "true",
      },
    });
    expect(node.frames.find((frame) => frame.type === "dispatch")).toMatchObject({ botId });
    const [part] = toolParts(thread, "desktop__run");
    expect(part!["output"]).toMatchObject({
      background: true,
      commandId: "cmd-1",
      startedAt: at(0),
      cards: [
        {
          kind: "desktop.background",
          commandId: "cmd-1",
          command: "claude -p 'fix the failing tests'",
          side: "trusted",
          executionTarget: { kind: "desktop", name: "MacBook Pro" },
        },
      ],
    });
    expect(await mirrorOf()).toEqual([
      {
        commandId: "cmd-1",
        botId,
        summary: "claude -p 'fix the failing tests'",
        startedAt: at(0),
        state: "running",
        exitCode: null,
        killedReason: null,
        endedAt: null,
      },
    ]);
  });

  it("command_finished：回执 + 记终态 + 以 desktop_command 唤起启动它的 bot 一次（重复补交不再唤起）、推送一条", async () => {
    const node = await online();
    scriptNode(node);
    const botId = await createBot();
    await say(botId, tool("desktop__run", { command: "codex exec 'refactor'", background: true }));
    const finished = {
      type: "command_finished" as const,
      commandId: "cmd-1",
      state: "exited" as const,
      exitCode: 0,
      endedAt: at(30),
    };
    node.send(finished);
    await node.waitFrame(
      (frame) => frame.type === "command_finished_ack" && frame.commandId === "cmd-1",
    );
    await waitFor(
      async () => (await runsOf()).some((run) => run.source === "desktop_command"),
      20_000,
      50,
    );
    // 离线补交同一条：照样回执，但不再唤起。
    node.send(finished);
    await waitFor(
      () =>
        node.frames.filter(
          (frame) => frame.type === "command_finished_ack" && frame.commandId === "cmd-1",
        ).length === 2,
      5_000,
      25,
    );
    await new Promise((resolve) => setTimeout(resolve, 300));
    const runs = await runsOf();
    expect(runs.map((run) => run.source)).toEqual(["user", "desktop_command"]);
    expect(await mirrorOf()).toEqual([
      expect.objectContaining({
        commandId: "cmd-1",
        state: "exited",
        exitCode: 0,
        endedAt: at(30),
      }),
    ]);
    const [push] = await intents((intent) => intent.template.key === "desktop_command_finished");
    expect(push).toMatchObject({
      thread: { botId, botName: "Quant" },
      template: { key: "desktop_command_finished", state: "exited" },
    });
    // 线程里唤起的输入消息按非用户来源投影（哪条命令、什么终态）。
    const wakeRunId = runs[1]!.run_id;
    const wake = await runInDurableObject(ownerStubOf(WEB), (_i, state) =>
      state.storage.sql
        .exec<{ wake_run_id: string }>("SELECT wake_run_id FROM xt_desktop_commands")
        .toArray(),
    );
    expect(wake).toEqual([{ wake_run_id: wakeRunId }]);
  });

  it("所有者非活跃：不唤起、不推送，只把镜像置终态", async () => {
    const node = await online();
    scriptNode(node);
    const botId = await createBot();
    await say(botId, tool("desktop__run", { command: "sleep 100", background: true }));
    await runInDurableObject(ownerStubOf(WEB), (_i, state) => {
      state.storage.sql.exec("UPDATE bot_owner SET status = 'dormant'");
    });
    node.send({
      type: "command_finished",
      commandId: "cmd-1",
      state: "killed",
      killedReason: "max_duration",
      endedAt: at(360),
    });
    await node.waitFrame((frame) => frame.type === "command_finished_ack");
    await waitFor(
      async () => (await mirrorOf()).some((command) => command["state"] === "killed"),
      5_000,
      50,
    );
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect((await runsOf()).map((run) => run.source)).toEqual(["user"]);
    expect(await mirrorOf()).toEqual([
      expect.objectContaining({ state: "killed", killedReason: "max_duration" }),
    ]);
  });

  it("归属：别的 bot 读 / 停这条 → command_not_found，不下发到电脑；本 bot 读输出照常（不确认）", async () => {
    const node = await online();
    scriptNode(node);
    const owner = await createBot("Quant");
    await say(owner, tool("desktop__run", { command: "claude -p hi", background: true }));
    const other = await createBot("Scout");
    const dispatched = node.frames.filter((frame) => frame.type === "dispatch").length;
    const foreign = await say(
      other,
      tool("desktop__command_output", { commandId: "cmd-1" }) +
        tool("desktop__command_stop", { commandId: "cmd-1" }),
    );
    expect(toolParts(foreign, "desktop__command_output")[0]!["output"]).toMatchObject({
      error: "command_not_found",
    });
    expect(toolParts(foreign, "desktop__command_stop")[0]!["output"]).toMatchObject({
      error: "command_not_found",
    });
    expect(node.frames.filter((frame) => frame.type === "dispatch")).toHaveLength(dispatched);
    const mine = await say(owner, tool("desktop__command_output", { commandId: "cmd-1" }));
    expect(toolParts(mine, "desktop__command_output")[0]!["output"]).toMatchObject({
      commandId: "cmd-1",
      state: "exited",
      exitCode: 0,
      nextCursor: 17,
    });
    expect(node.lastDispatch?.action).toMatchObject({
      category: "command_output",
      params: { commandId: "cmd-1", cursor: null },
    });
  });

  it("三端停一条：POST …/commands/:id/stop 下发 command_stop（收紧）；已结束 / 不存在 → 404", async () => {
    const node = await online();
    scriptNode(node);
    const botId = await createBot();
    await say(botId, tool("desktop__run", { command: "sleep 100", background: true }));
    const stop = await callAs(WEB, `/desktop-nodes/${node.nodeId}/commands/cmd-1/stop`, {
      method: "POST",
    });
    expect(stop.status).toBe(202);
    await node.waitFrame((frame) => frame.type === "command_stop" && frame.commandId === "cmd-1");
    const missing = await callAs(WEB, `/desktop-nodes/${node.nodeId}/commands/nope/stop`, {
      method: "POST",
    });
    expect(missing.status).toBe(404);
  });

  it("每台在跑满 3 条：第 4 条当场 desktop_busy { reason: background_limit }，不下发", async () => {
    const node = await online();
    let sequence = 0;
    node.onDispatch((dispatch) => {
      sequence += 1;
      node.send({ type: "confirmation_status", actionId: dispatch.actionId, state: "trusted" });
      node.send({
        type: "result",
        actionId: dispatch.actionId,
        status: "ok",
        output: { commandId: `cmd-${String(sequence)}`, startedAt: at(0) },
      });
    });
    const botId = await createBot();
    const start = tool("desktop__run", { command: "sleep 100", background: true });
    await say(botId, start + start + start);
    const thread = await say(botId, start);
    const parts = toolParts(thread, "desktop__run");
    expect(parts.at(-1)!["output"]).toMatchObject({
      error: "desktop_busy",
      reason: "background_limit",
    });
    expect(node.frames.filter((frame) => frame.type === "dispatch")).toHaveLength(3);
  });

  it("启动结果丢了：hello 带的在跑清单与带归属的 command_finished 都能补镜像行，照常唤起", async () => {
    const node = await online();
    const botId = await createBot();
    node.send({
      type: "hello",
      appVersion: "1.0.0",
      mirror: FAKE_DESKTOP_MIRROR,
      inflight: [],
      background: [
        {
          commandId: "orphan-1",
          botId,
          summary: "codex exec 'x'",
          startedAt: at(0),
        },
      ],
    });
    await waitFor(
      async () => (await mirrorOf()).some((command) => command["commandId"] === "orphan-1"),
      5_000,
      50,
    );
    node.send({
      type: "command_finished",
      commandId: "orphan-2",
      state: "exited",
      exitCode: 0,
      endedAt: at(10),
      command: {
        commandId: "orphan-2",
        botId,
        summary: "sleep 1",
        startedAt: at(9),
      },
    });
    await waitFor(
      async () => (await runsOf()).some((run) => run.source === "desktop_command"),
      20_000,
      50,
    );
    expect(await mirrorOf()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ commandId: "orphan-1", state: "running", botId }),
        expect.objectContaining({ commandId: "orphan-2", state: "exited", botId }),
      ]),
    );
  });

  it("远程关开关：在跑的后台命令当场置 killed（disabled）并唤起 bot 一次（提示带原因、输出不可得）；之后执行器补交不再唤起", async () => {
    const node = await online();
    scriptNode(node);
    const botId = await createBot();
    await say(botId, tool("desktop__run", { command: "sleep 100", background: true }));
    const disabled = await callAs(WEB, `/desktop-nodes/${node.nodeId}/disable`, { method: "POST" });
    expect(disabled.status).toBe(204);
    expect(await mirrorOf()).toEqual([
      expect.objectContaining({ commandId: "cmd-1", state: "killed", killedReason: "disabled" }),
    ]);
    await waitFor(
      async () => (await runsOf()).some((run) => run.source === "desktop_command"),
      20_000,
      50,
    );
    expect(await wakePrompt()).toMatch(/turned off remotely.*output is not available/s);
    const [push] = await intents(
      (intent) =>
        intent.template.key === "desktop_command_finished" && intent.thread?.botId === botId,
    );
    expect(push).toMatchObject({ template: { key: "desktop_command_finished", state: "killed" } });
    expect((await runsOf()).map((run) => run.source)).toEqual(["user", "desktop_command"]);
  });

  it("电脑被移除：在跑的后台命令置 killed（removed）并唤起 bot 一次，提示带原因与电脑名、输出不可得", async () => {
    const node = await online();
    scriptNode(node);
    const botId = await createBot();
    await say(botId, tool("desktop__run", { command: "sleep 100", background: true }));
    const removed = await callAs(WEB, `/desktop-nodes/${node.nodeId}`, { method: "DELETE" });
    expect(removed.status).toBe(204);
    await waitFor(
      async () => (await runsOf()).some((run) => run.source === "desktop_command"),
      20_000,
      50,
    );
    const prompt = await wakePrompt();
    expect(prompt).toContain('"MacBook Pro"');
    expect(prompt).toMatch(/removed from Sigla.*output is not available/s);
    expect(prompt).toContain("do not call desktop__command_output");
    expect(botId).toBeTruthy();
  });

  it("有多台电脑：读输出不传 node 也按镜像定电脑，不回 node_ambiguous", async () => {
    const first = await online();
    scriptNode(first);
    const second = await FakeDesktopNode.pair({
      fetch: fetchWorker,
      origin: ORIGIN,
      sessionToken: DESKTOP.token,
      name: "Mac mini",
    });
    nodes.push(second);
    expect(await second.connect({ mirror: FAKE_DESKTOP_MIRROR })).toBe(101);
    const botId = await createBot();
    await say(
      botId,
      tool("desktop__run", { command: "claude -p hi", background: true, node: "MacBook Pro" }),
    );
    const thread = await say(botId, tool("desktop__command_output", { commandId: "cmd-1" }));
    expect(toolParts(thread, "desktop__command_output").at(-1)!["output"]).toMatchObject({
      commandId: "cmd-1",
      state: "exited",
    });
  });
});
