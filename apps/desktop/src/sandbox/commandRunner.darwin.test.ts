// darwin-only（SIGLA-2255，规格 §5.4 / §12 C2）：真 `sandbox-exec` + 真 disclaim 启动器 + 真 `/bin/zsh -lc`。
// 需要先 `node native/build.mjs`（`pnpm -F desktop build` 会编）。本机缺原生件时整组跳过；CI 的 macOS runner 设
// `SIGLA_REQUIRE_DARWIN_SANDBOX=1`，缺件即失败，不许静默跳过。
//
// 只断言外部可观察行为：环境净化、超时整组回收（已产生的输出仍在）、double-fork + setsid 逃逸被残留扫描找到并杀掉。
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { desktopSandboxProfile } from "@sigla/execution-target/server";

import { createCommandRun, type CommandRunnerOptions } from "./commandRunner";
import { sandboxEnv } from "./sandboxLauncher";

const BUILD = fileURLToPath(new URL("../../native/build/", import.meta.url));
const SPAWN = join(BUILD, "sigla-sandbox-spawn");
const PROCS = join(BUILD, "sigla-procs");

const READY = process.platform === "darwin" && existsSync(SPAWN) && existsSync(PROCS);

if (!READY && process.env["SIGLA_REQUIRE_DARWIN_SANDBOX"] === "1")
  throw new Error(`darwin 命令子集缺原生件：${SPAWN} / ${PROCS}（先跑 node native/build.mjs）`);

/** 只有 `(allow default)` 的 profile：本组只验命令执行与回收，H2 的拒绝面在 `sandbox.darwin.test.ts`。 */
const PROFILE = "(version 1)\n(allow default)";

function runner(overrides: Partial<CommandRunnerOptions> = {}) {
  return createCommandRun({
    spawnPath: SPAWN,
    procsPath: PROCS,
    profile: PROFILE,
    env: sandboxEnv(process.env),
    ...overrides,
  });
}

/** 等到 pid 从进程表消失（SIGKILL 后可能有一小段回收窗口）。 */
async function waitGone(pid: number, timeoutMs = 5_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      process.kill(pid, 0);
    } catch {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return false;
}

describe.runIf(READY)("命令沙箱 × 真 Seatbelt（darwin-only，SIGLA-2255）", () => {
  let root: string;

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "sigla-command-test-"));
  });

  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("环境净化：ELECTRON_* / NODE_OPTIONS / Sigla 变量都不进登录 shell", async () => {
    const run = runner({
      env: sandboxEnv({
        ...process.env,
        ELECTRON_RUN_AS_NODE: "1",
        NODE_OPTIONS: "--inspect",
        SIGLA_SECRET: "should-not-leak",
      }),
    });
    const result = await run(
      { command: "env", cwd: root, timeoutSec: 30 },
      new AbortController().signal,
    );
    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") return;
    expect(result.exitCode).toBe(0);
    expect(result.output).not.toContain("ELECTRON_RUN_AS_NODE");
    expect(result.output).not.toContain("NODE_OPTIONS");
    expect(result.output).not.toContain("should-not-leak");
  });

  it("超时：整组回收，已产生的输出还在，退出码是信号值", async () => {
    const run = runner();
    const startedAt = Date.now();
    const result = await run(
      { command: "echo before-timeout; sleep 30", cwd: root, timeoutSec: 1 },
      new AbortController().signal,
    );
    const elapsed = Date.now() - startedAt;
    expect(result.kind).toBe("timeout");
    if (result.kind !== "timeout") return;
    expect(result.output).toContain("before-timeout");
    expect(result.leftoverProcesses).toBe(0);
    // 1 s 到点 + 5 s 宽限之内收尾（不能拖到 sleep 30 自然结束）。
    expect(elapsed).toBeLessThan(8_000);
  });

  it("double-fork + setsid 逃逸：残留扫描按继承的 fd 找到并 SIGKILL，标 leftoverProcesses", async () => {
    const pidFile = join(root, "escaped.pid");
    const run = runner();
    const result = await run(
      {
        // 后台 perl 立刻 setsid 脱离进程组；父 shell 随即退出。它继承 fd 3，所以扫描找得到。
        command: `/usr/bin/perl -MPOSIX -e 'POSIX::setsid(); open(F, ">", "${pidFile}"); print F $$; close F; sleep 30' >/dev/null 2>&1 & sleep 0.5`,
        cwd: root,
        timeoutSec: 10,
      },
      new AbortController().signal,
    );
    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") return;
    expect(result.leftoverProcesses).toBeGreaterThanOrEqual(1);
    const pid = Number(readFileSync(pidFile, "utf8").trim());
    expect(pid).toBeGreaterThan(0);
    expect(await waitGone(pid)).toBe(true);
  });

  it("正常结束也整组回收：后台子进程不留在本机", async () => {
    const pidFile = join(root, "background.pid");
    const run = runner();
    const result = await run(
      {
        command: `sleep 30 & echo $! > "${pidFile}"; echo started`,
        cwd: root,
        timeoutSec: 30,
      },
      new AbortController().signal,
    );
    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") return;
    expect(result.output).toContain("started");
    const pid = Number(readFileSync(pidFile, "utf8").trim());
    expect(pid).toBeGreaterThan(0);
    expect(await waitGone(pid)).toBe(true);
  });

  it("停止信号：整组回收并回 stopped（已产生的输出保留）", async () => {
    const controller = new AbortController();
    const run = runner();
    const pending = run(
      { command: "echo started; sleep 30", cwd: root, timeoutSec: 60 },
      controller.signal,
    );
    await new Promise((resolve) => setTimeout(resolve, 300));
    controller.abort();
    const result = await pending;
    expect(result.kind).toBe("stopped");
    if (result.kind !== "stopped") return;
    expect(result.output).toContain("started");
  });

  it("写文件后读回：命令能正常用登录 shell 的工具链（S12 的 git / brew 前缀子集）", async () => {
    writeFileSync(join(root, "note.txt"), "hello\n");
    const run = runner();
    const result = await run(
      { command: "cat note.txt && git --version", cwd: root, timeoutSec: 30 },
      new AbortController().signal,
    );
    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") return;
    expect(result.exitCode).toBe(0);
    expect(result.output).toContain("hello");
    expect(result.output).toMatch(/git version \d/);
  });

  it("S12：黑名单 profile 下 Homebrew / pyenv / nvm / conda / git / docker CLI 可用（本机没装记 absent）", async () => {
    const home = homedir();
    const userData = join(home, "Library", "Application Support", "Sigla");
    const chrome = join(home, "Library", "Application Support", "Google", "Chrome");
    const profile = desktopSandboxProfile({
      appBundles: ["/Applications/Sigla.app", "/Applications/Sigla Testnet.app"],
      userDataDirs: [userData],
      chromeDataRoot: chrome,
      extensionIds: ["pcflfndmpelhmmoddkcdideaikohebgb"],
      nativeMessagingManifests: [
        join(chrome, "NativeMessagingHosts", "pro.sigla.desktop.testnet.relay.json"),
      ],
      socketDirs: [join(userData, "relay")],
      appleEventTargets: ["pro.sigla.desktop.testnet"],
      allowedExecutables: [],
    });
    const run = createCommandRun({
      spawnPath: SPAWN,
      procsPath: PROCS,
      profile,
      env: sandboxEnv(process.env),
    });
    // 逐个 CLI：缺命令记 absent，不当失败；装了的必须能跑出版本号。
    const result = await run(
      {
        command: [
          "for tool in brew pyenv nvm conda git docker; do",
          '  if ! command -v "$tool" >/dev/null 2>&1; then echo "$tool: absent"; continue; fi',
          '  echo "$tool: $(command -v "$tool")";',
          '  "$tool" --version 2>&1 | head -1;',
          "done",
        ].join("\n"),
        cwd: root,
        timeoutSec: 60,
      },
      new AbortController().signal,
    );
    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") return;
    expect(result.exitCode).toBe(0);
    // git 在 macOS 上一定有（Xcode CLT）；其余按本机安装情况。
    expect(result.output).toMatch(/git: .+\n.*git version \d/);
    for (const tool of ["brew", "pyenv", "nvm", "conda", "docker"]) {
      expect(result.output).toMatch(new RegExp(`${tool}: (absent|/)`));
    }
  });
});
