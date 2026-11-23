// 重置云电脑与所有者硬删（SIGLA-2206，ADR-0254 §7 §8 / ADR-0258 §2 §8，规格 `docs/bot/computer.md` §2 §9.5）：
// - 重置：销毁实例、删 snapshot 与 R2 工作区备份 / 上传暂存，**产物保留**；在跑的命令回 `computer_reset`、Run 不中止；
//   之后即「没有电脑」，下次使用带 `environment.rebuilt: reset`；落所有者级审计（`bot_id` 为空，记触发 client）。
// - 硬删：`BotComputer.destroy()` 另删产物对象并清空 DO 存储；幂等可重试；所有者硬删路径（`DELETE /owner/data`）会调它。
// 机器是 `@sigla/bot/testing` 的内存替身（`tests/testing/computerHarness.ts`）。
import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import { computerArtifactKey, computerUploadStagingPrefix } from "@sigla/execution-target/server";

import {
  call,
  chat,
  computerState,
  connect,
  createBot,
  exec,
  execParts,
  OWNER,
  ownerStub,
  registerComputerHooks,
  RESET_OWNER,
  scriptComputer,
  waitFor,
  type Frame,
} from "../tests/testing/computerHarness";
import { isThreadFrame, mergedThread } from "../tests/testing/threadFrames";
import { createOwnerStores } from "./owner/ownerStores";

registerComputerHooks(RESET_OWNER);

function computer() {
  return env.COMPUTER.getByName(OWNER.userId);
}

/** 本所有者云电脑 DO 里还剩的存储键与 alarm（硬删后应为空）。 */
function computerStorageLeft() {
  return runInDurableObject(computer(), async (_instance, state) => ({
    keys: [...(await state.storage.list()).keys()],
    alarm: await state.storage.getAlarm(),
  }));
}

async function until(probe: () => Promise<boolean> | boolean, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await probe()) return;
    if (Date.now() > deadline) throw new Error("timed out waiting for computer state");
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

/** 入待机阈值调到 1 s（KV `computer.idleStandbySec`）：让 snapshot / R2 备份真的存在，重置才有东西可删。 */
async function quickStandby(): Promise<void> {
  await env.BOT_CONFIG.put("computer", JSON.stringify({ v: 1, idleStandbySec: 1 }));
}

const inStandby = async () => {
  const state = await computerState();
  return !state.running && state.stops > 0;
};

function artifactKey(artifactId: string): string {
  return computerArtifactKey(OWNER.userId, artifactId);
}

function stagingKey(uploadId: string, path: string): string {
  return `${computerUploadStagingPrefix(OWNER.userId)}${uploadId}/${encodeURIComponent(path)}`;
}

/** 起一轮聊天（tool 调用由 provider 替身脚本驱动）：重置与在跑命令并发用。 */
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
          sessionToken: OWNER.token,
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

describe("重置云电脑（ADR-0254 §7）", () => {
  it("销毁实例、删 snapshot / R2 备份 / 上传暂存，产物保留；审计记 computer_reset（from web）；之后是「没有电脑」", async () => {
    await quickStandby();
    const botId = await createBot();
    await chat(botId, exec({ command: "touch /workspace/shared/notes.txt" }));
    await until(inStandby);
    const before = await computerState();
    expect(before.snapshots.length).toBeGreaterThan(0);
    expect(before.backups.length).toBeGreaterThan(0);
    // 产物与待落盘的上传暂存：前者重置后要留，后者要清（ADR-0258 §8）。
    await env.COMPUTER_WORKSPACE.put(artifactKey("a1"), "png-bytes");
    await env.COMPUTER_WORKSPACE.put(stagingKey("u1", "/workspace/uploads/report.csv"), "csv");

    expect(await (await call("/computer")).json()).toMatchObject({ status: "idle" });

    const reset = await call("/computer/reset", { method: "POST" });
    expect(reset.status).toBe(204);

    expect(await computerState()).toMatchObject({ running: false, snapshots: [], backups: [] });
    expect(
      await env.COMPUTER_WORKSPACE.get(stagingKey("u1", "/workspace/uploads/report.csv")),
    ).toBeNull();
    expect(await env.COMPUTER_WORKSPACE.get(artifactKey("a1"))).not.toBeNull();

    const view = await (await call("/computer")).json();
    expect(view).toMatchObject({ status: "none", lastResetBy: "web" });
    expect(typeof (view as { lastResetAt: unknown }).lastResetAt).toBe("string");

    const events = await runInDurableObject(ownerStub(), (_instance, state) =>
      createOwnerStores(state.storage).audit.listOwnerEvents(20),
    );
    expect(events[0]).toMatchObject({
      botId: null,
      stage: "computer_reset",
      detail: { by: "web" },
    });

    // 下次使用：现场按用户要求清空，结果带 environment.rebuilt: reset；旧文件不在了。
    const after = await chat(
      await createBot(),
      `${exec({ command: "test -e /workspace/shared/notes.txt" })}`,
    );
    const [probe] = execParts(after.thread);
    expect(probe).toMatchObject({
      output: { exitCode: 1, environment: { rebuilt: true, reason: "reset" } },
    });
  });

  it("在跑的命令回 computer_reset，Run 不中止（回复照常走完）", async () => {
    const botId = await createBot();
    await scriptComputer({ commands: { "sleep 60": { waitForKill: true } } });

    const turn = await startChat(botId, "reset-while-running", "sleep 60");
    try {
      await until(async () => (await computerState()).execs.length === 1);
      expect((await call("/computer/reset", { method: "POST" })).status).toBe(204);

      await waitFor(turn.frames, () => doneOf(turn.frames, "reset-while-running") !== undefined);
      // Run 继续跑完（不是 aborted）：工具结果回 computer_reset，模型照常给回答。
      expect(doneOf(turn.frames, "reset-while-running")).not.toMatchObject({ outcome: "aborted" });
      const parts = execParts(mergedThread(turn.frames) as Frame[]);
      expect(parts[0]).toMatchObject({ output: { error: "computer_reset" } });
    } finally {
      turn.ws.close(1000);
    }
  });
});

describe("所有者硬删（ADR-0254 §8）", () => {
  it("BotComputer.destroy()：实例、snapshot、备份、产物、上传暂存、DO 存储全清；重复调用幂等", async () => {
    await quickStandby();
    const botId = await createBot();
    await chat(botId, exec({ command: "touch /workspace/shared/notes.txt" }));
    await until(inStandby);
    await env.COMPUTER_WORKSPACE.put(artifactKey("a1"), "png-bytes");
    await env.COMPUTER_WORKSPACE.put(stagingKey("u1", "/workspace/uploads/report.csv"), "csv");

    await computer().destroy();
    expect(await computerStorageLeft()).toEqual({ keys: [], alarm: null });
    const state = await computerState();
    expect(state).toMatchObject({ running: false, snapshots: [], backups: [] });
    expect(await env.COMPUTER_WORKSPACE.get(artifactKey("a1"))).toBeNull();
    expect(
      await env.COMPUTER_WORKSPACE.get(stagingKey("u1", "/workspace/uploads/report.csv")),
    ).toBeNull();

    // 幂等：存储已空、对象已删，再调一次照样成功。
    await computer().destroy();
    expect(await computerStorageLeft()).toEqual({ keys: [], alarm: null });
  });

  it("所有者硬删（DELETE /owner/data）会调 destroy：云电脑存储为空、产物对象删掉", async () => {
    const botId = await createBot();
    await chat(botId, exec({ command: "touch /workspace/shared/notes.txt" }));
    await env.COMPUTER_WORKSPACE.put(artifactKey("a1"), "png-bytes");

    expect((await call("/owner/data", { method: "DELETE" })).status).toBe(204);
    await until(async () => (await computerStorageLeft()).keys.length === 0);
    expect(await computerStorageLeft()).toEqual({ keys: [], alarm: null });
    expect(await env.COMPUTER_WORKSPACE.get(artifactKey("a1"))).toBeNull();
    expect((await computerState()).running).toBe(false);
    // 硬删后约 1 s 本实例自重置（`OwnerPurge`）：等过去，例后的清理才看得到空的所有者。
    await new Promise((resolve) => setTimeout(resolve, 1_500));
  });
});
