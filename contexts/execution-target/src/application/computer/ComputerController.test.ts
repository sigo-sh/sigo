import { describe, expect, it } from "vitest";

import type { ComputerUsageSettlement } from "../../domain/calculators/computer/computerMetering";
import type { ComputerSavedState } from "../../domain/calculators/computer/computerStandby";
import { FakeComputerMachine } from "../../testing/fakeComputer";
import { ComputerController } from "./ComputerController";

const BOT = "bot-1";
const MASTER = "0x00000000000000000000000000000000000000aa";
const ACCOUNT = { network: "testnet", accountAddresses: [MASTER] } as const;
const IDLE_MS = 300_000;

function setup(
  options: {
    readonly bootTimeoutMs?: number;
    /** 并发上限（ADR-0254 §5）；缺省 4。 */
    readonly maxConcurrent?: number;
    readonly machine?: FakeComputerMachine | null;
    /** 结算上报失败几次（模拟 `BotOwner` 不可达）。 */
    readonly settleFailures?: number;
    /** 云电脑熔断初始态（用例中途可改 `circuit.open`）。 */
    readonly circuitOpen?: boolean;
  } = {},
) {
  const machine = options.machine === undefined ? new FakeComputerMachine() : options.machine;
  let saved: ComputerSavedState | null = null;
  const clock = { nowMs: Date.parse("2026-11-09T00:00:00.000Z") };
  const alarms: number[] = [];
  const statuses: string[] = [];
  const settlements: ComputerUsageSettlement[] = [];
  const uploads: {
    artifactId: string;
    fileName: string;
    mime: string;
    sizeBytes: number;
    bytes: string;
  }[] = [];
  let settleFailures = options.settleFailures ?? 0;
  let ids = 0;
  /** 重置标记（壳里存 DO KV）：下次成功唤醒带 `environment.rebuilt: reset`，读出即清。 */
  let resetPending = false;
  const circuit = { open: options.circuitOpen ?? false };
  const controller = new ComputerController({
    machine,
    store: {
      load: () => saved,
      save: (state) => {
        saved = state;
      },
      clear: () => {
        saved = null;
      },
    },
    bootTimeoutMs: () => Promise.resolve(options.bootTimeoutMs ?? 60_000),
    idleStandbyMs: () => Promise.resolve(IDLE_MS),
    maxConcurrent: () => Promise.resolve(options.maxConcurrent ?? 4),
    circuitOpen: () => Promise.resolve(circuit.open),
    scheduleCheck: (atMs) => {
      alarms.push(atMs);
      return Promise.resolve();
    },
    onStatus: (status) => statuses.push(status),
    takePendingReset: () => {
      const pending = resetPending;
      resetPending = false;
      return pending;
    },
    settle: (settlement) => {
      if (settleFailures > 0) {
        settleFailures -= 1;
        return Promise.reject(new Error("owner unreachable"));
      }
      settlements.push(settlement);
      return Promise.resolve();
    },
    newId: () => `interval-${String((ids += 1))}`,
    // 产物字节的去向（`BotComputer` 里是 R2）：这里收下字节，用例断言内容 / 类型 / 大小。
    putArtifact: async (upload) => {
      uploads.push({
        artifactId: upload.artifactId,
        fileName: upload.fileName,
        mime: upload.mime,
        sizeBytes: upload.sizeBytes,
        bytes: new TextDecoder().decode(await new Response(upload.content).arrayBuffer()),
      });
    },
    now: () => new Date(clock.nowMs),
  });
  const exec = (input: unknown, toolCallId = "call-1", runId = "run-1") =>
    controller.exec({ botId: BOT, runId, toolCallId, input, account: ACCOUNT, source: "user" });
  /** 快进时钟并跑一次 alarm（入待机检查）。 */
  const idle = async (ms = IDLE_MS) => {
    clock.nowMs += ms;
    await controller.checkStandby();
  };
  return {
    machine,
    controller,
    exec,
    idle,
    alarms,
    statuses,
    clock,
    circuit,
    settlements,
    uploads,
    saved: () => saved,
    resetPending: () => resetPending,
    /** 重置（壳里先置标记再调 controller，见 `BotComputer.reset`）。 */
    reset: async () => {
      resetPending = true;
      await controller.reset();
    },
  };
}

describe("ComputerController.exec", () => {
  it("起机的启动参数只来自 buildComputerStartEnv：网络 + 所有者账户地址（ADR-0256 §5–§6）", async () => {
    const { machine, exec } = setup();
    await exec({ command: "true" });
    expect(machine?.state().startEnv).toEqual({
      SIGLA_NETWORK: "testnet",
      SIGLA_ACCOUNT_ADDRESSES: MASTER,
    });
  });

  it("懒创建：首个调用起机，之后复用；缺省 cwd = /workspace/<botId>，命令带 Run 标记与日志路径", async () => {
    const { machine, exec } = setup();
    const first = await exec({ command: "echo hi" });
    expect(first).toMatchObject({ exitCode: 0, cards: [] });
    expect("output" in first && first.output).toContain("\nhi\n");
    await exec({ command: "pwd" }, "call-2");
    expect(machine?.state()).toMatchObject({
      boots: 1,
      execs: [
        {
          command: "echo hi",
          cwd: "/workspace/bot-1",
          runId: "run-1",
          logPath: "/workspace/.sigla/logs/call-1.log",
          timeoutMs: 120_000,
        },
        { command: "pwd", cwd: "/workspace/bot-1" },
      ],
    });
  });

  it("同时多个调用触发起机只起一次", async () => {
    const { machine, exec } = setup();
    machine!.script = { bootDelayMs: 30 };
    const results = await Promise.all([
      exec({ command: "echo a" }, "a"),
      exec({ command: "echo b" }, "b"),
      exec({ command: "echo c" }, "c"),
    ]);
    expect(
      results.map((result) => ("exitCode" in result ? result.exitCode : result.error)),
    ).toEqual([0, 0, 0]);
    expect(machine!.state().boots).toBe(1);
  });

  it("并发上限（KV 可调）：同时在跑的 computer__* 至多 N 条，第 N+1 条立即 computer_busy、不排队、不执行", async () => {
    const { machine, exec } = setup({ maxConcurrent: 2 });
    machine!.script = { bootDelayMs: 30 };
    // 前两条先进来（还在等起机），第 3 条当场被拒
    const first = [exec({ command: "echo a" }, "a"), exec({ command: "echo b" }, "b")];
    await new Promise((resolve) => setTimeout(resolve, 10));
    const third = await exec({ command: "echo c" }, "c");
    expect(third).toMatchObject({ error: "computer_busy" });
    expect(
      (await Promise.all(first)).map((result) =>
        "exitCode" in result ? result.exitCode : result.error,
      ),
    ).toEqual([0, 0]);
    // 只跑了前两条：被拒的那条没排队，也没有在拒绝后偷偷执行
    expect(machine!.state().execs.map((record) => record.command)).toEqual(["echo a", "echo b"]);
  });

  it("并发满时文件工具同样回 computer_busy（计数按 computer__* 不分工具）", async () => {
    const { machine, controller } = setup({ maxConcurrent: 1 });
    machine!.script = { bootDelayMs: 30 };
    const running = controller.exec({
      botId: BOT,
      runId: "run-1",
      toolCallId: "a",
      input: { command: "echo a" },
      account: ACCOUNT,
      source: "user",
    });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(
      await controller.readFile({
        botId: BOT,
        runId: "run-2",
        toolCallId: "b",
        input: { path: "/workspace/bot-1/a.txt" },
        account: ACCOUNT,
        source: "user",
      }),
    ).toMatchObject({ error: "computer_busy" });
    await running;
  });

  it("起机失败 → computer_unavailable；下一次调用重新起机", async () => {
    const { machine, exec } = setup();
    machine!.script = { bootFails: true };
    expect(await exec({ command: "ls" })).toMatchObject({ error: "computer_unavailable" });
    machine!.script = {};
    expect(await exec({ command: "ls" })).toMatchObject({ exitCode: 0 });
    expect(machine!.state().boots).toBe(2);
  });

  it("起机超过上限 → computer_unavailable，命令不执行", async () => {
    const { machine, exec } = setup({ bootTimeoutMs: 10 });
    machine!.script = { bootDelayMs: 200 };
    expect(await exec({ command: "ls" })).toMatchObject({ error: "computer_unavailable" });
    expect(machine!.state().execs).toEqual([]);
  });

  it("没有机器（部署没配容器）→ computer_unavailable", async () => {
    const { exec } = setup({ machine: null });
    expect(await exec({ command: "ls" })).toMatchObject({ error: "computer_unavailable" });
  });

  it("非零退出码是正常结果", async () => {
    const { machine, exec } = setup();
    machine!.script = { commands: { "python3 x.py": { output: "Traceback\n", exitCode: 1 } } };
    const result = await exec({ command: "python3 x.py" });
    expect(result).toMatchObject({ exitCode: 1 });
    expect("error" in result).toBe(false);
  });

  it("超过 timeoutSec → command_timeout 附已产生的输出，超时按秒换成毫秒交给机器", async () => {
    const { machine, exec } = setup();
    machine!.script = {
      commands: {
        "sleep 99": { durationMs: 99_000, output: "never", outputBeforeTimeout: "half done\n" },
      },
    };
    const result = await exec({ command: "sleep 99", timeoutSec: 5 });
    expect(result).toMatchObject({ error: "command_timeout" });
    expect(result.output).toContain("half done");
    expect(machine!.state().execs[0]?.timeoutMs).toBe(5_000);
  });

  it("同一份进程输出喂两处：模型结果与实时流（onLiveOutput）内容一致", async () => {
    const { machine, controller } = setup();
    machine!.script = { commands: { talk: { output: "line 1\nline 2\n" } } };
    const live: string[] = [];
    const result = await controller.exec(
      {
        botId: BOT,
        runId: "run-1",
        toolCallId: "call-live",
        input: { command: "talk" },
        account: ACCOUNT,
        source: "user",
      },
      (chunk) => live.push(chunk),
    );
    expect(live.join("")).toBe("line 1\nline 2\n");
    expect("output" in result && result.output).toContain("line 1\nline 2");
  });

  it("cwd 不在 /workspace 下 → invalid_input，不起机", async () => {
    const { machine, exec } = setup();
    expect(await exec({ command: "ls", cwd: "/etc" })).toMatchObject({ error: "invalid_input" });
    expect(await exec({ command: "ls", cwd: "../../.." })).toMatchObject({
      error: "invalid_input",
    });
    expect(machine!.state().boots).toBe(0);
  });

  it("入参不合契约 → invalid_input", async () => {
    const { exec } = setup();
    expect(await exec({ command: "ls", timeoutSec: 601 })).toMatchObject({
      error: "invalid_input",
    });
    expect(await exec({})).toMatchObject({ error: "invalid_input" });
  });

  it("超长输出截断：truncated 带完整日志路径", async () => {
    const { machine, exec } = setup();
    machine!.script = { commands: { big: { output: "z".repeat(40_000) } } };
    const result = await exec({ command: "big" }, "call-big");
    expect(result.truncated).toEqual({
      shownChars: 16_000,
      totalChars: 40_000,
      logPath: "/workspace/.sigla/logs/call-big.log",
      shownLines: 1,
      totalLines: 1,
    });
  });

  it("平台停了实例：下一次调用重新起机", async () => {
    const { machine, exec } = setup();
    await exec({ command: "true" });
    await machine!.stop();
    // 停机后 running() = false，控制器会重新起机：这里断言重新起机后照常执行。
    expect(await exec({ command: "true" })).toMatchObject({ exitCode: 0 });
    expect(machine!.state().boots).toBe(2);
  });
});

describe("待机与恢复（ADR-0254 §3 §4 §6）", () => {
  it("最后一次调用结束且无在用 Run 满阈值 → 先备份再 snapshot、停实例；运行中 alarm 每分钟一跳给容器续命", async () => {
    const { machine, controller, exec, idle, alarms, statuses } = setup();
    await exec({ command: "touch notes.txt" });
    await controller.runEnded("run-1");
    const start = Date.parse("2026-11-09T00:00:00.000Z");
    // 下一跳 = 续命节拍（60 s），早于入待机到点（5 min）
    expect(alarms.at(-1)).toBe(start + 60_000);

    await idle(60_000);
    expect(machine!.state()).toMatchObject({ running: true, stops: 0, keepAlives: 1 });
    expect(alarms.at(-1)).toBe(start + 120_000);
    await idle(IDLE_MS - 60_000 - 1);
    expect(machine!.state()).toMatchObject({ running: true, stops: 0, keepAlives: 2 });
    // 离到点只剩 1 ms：下一跳取到点
    expect(alarms.at(-1)).toBe(start + IDLE_MS);
    await idle(1);
    expect(machine!.state()).toMatchObject({
      running: false,
      stops: 1,
      snapshots: ["snapshot-2"],
      backups: ["backup-1"],
    });
    expect(controller.status()).toBe("standby");
    expect(statuses.at(-1)).toBe("standby");
  });

  it("有在用 Run 不入待机；Run 收尾后满阈值才入", async () => {
    const { machine, controller, exec, idle } = setup();
    await exec({ command: "true" });
    await idle();
    expect(machine!.state().running).toBe(true);
    await controller.runEnded("run-1");
    await idle(0);
    expect(machine!.state().running).toBe(false);
  });

  it("唤醒：snapshot 有效 → 从它恢复，装过的包和文件都在，不带 environment", async () => {
    const { machine, controller, exec, idle } = setup();
    await exec({ command: "touch /usr/local/bin/tool" });
    await exec({ command: "touch notes.txt" }, "call-2");
    await controller.runEnded("run-1");
    await idle();

    const result = await exec({ command: "test -e notes.txt" }, "call-3", "run-2");
    expect(result).toMatchObject({ exitCode: 0 });
    expect(result).not.toHaveProperty("environment");
    expect(machine!.state()).toMatchObject({
      startedFrom: [null, "snapshot-2"],
      files: ["/usr/local/bin/tool", "/workspace/bot-1/notes.txt"],
    });
    expect(controller.status()).toBe("running");
  });

  it("镜像变了 → 干净镜像 + R2 恢复：文件仍在、包没了，带 environment image_changed", async () => {
    const { machine, controller, exec, idle } = setup();
    await exec({ command: "touch /usr/local/bin/tool" });
    await exec({ command: "touch notes.txt" }, "call-2");
    await controller.runEnded("run-1");
    await idle();
    machine!.script = { imageVersion: "2099.1.1" };

    const result = await exec({ command: "test -e notes.txt" }, "call-3", "run-2");
    expect(result).toMatchObject({
      exitCode: 0,
      environment: { rebuilt: true, reason: "image_changed" },
    });
    expect(machine!.state()).toMatchObject({
      startedFrom: [null, null],
      restores: 1,
      files: ["/workspace/bot-1/notes.txt"],
    });
    // 只在触发重建的那次调用出现
    expect(await exec({ command: "true" }, "call-4", "run-2")).not.toHaveProperty("environment");
  });

  it("snapshot 超过 30 天 / 平台已删 → 重建，带 environment snapshot_expired", async () => {
    const { machine, controller, exec, idle } = setup();
    await exec({ command: "touch notes.txt" });
    await controller.runEnded("run-1");
    await idle();
    await idle(31 * 24 * 60 * 60 * 1000);
    expect(await exec({ command: "test -e notes.txt" }, "call-2", "run-2")).toMatchObject({
      environment: { rebuilt: true, reason: "snapshot_expired" },
      exitCode: 0,
    });

    await controller.runEnded("run-2");
    await idle();
    machine!.script = { snapshotExpired: true };
    expect(await exec({ command: "test -e notes.txt" }, "call-3", "run-3")).toMatchObject({
      environment: { rebuilt: true, reason: "snapshot_expired" },
      exitCode: 0,
    });
  });

  it("只留最新一份：第二次待机删掉旧的 snapshot 与备份", async () => {
    const { machine, controller, exec, idle } = setup();
    await exec({ command: "true" });
    await controller.runEnded("run-1");
    await idle();
    await exec({ command: "true" }, "call-2", "run-2");
    await controller.runEnded("run-2");
    await idle();
    expect(machine!.state()).toMatchObject({
      snapshots: ["snapshot-4"],
      backups: ["backup-3"],
    });
  });

  it("snapshot 写失败、备份写成功 → 作废旧 snapshot，下次从更新的备份重建（不回滚工作区）", async () => {
    const { machine, controller, exec, idle } = setup();
    await exec({ command: "true" });
    await controller.runEnded("run-1");
    await idle();
    await exec({ command: "touch newer.txt" }, "call-2", "run-2");
    await controller.runEnded("run-2");
    machine!.snapshot = () => Promise.reject(new Error("snapshot failed"));
    await idle();
    expect(machine!.state().snapshots).toEqual([]);
    expect(await exec({ command: "test -e newer.txt" }, "call-3", "run-3")).toMatchObject({
      exitCode: 0,
      environment: { rebuilt: true, reason: "snapshot_expired" },
    });
  });

  it("命令跑到一半平台停了实例 → computer_interrupted；下次回到上次待机的现场", async () => {
    const { machine, controller, exec, idle } = setup();
    await exec({ command: "touch saved.txt" });
    await controller.runEnded("run-1");
    await idle();
    machine!.script = { commands: { "python3 long.py": { output: "step 1\n", interrupts: true } } };
    await exec({ command: "touch lost.txt" }, "call-2", "run-2");
    expect(await exec({ command: "python3 long.py" }, "call-3", "run-2")).toMatchObject({
      error: "computer_interrupted",
    });

    expect(await exec({ command: "test -e saved.txt" }, "call-4", "run-2")).toMatchObject({
      exitCode: 0,
    });
    expect(await exec({ command: "test -e lost.txt" }, "call-5", "run-2")).toMatchObject({
      exitCode: 1,
    });
  });

  it("入待机时发现实例已被平台停了 → 不保存，直接记为待机", async () => {
    const { machine, controller, exec, idle } = setup();
    await exec({ command: "true" });
    await controller.runEnded("run-1");
    await machine!.stop();
    await idle();
    expect(controller.status()).toBe("standby");
    expect(machine!.state()).toMatchObject({ snapshots: [], backups: [] });
  });

  it("起机中途来的调用等完整唤醒（容器 start 后就报在跑，但工作区还没恢复）", async () => {
    const { machine, controller, exec, idle } = setup();
    await exec({ command: "touch notes.txt" });
    await controller.runEnded("run-1");
    await idle();
    machine!.script = { imageVersion: "2099.1.1", bootDelayMs: 50 };

    const first = exec({ command: "true" }, "call-2", "run-2");
    await new Promise((resolve) => setTimeout(resolve, 10));
    const second = await exec({ command: "test -e notes.txt" }, "call-3", "run-2");
    expect(second).toMatchObject({ exitCode: 0 });
    expect(await first).toMatchObject({ exitCode: 0 });
    expect(machine!.state()).toMatchObject({ boots: 2, restores: 1 });
  });

  it("从 snapshot 起了一半又失败 → 先停掉，再从干净镜像重建", async () => {
    const { machine, controller, exec, idle } = setup();
    await exec({ command: "touch notes.txt" });
    await controller.runEnded("run-1");
    await idle();
    machine!.script = { snapshotExpired: true };
    expect(await exec({ command: "test -e notes.txt" }, "call-2", "run-2")).toMatchObject({
      exitCode: 0,
      environment: { rebuilt: true, reason: "snapshot_expired" },
    });
    expect(machine!.state().startedFrom).toEqual([null, null]);
  });

  it("冷启动超过 ~2 s 才推「启动中」，起好推「运行中」", async () => {
    const quick = setup();
    await quick.exec({ command: "true" });
    expect(quick.statuses).toEqual(["running"]);

    const slow = setup();
    slow.machine!.script = { bootDelayMs: 2_100 };
    await slow.exec({ command: "true" });
    expect(slow.statuses).toEqual(["starting", "running"]);
  });
});

describe("ComputerController 文件工具（SIGLA-2200）", () => {
  const files = (controller: ComputerController) => ({
    read: (input: unknown, toolCallId = "call-r", runId = "run-1") =>
      controller.readFile({
        botId: BOT,
        runId,
        toolCallId,
        input,
        account: ACCOUNT,
        source: "user",
      }),
    write: (input: unknown, toolCallId = "call-w", runId = "run-1") =>
      controller.writeFile({
        botId: BOT,
        runId,
        toolCallId,
        input,
        account: ACCOUNT,
        source: "user",
      }),
    edit: (input: unknown, toolCallId = "call-e", runId = "run-1") =>
      controller.editFile({
        botId: BOT,
        runId,
        toolCallId,
        input,
        account: ACCOUNT,
        source: "user",
      }),
  });

  it("read_file：分页读、带行号；相对路径相对 bot 目录；结果路径与内容都 nonce 包装", async () => {
    const { machine, controller } = setup();
    machine!.script = {
      fileContents: { "/workspace/bot-1/notes/funding.md": "one\ntwo\nthree\n" },
    };
    const { read } = files(controller);
    const result = await read({ path: "notes/funding.md", limit: 2 });
    expect(result).toMatchObject({
      offset: 1,
      totalLines: 3,
      nextOffset: 3,
      cards: [],
    });
    if (!("content" in result)) throw new Error("expected text result");
    expect(result.content).toContain("1\tone\n2\ttwo");
    expect(result.path).toMatch(
      /^<<<untrusted_content id="[^"]+">>>\n.*\n<<<end_untrusted_content/,
    );
    const rest = await read({ path: "notes/funding.md", offset: 3 }, "call-r2");
    expect(rest).toMatchObject({ offset: 3, totalLines: 3 });
    expect("nextOffset" in rest).toBe(false);
  });

  it("read_file：二进制只回元数据；不存在回 path_not_found；目录 / 越界回 invalid_input", async () => {
    const { machine, controller } = setup();
    machine!.script = { fileContents: { "/workspace/bot-1/plot.png": "PNG\u0000data" } };
    const { read } = files(controller);
    expect(await read({ path: "plot.png" }, "c1")).toMatchObject({
      binary: true,
      mime: "application/octet-stream",
    });
    expect(await read({ path: "missing.md" }, "c2")).toMatchObject({ error: "path_not_found" });
    expect(await read({ path: "/workspace" }, "c3")).toMatchObject({ error: "invalid_input" });
    expect(await read({ path: "/etc/passwd" }, "c4")).toMatchObject({ error: "invalid_input" });
  });

  it("write_file：自动建父目录、回 sizeBytes（UTF-8 口径）", async () => {
    const { machine, controller } = setup();
    const { write } = files(controller);
    const result = await write({ path: "scripts/deep/a.py", content: "print('云')\n" });
    expect(result).toMatchObject({
      sizeBytes: new TextEncoder().encode("print('云')\n").length,
      cards: [],
    });
    expect(machine!.state().files).toContain("/workspace/bot-1/scripts/deep/a.py");
    expect(machine!.state().directories).toContain("/workspace/bot-1/scripts/deep");
  });

  it("write_file：会超工作区 5 GB → disk_full，一个字节都不写", async () => {
    const { machine, controller } = setup();
    machine!.script = { workspaceUsedBytes: 5 * 1024 * 1024 * 1024 };
    const { write } = files(controller);
    expect(await write({ path: "big.bin", content: "x" })).toMatchObject({ error: "disk_full" });
    expect(machine!.state().files).not.toContain("/workspace/bot-1/big.bin");
  });

  it("write_file：覆盖已有文件按「减掉原大小」算额度", async () => {
    const { machine, controller } = setup();
    machine!.script = {
      fileContents: { "/workspace/bot-1/a.txt": "0123456789" },
      workspaceUsedBytes: 5 * 1024 * 1024 * 1024,
    };
    const { write } = files(controller);
    expect(await write({ path: "a.txt", content: "12345" })).toMatchObject({ sizeBytes: 5 });
  });

  it("edit_file：唯一命中替换、回 replacements；相等长度不算超限", async () => {
    const { machine, controller } = setup();
    machine!.script = { fileContents: { "/workspace/bot-1/a.py": "x = 1\ny = 2\n" } };
    const { edit } = files(controller);
    const result = await edit({ path: "a.py", oldText: "x = 1", newText: "x = 10" });
    expect(result).toMatchObject({ replacements: 1, sizeBytes: 13 });
    expect(machine!.state().files).toContain("/workspace/bot-1/a.py");

    const readBack = await files(controller).read({ path: "a.py" });
    expect(JSON.stringify(readBack)).toContain("x = 10");
  });

  it("edit_file：oldText 不唯一 / 不存在 → edit_conflict，文件不动；replaceAll 替换全部", async () => {
    const { machine, controller } = setup();
    machine!.script = { fileContents: { "/workspace/bot-1/a.py": "a\nb\na\n" } };
    const { edit } = files(controller);
    expect(await edit({ path: "a.py", oldText: "a", newText: "A" }, "c1")).toMatchObject({
      error: "edit_conflict",
    });
    expect(await edit({ path: "a.py", oldText: "zzz", newText: "A" }, "c2")).toMatchObject({
      error: "edit_conflict",
    });
    expect(
      await edit({ path: "a.py", oldText: "a", newText: "A", replaceAll: true }, "c3"),
    ).toMatchObject({
      replacements: 2,
    });
    expect(await edit({ path: "none.py", oldText: "a", newText: "A" }, "c4")).toMatchObject({
      error: "path_not_found",
    });
  });

  it("exec 跑完轮转完整日志：只留最近 100 份", async () => {
    const { machine, exec } = setup();
    const logs = Array.from(
      { length: 105 },
      (_, index) => `/workspace/.sigla/logs/old-${String(index)}.log`,
    );
    machine!.script = { logs };
    await exec({ command: "echo hi" }, "call-new");
    const kept = machine!.state().logs;
    expect(kept).toHaveLength(100);
    expect(kept.at(-1)).toBe("/workspace/.sigla/logs/call-new.log");
    expect(kept).not.toContain(logs[0]);
  });
});

describe("计量：运行秒结算（SIGLA-2201，ADR-0255 §2）", () => {
  /** 让每条命令「跑」这么久：命令执行期间推进时钟。 */
  function commandsTake(machine: FakeComputerMachine, clock: { nowMs: number }, ms: number): void {
    const run = machine.exec.bind(machine);
    machine.exec = (request) => {
      clock.nowMs += ms;
      return run(request);
    };
  }

  it("每条命令结束结算一次：区间从启动请求发出起，带区间 id 与来源 user", async () => {
    const { machine, exec, clock, settlements } = setup();
    const startMs = clock.nowMs;
    commandsTake(machine!, clock, 42_000);
    await exec({ command: "true" });
    expect(settlements).toEqual([
      {
        settlementId: "interval-1",
        runSeconds: "42",
        sources: ["user"],
        endedAt: new Date(startMs + 42_000).toISOString(),
      },
    ]);
  });

  it("入待机结算最后一段（空闲尾巴 + 保存），之后不再计费；待机期间不计", async () => {
    const { exec, idle, clock, controller, settlements } = setup();
    await exec({ command: "true" });
    await controller.runEnded("run-1");
    await idle();
    expect(settlements.map((s) => s.runSeconds)).toEqual(["300"]);
    clock.nowMs += 3_600_000;
    await exec({ command: "true" }, "call-2", "run-2");
    expect(settlements.map((s) => s.runSeconds)).toEqual(["300"]);
  });

  it("上报失败不影响命令结果：留着下次带同一个区间 id 重报（BotOwner 按 id 去重）", async () => {
    const { machine, exec, clock, settlements } = setup({ settleFailures: 1 });
    commandsTake(machine!, clock, 10_000);
    expect(await exec({ command: "true" })).toMatchObject({ exitCode: 0 });
    expect(settlements).toEqual([]);
    await exec({ command: "true" }, "call-2");
    expect(settlements.map((s) => [s.settlementId, s.runSeconds])).toEqual([
      ["interval-1", "10"],
      ["interval-2", "10"],
    ]);
  });

  it("入待机那一笔报失败：约 alarm 重报，机器停着也能结清（不等下次有人用）", async () => {
    const { exec, idle, controller, alarms, settlements, clock } = setup({ settleFailures: 1 });
    await exec({ command: "true" });
    await controller.runEnded("run-1");
    await idle();
    expect(settlements).toEqual([]);
    expect(alarms.at(-1)).toBe(clock.nowMs + 60_000);
    await idle(60_000);
    expect(settlements.map((s) => s.runSeconds)).toEqual(["300"]);
  });

  it("起机失败：机器已停，结清这段，之后不再计费", async () => {
    const { machine, exec, saved } = setup();
    machine!.script = { bootFails: true };
    await exec({ command: "ls" });
    expect(saved()?.metering?.openSinceMs).toBeNull();
  });
});

describe("云电脑熔断（SIGLA-2202，ADR-0255 §8）", () => {
  it("熔断时新调用回 computer_unavailable：不起机、不跑命令、不开计费区间", async () => {
    const { machine, exec, saved, settlements } = setup({ circuitOpen: true });
    expect(await exec({ command: "echo hi" })).toMatchObject({
      error: "computer_unavailable",
    });
    expect(machine?.state()).toMatchObject({ boots: 0, execs: [] });
    expect(saved()?.metering?.openSinceMs ?? null).toBeNull();
    expect(settlements).toEqual([]);
  });

  it("文件工具同样被熔断挡下（唤醒路径共用）", async () => {
    const { machine, controller } = setup({ circuitOpen: true });
    const result = await controller.readFile({
      botId: BOT,
      runId: "run-1",
      toolCallId: "call-1",
      input: { path: "notes.txt" },
      account: ACCOUNT,
      source: "user",
    });
    expect(result).toMatchObject({ error: "computer_unavailable" });
    expect(machine?.state()).toMatchObject({ boots: 0, execs: [] });
  });

  it("已在跑的命令跑完：熔断在调用开始之后翻转，不影响这一次的结果", async () => {
    const { machine, exec, circuit } = setup();
    // 命令执行挂住，等用例翻转熔断后再放行。
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const run = machine!.exec.bind(machine);
    machine!.exec = async (request) => {
      await gate;
      return run(request);
    };

    const running = exec({ command: "echo hi" });
    for (let attempt = 0; attempt < 200 && machine!.state().boots === 0; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(machine!.state().boots).toBe(1);
    circuit.open = true;
    release();

    expect(await running).toMatchObject({ exitCode: 0 });
    expect(machine!.state().execs).toHaveLength(1);
  });

  it("熔断解除后下一次调用照常起机（每次调用前现读）", async () => {
    const { machine, exec, circuit } = setup({ circuitOpen: true });
    expect(await exec({ command: "echo hi" })).toMatchObject({ error: "computer_unavailable" });
    circuit.open = false;
    expect(await exec({ command: "echo hi" }, "call-2")).toMatchObject({ exitCode: 0 });
    expect(machine!.state().boots).toBe(1);
  });
});

describe("ComputerController.exportArtifact（SIGLA-2203，ADR-0257 §8）", () => {
  const exportArtifact = (
    controller: ComputerController,
    input: unknown,
    maxBytes = 25 * 1024 * 1024,
  ) =>
    controller.exportArtifact({
      botId: BOT,
      runId: "run-1",
      toolCallId: "call-1",
      input,
      account: ACCOUNT,
      source: "user",
      maxBytes,
    });

  it("png：卡片带展示字段，字节交给 R2 去向（mime / 大小 / 内容）", async () => {
    const { controller, machine, uploads } = setup();
    machine!.script = { fileContents: { [`/workspace/${BOT}/funding.png`]: "PNGDATA" } };

    const result = await exportArtifact(controller, {
      path: "funding.png",
      title: "Funding",
    });

    expect(result).toMatchObject({
      cards: [
        {
          kind: "computer.artifact",
          name: "Funding",
          fileName: "funding.png",
          mime: "image/png",
          sizeBytes: 7,
          preview: true,
          executionTarget: { kind: "computer" },
        },
      ],
    });
    expect(uploads).toHaveLength(1);
    expect(uploads[0]).toMatchObject({
      fileName: "funding.png",
      mime: "image/png",
      sizeBytes: 7,
      bytes: "PNGDATA",
    });
    expect(machine!.state().boots).toBe(1);
  });

  it("svg 栅格化为 png：文件名换扩展名、mime image/png", async () => {
    const { controller, machine, uploads } = setup();
    machine!.script = { fileContents: { [`/workspace/${BOT}/chart.svg`]: "<svg/>" } };

    const result = await exportArtifact(controller, { path: "chart.svg" });

    expect(result).toMatchObject({
      cards: [{ name: "chart.png", fileName: "chart.png", mime: "image/png", preview: true }],
    });
    expect(uploads[0]?.bytes).toBe("PNG\u0000<svg/>");
  });

  it("清单外的类型：artifact_rejected，不唤醒机器、不写 R2", async () => {
    const { controller, machine, uploads } = setup();
    const result = await exportArtifact(controller, { path: "data.zip" });
    expect(result).toMatchObject({ error: "artifact_rejected" });
    expect(uploads).toEqual([]);
    expect(machine!.state().boots).toBe(0);
  });

  it("越界路径 / 不存在都按封闭错误码回，不写 R2", async () => {
    const { controller, machine, uploads } = setup();
    machine!.script = { fileContents: { [`/workspace/${BOT}/notes`]: "x" } };
    expect(await exportArtifact(controller, { path: "../../etc/passwd.csv" })).toMatchObject({
      error: "invalid_input",
    });
    expect(await exportArtifact(controller, { path: "missing.csv" })).toMatchObject({
      error: "path_not_found",
    });
    expect(uploads).toEqual([]);
  });

  it("文件超过单文件上限：artifact_rejected，不调 R2", async () => {
    const { controller, machine, uploads } = setup();
    machine!.script = { fileContents: { [`/workspace/${BOT}/big.csv`]: "a,b\n1,2\n" } };
    const result = await exportArtifact(controller, { path: "big.csv" }, 4);
    expect(result).toMatchObject({ error: "artifact_rejected" });
    expect(uploads).toEqual([]);
  });

  it("没配置容器：computer_unavailable（不静默降级成假机器）", async () => {
    const { controller } = setup({ machine: null });
    expect(await exportArtifact(controller, { path: "a.png" })).toMatchObject({
      error: "computer_unavailable",
    });
  });
});

describe("重置云电脑（SIGLA-2206，ADR-0254 §7）", () => {
  it("销毁实例、删 snapshot 与 R2 备份，状态清空 =「没有电脑」；产物不在此层删", async () => {
    const { machine, controller, exec, idle, reset, saved, statuses } = setup();
    await exec({ command: "touch /workspace/shared/a" });
    await controller.runEnded("run-1");
    await idle();
    expect(machine!.state()).toMatchObject({
      running: false,
      snapshots: ["snapshot-2"],
      backups: ["backup-1"],
    });

    await reset();
    expect(machine!.state()).toMatchObject({ running: false, snapshots: [], backups: [] });
    expect(saved()).toBeNull();
    expect(statuses.at(-1)).toBe("none");
  });

  it("在跑的命令回 computer_reset（不是意外中断），Run 的收尾不再把状态写回来", async () => {
    const { machine, controller, reset, saved } = setup();
    machine!.script = { commands: { "sleep 60": { waitForKill: true } } };
    const running = controller.exec({
      botId: BOT,
      runId: "run-1",
      toolCallId: "c1",
      input: { command: "sleep 60" },
      account: ACCOUNT,
      source: "user",
    });
    await new Promise((resolve) => setTimeout(resolve, 10));
    await reset();
    expect(await running).toMatchObject({ error: "computer_reset" });
    expect(saved()).toBeNull();
  });

  it("重置标记只消耗一次：下次唤醒带 environment.rebuilt reset，再下一次不带", async () => {
    const { exec, reset } = setup();
    await exec({ command: "true" });
    await reset();
    expect(await exec({ command: "true" }, "c2")).toMatchObject({
      exitCode: 0,
      environment: { rebuilt: true, reason: "reset" },
    });
    expect(await exec({ command: "true" }, "c3")).toMatchObject({ exitCode: 0 });
  });

  it("幂等：没有电脑时再重置也成功（不抛、仍无状态）", async () => {
    const { reset, saved, machine } = setup();
    await reset();
    await reset();
    expect(saved()).toBeNull();
    expect(machine!.state().boots).toBe(0);
  });
});
