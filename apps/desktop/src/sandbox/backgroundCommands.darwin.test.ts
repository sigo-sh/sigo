// darwin-only（SIGLA-2256，规格 §5.4.1，ADR-0277 §4）：真 `sandbox-exec` + 真 disclaim 启动器 + 真 `/bin/zsh -lc` + 真
// `sigla-procs`。需要先 `node native/build.mjs`；本机缺原生件时整组跳过，CI 的 macOS runner 设 `SIGLA_REQUIRE_DARWIN_SANDBOX=1`
// 缺件即失败。
//
// 只断言外部可观察行为：执行器崩溃 / Sigla 退出后（新实例接手同一目录）整组回收 + 按标记文件扫出 `setsid` 逃逸进程、补记
// `app_quit`；停止时同样扫残留。
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createBackgroundStore } from "./backgroundCommands";
import { sandboxEnv } from "./sandboxLauncher";

const BUILD = fileURLToPath(new URL("../../native/build/", import.meta.url));
const SPAWN = join(BUILD, "sigla-sandbox-spawn");
const PROCS = join(BUILD, "sigla-procs");

const READY = process.platform === "darwin" && existsSync(SPAWN) && existsSync(PROCS);

if (!READY && process.env["SIGLA_REQUIRE_DARWIN_SANDBOX"] === "1")
  throw new Error(`darwin 后台命令子集缺原生件：${SPAWN} / ${PROCS}（先跑 node native/build.mjs）`);

const PROFILE = "(version 1)\n(allow default)";

function store(dir: string) {
  return createBackgroundStore({
    dir,
    spawnPath: SPAWN,
    profile: PROFILE,
    env: sandboxEnv(process.env),
    procsPath: PROCS,
    killGraceMs: 500,
  });
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitFor(check: () => boolean, timeoutMs = 5_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (check()) return true;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return check();
}

/** 后台 perl 立刻 `setsid` 脱离进程组（继承 fd 3），pid 写进文件；外层 shell 留着跑。 */
function escapingCommand(pidFile: string): string {
  return `/usr/bin/perl -MPOSIX -e 'POSIX::setsid(); open(F, ">", "${pidFile}"); print F $$; close F; sleep 60' >/dev/null 2>&1 & echo started; sleep 60`;
}

describe.runIf(READY)("后台命令 × 真 Seatbelt（darwin-only，SIGLA-2256）", () => {
  let root: string;

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "sigla-background-darwin-"));
  });

  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("在沙箱里跑、输出落盘可读；停止 → 整组回收 + 残留扫描杀掉 setsid 逃逸进程", async () => {
    const pidFile = join(root, "stop.pid");
    const commands = store(join(root, "stop"));
    const started = await commands.start({
      command: escapingCommand(pidFile),
      cwd: root,
      botId: "bot-1",
    });
    if (!started.ok) throw new Error(`start failed: ${JSON.stringify(started)}`);
    expect(await waitFor(() => existsSync(pidFile) && readFileSync(pidFile, "utf8") !== "")).toBe(
      true,
    );
    const escaped = Number(readFileSync(pidFile, "utf8"));
    expect(
      await waitFor(() => commands.output("bot-1", started.commandId, 0)?.output === "started\n"),
    ).toBe(true);
    expect(await commands.stop(started.commandId, "desktop", null)).toMatchObject({
      state: "killed",
      killedReason: "stopped",
    });
    expect(await waitFor(() => !alive(escaped))).toBe(true);
  });

  it("执行器崩溃 / Sigla 退出：新实例接手时按标记文件杀掉整组与逃逸进程，补记 app_quit 待补交", async () => {
    const dir = join(root, "crash");
    const pidFile = join(root, "crash.pid");
    const crashed = store(dir);
    const started = await crashed.start({
      command: escapingCommand(pidFile),
      cwd: root,
      botId: "bot-1",
    });
    if (!started.ok) throw new Error("start failed");
    expect(await waitFor(() => existsSync(pidFile) && readFileSync(pidFile, "utf8") !== "")).toBe(
      true,
    );
    const escaped = Number(readFileSync(pidFile, "utf8"));
    const leader = crashed.running()[0]!.pgid;
    // main 兜底：执行器没了，整组 SIGKILL（逃出组的那个还活着）。
    process.kill(-leader, "SIGKILL");
    expect(await waitFor(() => !alive(leader))).toBe(true);
    expect(alive(escaped)).toBe(true);
    // 下次启动的执行器（新实例）接手同一目录。
    const next = store(dir);
    expect(await next.recover()).toBe(1);
    expect(await waitFor(() => !alive(escaped))).toBe(true);
    expect(next.undelivered()).toEqual([
      expect.objectContaining({
        commandId: started.commandId,
        state: "killed",
        killedReason: "app_quit",
      }),
    ]);
    expect(next.list("bot-1")[0]).toMatchObject({ state: "killed", killedReason: "app_quit" });
  });
});
