// 云电脑首片（SIGLA-2196，ADR-0254 / 0257）：聊天 Run 调 `computer__exec` 的全链——BotOwner 经 RPC 调所有者的 BotComputer DO，
// 机器是 `@sigla/bot/testing` 的内存替身（装配见 tests/testing/computerHarness.ts）。待机与恢复在 computerStandby.integration.test.ts。

import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import { COMPUTER_OUTPUT_FRAME } from "@sigla/execution-target/server";

import {
  call,
  chat,
  COMPUTER_OFF,
  COMPUTER_ON,
  computerState,
  connect,
  createBot,
  exec,
  execParts,
  fakeServer,
  latestRun,
  ORIGIN,
  OWNER,
  registerComputerHooks,
  scriptComputer,
  waitFor,
  type Frame,
} from "../tests/testing/computerHarness";
import { isThreadFrame, mergedThread } from "../tests/testing/threadFrames";

registerComputerHooks();
describe("computer__exec（聊天 Run）", () => {
  it("懒创建起机 → 跑命令拿 { exitCode, output, durationMs }；输出 nonce 包装、Run 打污染位；缺省 cwd = /workspace/<botId>", async () => {
    const botId = await createBot();
    expect(await computerState()).toMatchObject({ boots: 0 });

    const { thread } = await chat(botId, exec({ command: "echo hello computer" }));

    const [part] = execParts(thread);
    expect(part).toMatchObject({
      state: "output-available",
      input: { command: "echo hello computer" },
      output: { exitCode: 0, cards: [], durationMs: expect.any(Number) as unknown },
    });
    const output = (part!["output"] as { output: string }).output;
    expect(output).toMatch(
      /^<<<untrusted_content id="[^"]+">>>\nhello computer\n<<<end_untrusted_content id="[^"]+">>>$/,
    );
    expect(await computerState()).toMatchObject({
      boots: 1,
      // 启动参数（SIGLA-2198，ADR-0256 §5）：部署网络 + 所有者 master 地址，由 BotOwner 补、buildComputerStartEnv 构建。
      startEnv: { SIGLA_NETWORK: "testnet", SIGLA_ACCOUNT_ADDRESSES: "0x" + "c0".repeat(20) },
      execs: [{ command: "echo hello computer", cwd: `/workspace/${botId}`, timeoutMs: 120_000 }],
    });
    const { run, calls } = await latestRun(botId);
    expect(run).toMatchObject({ status: "succeeded", readUntrusted: true, toolCallCount: 1 });
    expect(calls).toMatchObject([{ tool: "computer__exec", ok: true }]);
    expect((await computerState()).execs[0]?.runId).toBe(run.runId);
  });

  it("非零退出码是正常结果；超时回 command_timeout 附已产生的输出；cwd 越界回 invalid_input（不中断本轮）", async () => {
    const botId = await createBot();
    await scriptComputer({
      commands: {
        "python3 fail.py": { output: "Traceback: boom\n", exitCode: 1 },
        "python3 slow.py": { durationMs: 90_000, outputBeforeTimeout: "step 1 of 3\n" },
      },
    });

    const { thread, reply } = await chat(
      botId,
      `${exec({ command: "python3 fail.py" })} ${exec({ command: "python3 slow.py", timeoutSec: 30 })} ${exec({ command: "ls", cwd: "/etc" })}`,
    );

    const [failed, slow, outside] = execParts(thread);
    expect(failed).toMatchObject({ state: "output-available", output: { exitCode: 1 } });
    expect(JSON.stringify(failed!["output"])).toContain("Traceback: boom");
    expect(slow).toMatchObject({
      state: "output-available",
      output: { error: "command_timeout" },
    });
    expect(JSON.stringify(slow!["output"])).toContain("step 1 of 3");
    expect(outside).toMatchObject({
      state: "output-available",
      output: { error: "invalid_input" },
    });
    expect(reply).toContain("Done after 3 tool results");
    expect((await computerState()).execs.map((record) => record.command)).toEqual([
      "python3 fail.py",
      "python3 slow.py",
    ]);
    expect((await computerState()).execs[1]?.timeoutMs).toBe(30_000);
    const { run, calls } = await latestRun(botId);
    expect(run).toMatchObject({ status: "succeeded", readUntrusted: true });
    expect(calls.map((entry) => [entry.ok, entry.errorCode])).toEqual([
      [true, null],
      [false, "command_timeout"],
      [false, "invalid_input"],
    ]);
  });

  it("起机失败 → computer_unavailable；起机超过上限（KV computer.bootTimeoutSec）同样 computer_unavailable", async () => {
    const botId = await createBot();
    await scriptComputer({ bootFails: true });
    const failed = await chat(botId, exec({ command: "echo hi" }));
    expect(execParts(failed.thread)[0]).toMatchObject({
      output: { error: "computer_unavailable" },
    });

    await env.BOT_CONFIG.put("computer", JSON.stringify({ v: 1, bootTimeoutSec: 1 }));
    await scriptComputer({ bootDelayMs: 2_500 });
    const slow = await chat(await createBot(), exec({ command: "echo hi" }));
    expect(execParts(slow.thread)[0]).toMatchObject({
      output: { error: "computer_unavailable" },
    });
    expect((await computerState()).execs).toEqual([]);
    // 超时只让本批调用回不可用，起机本身还在后台跑（期间来的调用会等它）：等它跑完，免得串进下一个用例。
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  });

  it("同时多个调用触发起机只起一次（BotComputer 内挂起合并）", async () => {
    const botId = await createBot();
    await scriptComputer({ bootDelayMs: 200 });
    const computer = env.COMPUTER.getByName(OWNER.userId);
    const results = await Promise.all(
      ["a", "b", "c"].map((id) =>
        computer.exec({
          botId,
          runId: "run-parallel",
          toolCallId: id,
          input: { command: `echo ${id}` },
          source: "user",
          account: { network: "testnet", accountAddresses: [] },
        }),
      ),
    );
    expect(
      results.map((result) => ("exitCode" in result ? result.exitCode : result.error)),
    ).toEqual([0, 0, 0]);
    expect((await computerState()).boots).toBe(1);
  });

  it("运行中将同一份进程输出推给线程 WS：实时帧只给人看，模型结果同源，不进模型上下文", async () => {
    const botId = await createBot();
    await scriptComputer({
      commands: { "python3 work.py": { output: "step 1\nstep 2\n" } },
    });
    const { thread, frames } = await chat(botId, exec({ command: "python3 work.py" }));

    // 实时帧：同一条命令的增量输出，seq 从 0 递增
    const live = frames.filter((frame) => frame["type"] === COMPUTER_OUTPUT_FRAME);
    expect(live.length).toBeGreaterThan(0);
    expect(live.map((frame) => frame["seq"])).toEqual(live.map((_, index) => index));
    expect(live.map((frame) => frame["chunk"]).join("")).toBe("step 1\nstep 2\n");

    // 模型侧结果来自同一份输出（同一 buffer 的另一个去处）
    const [part] = execParts(thread);
    expect(JSON.stringify(part!["output"])).toContain("step 1\\nstep 2");

    // 实时帧是旁路展示：线程快照 / 模型可见的帧里没有它（不进 transcript，也不进下一轮上下文）
    expect(JSON.stringify(thread)).not.toContain(COMPUTER_OUTPUT_FRAME);
    expect(
      frames.some(
        (frame) =>
          frame["type"] === "cf_agent_use_chat_response" &&
          JSON.stringify(frame).includes(COMPUTER_OUTPUT_FRAME),
      ),
    ).toBe(false);
  });

  it("别的用户拿不到这个 bot 的 WS 票：实时流只存在于线程连接，非所有者无法订阅", async () => {
    const botId = await createBot();
    // c 组是另一个所有者（tests/fakeServer.js）；票据是订阅线程（也是实时流）的唯一入口
    const response = await exports.default.fetch(
      new Request(`${ORIGIN}/v1/ws-ticket`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${"c".repeat(43)}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ bot: botId }),
      }),
    );
    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toMatchObject({ error: "BOT_NOT_FOUND" });
  });

  it("别的 bot 的连接收不到这台机器的实时输出（按线程连接 + bot 分发）", async () => {
    const running = await createBot();
    const other = await createBot();
    await scriptComputer({ commands: { "echo hi": { output: "hello\n" } } });

    const otherSocket = await connect(other);
    try {
      await waitFor(otherSocket.frames, () =>
        otherSocket.frames.some((frame) => isThreadFrame(frame)),
      );
      const { frames } = await chat(running, exec({ command: "echo hi" }));
      expect(frames.some((frame) => frame["type"] === COMPUTER_OUTPUT_FRAME)).toBe(true);
      expect(otherSocket.frames.some((frame) => frame["type"] === COMPUTER_OUTPUT_FRAME)).toBe(
        false,
      );
    } finally {
      otherSocket.ws.close(1000);
    }
  });

  it("断线重连回到最终态：新连接只拿线程快照（含最终输出），不回放实时帧", async () => {
    const botId = await createBot();
    await scriptComputer({ commands: { "echo done": { output: "done\n" } } });
    await chat(botId, exec({ command: "echo done" }));

    const { ws, frames } = await connect(botId);
    try {
      await waitFor(frames, () => frames.some((frame) => isThreadFrame(frame)));
      await waitFor(frames, () => (mergedThread(frames).at(-1)?.["role"] ?? "") === "assistant");
      expect(frames.some((frame) => frame["type"] === COMPUTER_OUTPUT_FRAME)).toBe(false);
      const [part] = execParts(mergedThread(frames) as Frame[]);
      expect(part).toMatchObject({ state: "output-available", output: { exitCode: 0 } });
      expect(JSON.stringify(part!["output"])).toContain("done");
    } finally {
      ws.close(1000);
    }
  });

  it("computer__* 计入每 Run 12 次预算：第 13 次不执行", async () => {
    const botId = await createBot();
    const { thread } = await chat(botId, exec({ command: "true" }, 13));
    const parts = execParts(thread);
    expect(parts).toHaveLength(13);
    expect(parts[12]).toMatchObject({ output: { error: "tool_budget_exceeded" } });
    expect((await computerState()).execs).toHaveLength(12);
    const { run } = await latestRun(botId);
    expect(run).toMatchObject({ toolCallCount: 12 });
  });

  it("无 bot.computer 权益：computer 包不可见，模型臆造的调用不执行", async () => {
    await fakeServer().setEntitlement(OWNER.userId, COMPUTER_OFF);
    const tools = await chat(await createBot(), "[tools]");
    expect(tools.reply).toContain("Tools: ");
    expect(tools.reply).not.toContain("computer__exec");

    const { thread } = await chat(await createBot(), exec({ command: "echo hi" }));
    expect(execParts(thread).filter((part) => part["state"] === "output-available")).toEqual([]);
    expect(await computerState()).toMatchObject({ boots: 0, execs: [] });

    // 带会话的 HTTP 请求刷新权益快照（同升级后的下一次请求）。
    await fakeServer().setEntitlement(OWNER.userId, COMPUTER_ON);
    expect((await call("/bots")).status).toBe(200);
    const visible = await chat(await createBot(), "[tools]");
    expect(visible.reply).toContain("computer__exec");
  });
});
