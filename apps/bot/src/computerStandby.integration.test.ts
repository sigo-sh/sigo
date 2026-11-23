// 云电脑待机与恢复（SIGLA-2199，ADR-0254 §3 §4 §6）：入待机（alarm 驱动，先备份再 snapshot、只留最新一份）、唤醒顺序（snapshot /
// 镜像变更 / snapshot 过期）、在用 Run 拦待机、意外中断、看线程不唤醒、状态行帧。装配见 tests/testing/computerHarness.ts。

import { runDurableObjectAlarm } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import { COMPUTER_STATUS_FRAME } from "@sigla/execution-target/server";

import {
  chat,
  computerState,
  connect,
  createBot,
  exec,
  execParts,
  OWNER,
  patchComputer,
  registerComputerHooks,
  STANDBY_OWNER,
  waitFor,
} from "../tests/testing/computerHarness";

registerComputerHooks(STANDBY_OWNER);
describe("待机与恢复（SIGLA-2199，ADR-0254 §3 §4 §6）", () => {
  /** 入待机阈值调到 1 s（KV `computer.idleStandbySec`），alarm 在 workerd 里到点自己跑。 */
  async function quickStandby(): Promise<void> {
    await env.BOT_CONFIG.put("computer", JSON.stringify({ v: 1, idleStandbySec: 1 }));
  }

  /** 按条件等，上限给到用例超时的量级：入待机要等 alarm 到点 + 备份 + snapshot 往返，高负载下 10 s 不够（SIGLA-2321）。 */
  async function until(probe: () => Promise<boolean>): Promise<void> {
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline) {
      if (await probe()) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error("timed out waiting for the computer");
  }

  const inStandby = async () => {
    const state = await computerState();
    return !state.running && state.stops > 0;
  };

  /** 跑一轮聊天，等它的机器进待机。 */
  async function chatThenStandby(botId: string, text: string) {
    const turn = await chat(botId, text);
    await until(inStandby);
    return turn;
  }

  it("Run 收尾后满阈值 → 先备份再 snapshot、停实例；已连的客户端收到「待机」状态帧", async () => {
    await quickStandby();
    const botId = await createBot();
    await chat(botId, exec({ command: "touch /workspace/shared/notes.txt" }));
    const watcher = await connect(botId);
    try {
      await until(inStandby);
      expect(await computerState()).toMatchObject({
        running: false,
        stops: 1,
        backups: ["backup-1"],
        snapshots: ["snapshot-2"],
      });
      await waitFor(watcher.frames, () =>
        watcher.frames.some(
          (frame) => frame["type"] === COMPUTER_STATUS_FRAME && frame["status"] === "standby",
        ),
      );
    } finally {
      watcher.ws.close(1000);
    }
  });

  it("看线程不唤醒：待机后打开线程只补发「待机」状态行，不起机", async () => {
    await quickStandby();
    const botId = await createBot();
    await chatThenStandby(botId, exec({ command: "true" }));
    const boots = (await computerState()).boots;

    const { ws, frames } = await connect(botId);
    try {
      await waitFor(frames, () => frames.some((frame) => frame["type"] === COMPUTER_STATUS_FRAME));
      expect(frames.filter((frame) => frame["type"] === COMPUTER_STATUS_FRAME)).toEqual([
        { type: COMPUTER_STATUS_FRAME, status: "standby" },
      ]);
      expect(await computerState()).toMatchObject({ boots, running: false });
    } finally {
      ws.close(1000);
    }
  });

  it("唤醒：snapshot 有效 → 从它恢复，装过的包和文件都在，结果不带 environment", async () => {
    await quickStandby();
    const botId = await createBot();
    await chatThenStandby(
      botId,
      `${exec({ command: "touch /usr/local/lib/pkg" })} ${exec({ command: "touch /workspace/shared/notes.txt" })}`,
    );

    const { thread } = await chat(
      await createBot(),
      `${exec({ command: "test -e /workspace/shared/notes.txt" })} ${exec({ command: "test -e /usr/local/lib/pkg" })}`,
    );
    const [file, pkg] = execParts(thread);
    expect(file).toMatchObject({ output: { exitCode: 0 } });
    expect(pkg).toMatchObject({ output: { exitCode: 0 } });
    expect(file!["output"]).not.toHaveProperty("environment");
    expect((await computerState()).startedFrom).toEqual([null, "snapshot-2"]);
  });

  it("镜像变了 → 干净镜像 + R2 恢复：文件仍在、包要重装，结果带 environment image_changed", async () => {
    await quickStandby();
    const botId = await createBot();
    await chatThenStandby(
      botId,
      `${exec({ command: "touch /usr/local/lib/pkg" })} ${exec({ command: "touch /workspace/shared/notes.txt" })}`,
    );
    await patchComputer({ imageVersion: "2099.1.1" });

    const { thread } = await chat(
      await createBot(),
      `${exec({ command: "test -e /workspace/shared/notes.txt" })} ${exec({ command: "test -e /usr/local/lib/pkg" })}`,
    );
    const [file, pkg] = execParts(thread);
    expect(file).toMatchObject({
      output: { exitCode: 0, environment: { rebuilt: true, reason: "image_changed" } },
    });
    // 只在触发重建的那次调用出现；包随 rootfs 丢了
    expect(pkg).toMatchObject({ output: { exitCode: 1 } });
    expect(pkg!["output"]).not.toHaveProperty("environment");
    expect(await computerState()).toMatchObject({ startedFrom: [null, null], restores: 1 });
  });

  it("snapshot 过期（平台已删）→ 重建，结果带 environment snapshot_expired，文件仍在", async () => {
    await quickStandby();
    const botId = await createBot();
    await chatThenStandby(botId, exec({ command: "touch /workspace/shared/notes.txt" }));
    await patchComputer({ snapshotExpired: true });

    const { thread } = await chat(
      await createBot(),
      exec({ command: "test -e /workspace/shared/notes.txt" }),
    );
    expect(execParts(thread)[0]).toMatchObject({
      output: { exitCode: 0, environment: { rebuilt: true, reason: "snapshot_expired" } },
    });
  });

  it("只留最新一份：第二次待机后旧 snapshot 与旧备份都删了", async () => {
    await quickStandby();
    const botId = await createBot();
    await chatThenStandby(botId, exec({ command: "true" }));
    await chat(await createBot(), exec({ command: "true" }));
    await until(async () => (await computerState()).stops === 2);
    expect(await computerState()).toMatchObject({
      snapshots: ["snapshot-4"],
      backups: ["backup-3"],
    });
  });

  it("有在用 Run 不入待机：直到 BotOwner 通知 Run 收尾", async () => {
    await quickStandby();
    const botId = await createBot();
    const computer = env.COMPUTER.getByName(OWNER.userId);
    await computer.exec({
      botId,
      runId: "run-in-use",
      toolCallId: "call-in-use",
      input: { command: "true" },
      source: "user",
      account: { network: "testnet", accountAddresses: [] },
    });
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    await runDurableObjectAlarm(computer);
    expect(await computerState()).toMatchObject({ running: true, stops: 0 });

    await computer.runEnded("run-in-use");
    await until(inStandby);
  });

  it("命令跑到一半平台停了实例 → computer_interrupted（不中断本轮）；下次回到上次待机的现场", async () => {
    await quickStandby();
    const botId = await createBot();
    await chatThenStandby(botId, exec({ command: "touch /workspace/shared/saved.txt" }));
    await env.BOT_CONFIG.delete("computer");
    await patchComputer({
      commands: { "python3 long.py": { output: "step 1\n", interrupts: true } },
    });

    const interrupted = await chat(
      await createBot(),
      `${exec({ command: "touch /workspace/shared/lost.txt" })} ${exec({ command: "python3 long.py" })}`,
    );
    expect(execParts(interrupted.thread)[1]).toMatchObject({
      output: { error: "computer_interrupted" },
    });
    expect(interrupted.reply).toContain("Done after 2 tool results");

    const after = await chat(
      await createBot(),
      `${exec({ command: "test -e /workspace/shared/saved.txt" })} ${exec({ command: "test -e /workspace/shared/lost.txt" })}`,
    );
    const [saved, lost] = execParts(after.thread);
    expect(saved).toMatchObject({ output: { exitCode: 0 } });
    expect(lost).toMatchObject({ output: { exitCode: 1 } });
  });
});
