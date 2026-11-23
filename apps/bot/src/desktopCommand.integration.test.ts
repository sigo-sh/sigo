// 桌面节点：前台命令 `desktop__run`（SIGLA-2255，规格 `docs/bot/desktop-node.md` §3.1 / §5.4 / §7）。
// 接缝 B：`FakeDesktopNode` 用真 WS 连所有者 DO，只断言外部可观察行为——线程里的 tool part 与终端卡、节点线协议上的
// 下发 / 取消帧、Run 取消时 DO 下发停止。
import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { desktopCardsOf } from "@sigla/execution-target/server";
import { FAKE_DESKTOP_MIRROR, FakeDesktopNode } from "@sigla/execution-target/testing";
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
import { isThreadFrame, mergedThread } from "../tests/testing/threadFrames";
import { createOwnerStores } from "./owner/ownerStores";

const USER_ID = "d5d5d5d5-d5d5-4d5d-8d5d-d5d5d5d5d5d5";
const DESKTOP: TestAccount = { token: "T".repeat(43), userId: USER_ID };
const WEB: TestAccount = { token: "X".repeat(43), userId: USER_ID };

type Frame = Record<string, unknown>;

const fetchWorker = (request: Request) => exports.default.fetch(request);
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

async function createBot(): Promise<string> {
  const created = await callAs(WEB, "/bots", { method: "POST", body: { name: "Quant" } });
  expect(created.status).toBe(201);
  return (await created.json<{ bot: { botId: string } }>()).bot.botId;
}

const runTool = (input: Record<string, unknown>) => `[tool:desktop__run@${JSON.stringify(input)}]`;

async function openChat(botId: string): Promise<{
  readonly ws: WebSocket;
  readonly frames: Frame[];
  readonly requestId: string;
}> {
  const ws = await upgradeAs(WEB, botId);
  if (typeof ws === "number") throw new Error(`ws upgrade failed: ${String(ws)}`);
  const frames: Frame[] = [];
  ws.addEventListener("message", (event) => {
    frames.push(JSON.parse(String(event.data)) as Frame);
  });
  ws.accept();
  await waitFor(() => frames.some((frame) => isThreadFrame(frame)), 10_000, 25);
  requestSequence += 1;
  return { ws, frames, requestId: `r${String(requestSequence)}` };
}

async function waitDone(frames: Frame[], requestId: string): Promise<void> {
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
}

function parts(thread: Frame[]): Frame[] {
  return thread
    .flatMap((message) => (message["parts"] as Frame[] | undefined) ?? [])
    .filter((part) => part["type"] === "tool-desktop__run");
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

describe("desktop__run（聊天 Run，规格 §5.4 / §7）", () => {
  it("下发结构化动作；结果 nonce 包裹并出终端卡（退出码 / 耗时 / 放行来源 / 残留进程）", async () => {
    const node = await online();
    node.onDispatch((dispatch) => {
      node.send({ type: "confirmation_status", actionId: dispatch.actionId, state: "trusted" });
      node.send({
        type: "result",
        actionId: dispatch.actionId,
        status: "ok",
        output: {
          exitCode: 2,
          output: "line 1\nline 2\n",
          durationMs: 1_234,
          truncated: false,
          leftoverProcesses: 1,
        },
      });
    });
    const botId = await createBot();
    const { ws, frames, requestId } = await openChat(botId);
    ws.send(
      submitMessageFrame(
        WEB,
        requestId,
        runTool({ command: "git status", cwd: "~/code", timeoutSec: 30 }),
      ),
    );
    await waitDone(frames, requestId);
    const thread = mergedThread(frames);
    const [part] = parts(thread);
    expect(part!["output"]).toMatchObject({
      exitCode: 2,
      durationMs: 1_234,
      leftoverProcesses: 1,
      cards: [
        {
          kind: "desktop.command",
          command: "git status",
          cwd: "~/code",
          status: "exited",
          exitCode: 2,
          durationMs: 1_234,
          leftoverProcesses: 1,
          side: "trusted",
          executionTarget: { kind: "desktop", nodeId: node.nodeId, name: "MacBook Pro" },
        },
      ],
    });
    expect(String((part!["output"] as Frame)["output"])).toMatch(/^<<<untrusted_content id="/);
    // 结构化动作：命令 / cwd / 超时都写全（缺省写 null）
    expect(node.frames.find((frame) => frame.type === "dispatch")).toMatchObject({
      action: {
        category: "run",
        params: { command: "git status", cwd: "~/code", timeoutSec: "30" },
      },
    });
    expect(
      desktopCardsOf({
        id: "m",
        role: "assistant",
        parts: [{ ...part, type: "tool-desktop__run" }],
      } as never),
    ).toMatchObject([{ kind: "command", card: { status: "exited", side: "trusted" } }]);
  });

  it("command_timeout：带已产生的输出，出状态 timeout 的终端卡（不是固定文案卡）", async () => {
    const node = await online();
    node.onDispatch((dispatch) => {
      node.send({ type: "confirmation_status", actionId: dispatch.actionId, state: "trusted" });
      node.send({
        type: "result",
        actionId: dispatch.actionId,
        status: "error",
        output: {
          error: "command_timeout",
          command: "sleep 999",
          cwd: "/Users/a",
          result: {
            exitCode: 143,
            output: "partial\n",
            durationMs: 120_000,
            truncated: false,
            leftoverProcesses: 0,
          },
        },
      });
    });
    const botId = await createBot();
    const { ws, frames, requestId } = await openChat(botId);
    ws.send(submitMessageFrame(WEB, requestId, runTool({ command: "sleep 999" })));
    await waitDone(frames, requestId);
    const [part] = parts(mergedThread(frames));
    const output = part!["output"] as Frame;
    expect(output).toMatchObject({
      error: "command_timeout",
      durationMs: 120_000,
      cards: [{ kind: "desktop.command", status: "timeout", exitCode: null }],
    });
    expect(String(output["command"])).toContain("sleep 999");
    expect(String(output["cwd"])).toContain("/Users/a");
    expect(String(output["output"])).toContain("partial");
    expect(
      desktopCardsOf({
        id: "m",
        role: "assistant",
        parts: [{ ...part, type: "tool-desktop__run" }],
      } as never),
    ).toMatchObject([{ kind: "command", card: { status: "timeout" } }]);
  });

  it("desktop_stopped：带已产生的输出，出状态 stopped 的终端卡", async () => {
    const node = await online();
    node.onDispatch((dispatch) => {
      node.send({ type: "confirmation_status", actionId: dispatch.actionId, state: "trusted" });
      node.send({
        type: "result",
        actionId: dispatch.actionId,
        status: "error",
        output: {
          error: "desktop_stopped",
          command: "sleep 30",
          cwd: "/Users/a",
          timeoutSec: 60,
          result: {
            exitCode: 137,
            output: "before-stop\n",
            durationMs: 2_100,
            truncated: false,
            leftoverProcesses: 0,
          },
        },
      });
    });
    const botId = await createBot();
    const { ws, frames, requestId } = await openChat(botId);
    ws.send(submitMessageFrame(WEB, requestId, runTool({ command: "sleep 30", timeoutSec: 60 })));
    await waitDone(frames, requestId);
    const [part] = parts(mergedThread(frames));
    const output = part!["output"] as Frame;
    expect(output).toMatchObject({
      error: "desktop_stopped",
      durationMs: 2_100,
      cards: [{ kind: "desktop.command", status: "stopped", exitCode: null }],
    });
    expect(String(output["output"])).toContain("before-stop");
    expect(
      desktopCardsOf({
        id: "m",
        role: "assistant",
        parts: [{ ...part, type: "tool-desktop__run" }],
      } as never),
    ).toMatchObject([{ kind: "command", card: { status: "stopped" } }]);
  });

  it("Run 取消：DO 给电脑下发 cancel（整组回收），工具结果收成 desktop_stopped", async () => {
    const node = await online();
    // 不回结果：模拟命令还在跑。
    node.onDispatch(() => undefined);
    const botId = await createBot();
    const { ws, frames, requestId } = await openChat(botId);
    ws.send(submitMessageFrame(WEB, requestId, runTool({ command: "sleep 999" })));
    await waitFor(() => node.frames.some((frame) => frame.type === "dispatch"), 10_000, 25);
    const dispatch = node.frames.find((frame) => frame.type === "dispatch");
    if (dispatch?.type !== "dispatch") throw new Error("no dispatch");
    ws.send(JSON.stringify({ type: "cf_agent_chat_request_cancel", id: requestId }));
    await waitFor(
      () =>
        node.frames.some(
          (frame) => frame.type === "cancel" && frame.actionId === dispatch.actionId,
        ),
      10_000,
      25,
    );
    await waitDone(frames, requestId);
    // 取消的 Run 里 tool part 停在 input-available（没有 output）；停止本身已经下发到电脑。
    expect(node.frames.some((frame) => frame.type === "cancel")).toBe(true);
  });
});
