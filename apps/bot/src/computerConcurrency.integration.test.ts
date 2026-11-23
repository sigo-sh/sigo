// 云电脑并发上限与 Stop（SIGLA-2205，ADR-0254 §5 / ADR-0259 §6）：同一所有者在跑的 `computer__*` 至多 4 条（KV 可调），
// 第 5 条立即回 `computer_busy`、不排队；Run 结束 / 取消即杀掉它起的全部进程，别的 Run 不受影响（两条 Run 并行）。
// 机器是 `@sigla/bot/testing` 的内存替身：`waitForKill` 的命令会一直挂着，直到 `killRun` 按 runId 结束它。
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import {
  computerState,
  CONCURRENCY_OWNER,
  connect,
  createBot,
  exec,
  registerComputerHooks,
  scriptComputer,
  waitFor,
  type Frame,
} from "../tests/testing/computerHarness";
import { isThreadFrame } from "../tests/testing/threadFrames";

registerComputerHooks(CONCURRENCY_OWNER);

/** 直接调所有者的 `BotComputer`（不经模型），用于并发计数的确定性用例。 */
function computer() {
  return env.COMPUTER.getByName(CONCURRENCY_OWNER.userId);
}

function execRequest(botId: string, runId: string, toolCallId: string, command: string) {
  return {
    botId,
    runId,
    toolCallId,
    input: { command, timeoutSec: 600 },
    source: "user" as const,
    account: { network: "testnet" as const, accountAddresses: [] },
  };
}

/** 等一个条件成立（替身机器的状态是外部进程，没有事件）。 */
async function until(probe: () => Promise<boolean> | boolean, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await probe()) return;
    if (Date.now() > deadline) throw new Error("timed out waiting for computer state");
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

describe("云电脑并发上限（ADR-0254 §5）", () => {
  it("默认上限 4：前 4 条在跑，第 5 条回 computer_busy、不排队、不执行", async () => {
    const botId = await createBot();
    await scriptComputer({ commands: { "sleep 60": { waitForKill: true } } });
    const runs = ["r1", "r2", "r3", "r4"];

    const running = runs.map((runId) =>
      computer().exec(execRequest(botId, runId, `c-${runId}`, "sleep 60")),
    );
    try {
      await until(async () => (await computerState()).execs.length === 4);

      const fifth = await computer().exec(execRequest(botId, "r5", "c-r5", "sleep 60"));
      expect(fifth).toMatchObject({ error: "computer_busy" });
      // 命令根本没进机器：不排队，也没有晚一点偷偷跑
      expect((await computerState()).execs.map((record) => record.runId).sort()).toEqual(runs);
    } finally {
      for (const runId of runs) await computer().runEnded(runId);
      await Promise.all(running);
    }
    const state = await computerState();
    expect(state.killedRuns).toEqual(runs);
    expect(state.pendingRuns).toEqual([]);
  });

  it("KV computer.maxConcurrent 可调：调到 1 时第 2 条就回 computer_busy", async () => {
    const botId = await createBot();
    await env.BOT_CONFIG.put("computer", JSON.stringify({ v: 1, maxConcurrent: 1 }));
    await scriptComputer({ commands: { "sleep 60": { waitForKill: true } } });

    const running = computer().exec(execRequest(botId, "run-a", "c-a", "sleep 60"));
    try {
      await until(async () => (await computerState()).execs.length === 1);
      expect(await computer().exec(execRequest(botId, "run-b", "c-b", "sleep 60"))).toMatchObject({
        error: "computer_busy",
      });
    } finally {
      await computer().runEnded("run-a");
      await running;
    }
    expect((await computerState()).execs).toHaveLength(1);
  });
});

/** 连一条线程 WS 并起一轮聊天（tool 调用由 provider 替身脚本驱动）。 */
async function startChat(botId: string, requestId: string, command: string) {
  const { ws, frames } = await connect(botId);
  await waitFor(frames, () => frames.some((frame) => isThreadFrame(frame)));
  ws.send(
    JSON.stringify({
      type: "cf_agent_use_chat_request",
      id: requestId,
      init: {
        method: "POST",
        body: JSON.stringify({
          trigger: "submit-message",
          messages: [
            {
              id: `m-${requestId}`,
              role: "user",
              parts: [{ type: "text", text: exec({ command, timeoutSec: 600 }) }],
            },
          ],
          sessionToken: CONCURRENCY_OWNER.token,
        }),
      },
    }),
  );
  return { ws, frames };
}

function doneOf(frames: Frame[], requestId: string): Frame | undefined {
  return frames.find(
    (frame) =>
      frame["type"] === "cf_agent_use_chat_response" &&
      frame["id"] === requestId &&
      frame["done"] === true,
  );
}

function cancel(ws: WebSocket, requestId: string): void {
  ws.send(JSON.stringify({ type: "cf_agent_chat_request_cancel", id: requestId }));
}

describe("Stop：取消 Run 即杀它起的进程，别的 Run 不受影响（ADR-0254 §5）", () => {
  it("两条 Run 并行：取消 A → A 的进程被杀、B 继续；再取消 B → B 也收掉", async () => {
    const botA = await createBot();
    const botB = await createBot();
    await scriptComputer({
      commands: {
        "sleep a": { waitForKill: true },
        "sleep b": { waitForKill: true },
      },
    });

    const a = await startChat(botA, "ra", "sleep a");
    const b = await startChat(botB, "rb", "sleep b");
    try {
      await until(async () => (await computerState()).execs.length === 2);
      const execs = (await computerState()).execs;
      const runA = execs.find((record) => record.command === "sleep a")?.runId;
      const runB = execs.find((record) => record.command === "sleep b")?.runId;
      expect(runA).toBeDefined();
      expect(runB).toBeDefined();

      cancel(a.ws, "ra");
      await waitFor(a.frames, () => doneOf(a.frames, "ra") !== undefined);
      expect(doneOf(a.frames, "ra")).toMatchObject({ outcome: "aborted" });

      // A 的进程被回收；B 还挂着（kill 按 runId 认领，不误伤）。取消路径会调两次 runEnded（abort 监听 + 收尾），幂等。
      await until(async () => (await computerState()).killedRuns.includes(runA!));
      let state = await computerState();
      expect(state.killedRuns.every((runId) => runId === runA)).toBe(true);
      expect(state.pendingRuns).toEqual([runB]);

      cancel(b.ws, "rb");
      await waitFor(b.frames, () => doneOf(b.frames, "rb") !== undefined);
      await until(async () => (await computerState()).killedRuns.includes(runB!));
      state = await computerState();
      expect([...new Set(state.killedRuns)].sort()).toEqual([runA, runB].sort());
      expect(state.pendingRuns).toEqual([]);
    } finally {
      a.ws.close(1000);
      b.ws.close(1000);
    }
  });
});
