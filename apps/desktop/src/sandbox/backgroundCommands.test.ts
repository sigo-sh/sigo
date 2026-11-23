// 后台命令的落盘日志与生命周期（SIGLA-2256，规格 §5.4.1，ADR-0277 §3 / §4）：真子进程 + 假沙箱（`sh` 垫片代替
// `sigla-sandbox-spawn` + `sandbox-exec`，假 `sigla-procs` 不杀任何东西）。真 Seatbelt、崩溃回收与残留扫描在
// `backgroundCommands.darwin.test.ts`。
//
// 只断言外部可观察行为：start / output / stop / list / undelivered 的返回、目录有没有被清掉。
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { DESKTOP_BACKGROUND_RETENTION_MS } from "@sigla/execution-target/server";

import type { BackgroundFinished } from "../executor/ports";
import { createBackgroundStore, type BackgroundStoreOptions } from "./backgroundCommands";

let root: string;
let shim: string;
let procs: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "sigla-background-test-"));
  // 参数 = [-p, profile, /bin/zsh, -lc, command]：丢掉前四个，用 sh 跑命令（不依赖 zsh / Seatbelt）。
  shim = join(root, "fake-sandbox-exec");
  writeFileSync(shim, '#!/bin/sh\nshift 4\nexec /bin/sh -c "$1"\n');
  chmodSync(shim, 0o755);
  procs = join(root, "fake-procs");
  writeFileSync(procs, "#!/bin/sh\necho '{\"killed\":0}'\n");
  chmodSync(procs, 0o755);
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function store(overrides: Partial<BackgroundStoreOptions> = {}) {
  return createBackgroundStore({
    dir: join(root, "background"),
    spawnPath: "/bin/sh",
    sandboxExec: shim,
    profile: "(version 1)",
    env: { PATH: "/usr/bin:/bin" },
    procsPath: procs,
    killGraceMs: 200,
    ...overrides,
  });
}

function finishedOf(target: ReturnType<typeof store>): Promise<BackgroundFinished> {
  return new Promise((resolve) => target.onFinished(resolve));
}

describe("后台命令存储（SIGLA-2256）", () => {
  it("启动立即回 id；输出落盘可读（无游标 = 尾部，有游标 = 增量）；自己退出 → exited + 退出码，待补交", async () => {
    const commands = store();
    const done = finishedOf(commands);
    const started = await commands.start({
      command: "printf 'hello\\n'; printf 'world\\n'; exit 3",
      cwd: root,
      botId: "bot-1",
    });
    expect(started).toMatchObject({ ok: true });
    if (!started.ok) return;
    expect(commands.running().map((item) => item.commandId)).toEqual([started.commandId]);
    const finished = await done;
    expect(finished).toMatchObject({
      commandId: started.commandId,
      state: "exited",
      exitCode: 3,
      killedReason: null,
    });
    expect(commands.running()).toEqual([]);
    expect(commands.output("bot-1", started.commandId, null)).toMatchObject({
      state: "exited",
      exitCode: 3,
      output: "hello\nworld\n",
      nextCursor: 12,
      skippedBytes: 0,
    });
    const first = commands.output("bot-1", started.commandId, 6);
    expect(first).toMatchObject({ output: "world\n", nextCursor: 12 });
    expect(commands.output("bot-1", started.commandId, 12)).toMatchObject({
      output: "",
      nextCursor: 12,
    });
    expect(commands.undelivered().map((item) => item.commandId)).toEqual([started.commandId]);
    commands.markDelivered(started.commandId);
    expect(commands.undelivered()).toEqual([]);
  });

  it("归属：别的 bot 读 / 停 / 列都看不到（null / 不列）", async () => {
    const commands = store();
    const done = finishedOf(commands);
    const started = await commands.start({ command: "echo hi", cwd: root, botId: "bot-1" });
    if (!started.ok) throw new Error("start failed");
    await done;
    expect(commands.output("bot-2", started.commandId, null)).toBeNull();
    expect(await commands.stop(started.commandId, "bot", "bot-2")).toBeNull();
    expect(commands.list("bot-2")).toEqual([]);
    expect(commands.list("bot-1").map((item) => item.commandId)).toEqual([started.commandId]);
    // 不认识的 id（含路径穿越形状）一律 null
    expect(commands.output("bot-1", "../etc", null)).toBeNull();
  });

  it("上限：在跑满额 → background_limit，不起进程", async () => {
    const commands = store({ maxRunning: 1 });
    const first = await commands.start({ command: "sleep 5", cwd: root, botId: "bot-1" });
    expect(first.ok).toBe(true);
    expect(await commands.start({ command: "echo no", cwd: root, botId: "bot-1" })).toEqual({
      ok: false,
      error: "background_limit",
    });
    await commands.stopAll("disabled");
  });

  it("上限对同时放行的两条也成立：起进程期间占着名额", async () => {
    const commands = store({ maxRunning: 1 });
    const [a, b] = await Promise.all([
      commands.start({ command: "sleep 5", cwd: root, botId: "bot-1" }),
      commands.start({ command: "sleep 5", cwd: root, botId: "bot-1" }),
    ]);
    expect([a.ok, b.ok].sort()).toEqual([false, true]);
    await commands.stopAll("disabled");
  });

  it("自己退出后收尾期间来的停止不改写终态（仍记 exited + 退出码）", async () => {
    // 残留扫描慢一点（1 s），把「已退出、还在收尾」的窗口拉开。
    const slowProcs = join(root, "slow-procs");
    writeFileSync(slowProcs, "#!/bin/sh\nsleep 1\necho '{\"killed\":0}'\n");
    chmodSync(slowProcs, 0o755);
    const commands = store({ procsPath: slowProcs });
    const done = finishedOf(commands);
    const started = await commands.start({ command: "exit 7", cwd: root, botId: "bot-1" });
    if (!started.ok) throw new Error("start failed");
    await new Promise((resolve) => setTimeout(resolve, 500));
    void commands.stopAll("disabled");
    expect(await done).toMatchObject({ state: "exited", exitCode: 7, killedReason: null });
  });

  it("各终态的 killedReason：停止 → stopped；6 h 到点 → max_duration；整体回收按原因（disabled / removed / …）", async () => {
    const stopped = store();
    const a = await stopped.start({ command: "sleep 30", cwd: root, botId: "bot-1" });
    if (!a.ok) throw new Error("start failed");
    expect(await stopped.stop(a.commandId, "bot", "bot-1")).toMatchObject({
      state: "killed",
      killedReason: "stopped",
      exitCode: null,
    });

    const timed = store({ maxDurationMs: 200 });
    const timedDone = finishedOf(timed);
    await timed.start({ command: "sleep 30", cwd: root, botId: "bot-1" });
    expect(await timedDone).toMatchObject({ state: "killed", killedReason: "max_duration" });

    for (const reason of [
      "disabled",
      "removed",
      "desktop_unavailable",
      "capability_disabled",
    ] as const) {
      const all = store();
      const reasons: string[] = [];
      all.onFinished((finished) => reasons.push(finished.killedReason ?? "none"));
      await all.start({ command: "sleep 30", cwd: root, botId: "bot-1" });
      await all.start({ command: "sleep 30", cwd: root, botId: "bot-2" });
      await all.stopAll(reason);
      expect(reasons).toEqual([reason, reason]);
      expect(all.running()).toEqual([]);
    }
  });

  it("日志上限保头尾：头写满后转尾段轮转，中段丢弃；游标落进丢掉的区间报 skippedBytes", async () => {
    // 缩小的上限：头 8 字节 + 尾 2 段 × 8 字节（真上限 = 32 MiB + 4 × 8 MiB = 64 MiB）。
    const commands = store({ headMaxBytes: 8, segmentBytes: 8, tailSegments: 2 });
    const done = finishedOf(commands);
    const text = "ABCDEFGH" + "0123456789".repeat(4) + "abcdefgh";
    const started = await commands.start({
      command: `printf '${text}'`,
      cwd: root,
      botId: "bot-1",
    });
    if (!started.ok) throw new Error("start failed");
    await done;
    const total = text.length;
    // 从头读：只拿到头文件那 8 字节，下一游标停在头末尾。
    expect(commands.output("bot-1", started.commandId, 0)).toMatchObject({
      output: "ABCDEFGH",
      nextCursor: 8,
      skippedBytes: 0,
    });
    // 从头末尾接着读：中段已丢，跳到保留的尾段开头。
    const next = commands.output("bot-1", started.commandId, 8);
    expect(next?.skippedBytes).toBeGreaterThan(0);
    expect(next?.nextCursor).toBe(total);
    expect(text.endsWith(next?.output ?? "x")).toBe(true);
    expect((next?.output.length ?? 0) <= 16).toBe(true);
    // 不给游标：最新的尾部。
    expect(commands.output("bot-1", started.commandId, null)?.output).toBe(next?.output);
  });

  it("多字节字符不被切坏：游标落在字符中间之前的那一段只回完整字符", async () => {
    const commands = store();
    const done = finishedOf(commands);
    const started = await commands.start({
      command: "printf '你好世界'",
      cwd: root,
      botId: "bot-1",
    });
    if (!started.ok) throw new Error("start failed");
    await done;
    expect(commands.output("bot-1", started.commandId, 0)).toMatchObject({
      output: "你好世界",
      nextCursor: 12,
    });
    expect(commands.output("bot-1", started.commandId, 3)).toMatchObject({ output: "好世界" });
  });

  it("游标不卡死、不漂移：头文件正好切在多字节字符中间时跳过半截；坏字节按 1 字节计", async () => {
    // 头 4 字节：「你」(3) + 「好」的第 1 字节 —— 头文件末尾切在「好」中间。
    const commands = store({ headMaxBytes: 4, segmentBytes: 64, tailSegments: 2 });
    const done = finishedOf(commands);
    const started = await commands.start({
      command: "printf '你好\\377世界'",
      cwd: root,
      botId: "bot-1",
    });
    if (!started.ok) throw new Error("start failed");
    await done;
    const first = commands.output("bot-1", started.commandId, 0);
    expect(first).toMatchObject({ output: "你", nextCursor: 3 });
    const second = commands.output("bot-1", started.commandId, 3);
    expect(second?.nextCursor).toBe(4);
    const rest = commands.output("bot-1", started.commandId, 4);
    expect(rest?.output.endsWith("世界")).toBe(true);
    // 2 字节「好」余下 + 1 坏字节 + 6 字节「世界」= 共 13 字节
    expect(rest?.nextCursor).toBe(13);
  });

  it("24 h 清理：结束且已交给 DO 的过了保留期就看不到并删目录；没交出去的留着等补交", async () => {
    let now = Date.parse("2026-11-11T00:00:00.000Z");
    const commands = store({ now: () => now });
    const delivered = finishedOf(commands);
    const a = await commands.start({ command: "echo a", cwd: root, botId: "bot-1" });
    if (!a.ok) throw new Error("start failed");
    await delivered;
    commands.markDelivered(a.commandId);
    const pending = finishedOf(commands);
    const b = await commands.start({ command: "echo b", cwd: root, botId: "bot-1" });
    if (!b.ok) throw new Error("start failed");
    await pending;
    now += DESKTOP_BACKGROUND_RETENTION_MS + 60_000;
    expect(commands.output("bot-1", a.commandId, null)).toBeNull();
    expect(commands.list("bot-1")).toEqual([]);
    expect(existsSync(join(root, "background", a.commandId))).toBe(false);
    // 没回执的那条：模型看不到了，但终态仍待补交（DO 回执前不删）。
    expect(existsSync(join(root, "background", b.commandId))).toBe(true);
    expect(commands.undelivered().map((item) => item.commandId)).toEqual([b.commandId]);
  });

  it("执行器重启（崩溃 / 退出）：上次留下的 running 补记 app_quit；已请求过的回收原因照记", async () => {
    const first = store();
    const a = await first.start({ command: "sleep 30", cwd: root, botId: "bot-1" });
    if (!a.ok) throw new Error("start failed");
    const pid = first.running()[0]!.pgid;
    // 模拟崩溃：新的执行器（新 store 实例）接手同一个目录。
    const second = store();
    expect(await second.recover()).toBe(1);
    expect(second.undelivered()).toEqual([
      expect.objectContaining({
        commandId: a.commandId,
        state: "killed",
        killedReason: "app_quit",
      }),
    ]);
    // 假 procs 不杀进程：测试自己收尾。
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      // 已经没了
    }
  });
});
