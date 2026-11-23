import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { closeSync, fstatSync, openSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { CommandRunOutcome, CommandsPort } from "../executor/ports";

/**
 * 命令的沙箱启动器（规格 `docs/bot/desktop-node.md` §5.4，ADR-0274 §8，SIGLA-2255）：桌面节点里**唯一能起命令子进程的模块**。
 *
 *   sigla-sandbox-spawn /usr/bin/sandbox-exec -p <H2 profile> /bin/zsh -lc <command>
 *
 * - `detached: true`（Node 在子进程里 `setsid`）让整条命令自成会话 / 进程组：超时、停止、Run 取消都整组
 *   SIGTERM → 5 s → SIGKILL；正常结束后组里若还有后台进程也整组回收，命令结束后不留常驻进程；
 * - stdin `/dev/null`，stdout / stderr 合并；执行器侧硬上限 4 MiB（保头 2 MiB + 尾 2 MiB，超了标 `truncated`）；
 * - 环境只给净化过的一份（不带 `ELECTRON_*` / `NODE_OPTIONS` / Sigla 自己的变量）；
 * - 子进程另带一个继承的 fd 3（本次命令专属的临时文件）：子孙进程继承它，double-fork + `setsid` 逃出进程组也关不掉，
 *   结束后由 `sigla-procs` 按「谁还开着这个文件」扫出逃逸进程并 SIGKILL。🔴 macOS 26 的 `KERN_PROCARGS2` 不再返回
 *   环境区（实测同 uid 直系子进程也只回 argv），环境变量标记在 `ps` / sysctl 两条路都不可用。
 */

export interface CommandRunnerOptions {
  /** `sigla-sandbox-spawn` 的路径。 */
  readonly spawnPath: string;
  /** `sandbox-exec` 的位置（测试可换）。 */
  readonly sandboxExec?: string;
  /** `desktopSandboxProfile` 生成的 profile 文本。 */
  readonly profile: string;
  /** 净化过的环境（`sandboxEnv`）。 */
  readonly env: Readonly<Record<string, string>>;
  /** `sigla-procs`（残留扫描 / 清理）。 */
  readonly procsPath: string;
  /** 沙箱起不来的判定退出码（同 `sandboxLauncher`）。 */
  readonly unavailableExitCodes?: ReadonlyMap<number, string>;
}

/** 执行器侧硬上限：头尾各留一半。 */
const OUTPUT_CAP_BYTES = 4 * 1024 * 1024;
const OUTPUT_HEAD_BYTES = OUTPUT_CAP_BYTES / 2;
const OUTPUT_TAIL_BYTES = OUTPUT_CAP_BYTES / 2;
/** 整组回收：SIGTERM 后等多久再 SIGKILL（规格 §5.4）。 */
export const COMMAND_KILL_GRACE_MS = 5_000;
/** 正常结束后回收组里剩余后台进程：给 SIGTERM 的宽限（不给 5 s，免得每条命令都多等）。 */
const NORMAL_KILL_GRACE_MS = 100;
/** 等子进程 close 的上限（SIGKILL 之后仍不关就只能放弃等）。 */
const CLOSE_WAIT_MS = 7_000;
/** 残留扫描的时限。 */
const SCAN_TIMEOUT_MS = 5_000;

const UNAVAILABLE_EXIT_CODES = new Map<number, string>([
  [65, "profile_rejected"],
  [71, "helper_exec_failed"],
  [112, "spawn_failed"],
]);

/** 合并 stdout / stderr 的累加器：头 2 MiB + 尾 2 MiB。 */
class OutputAccumulator {
  private readonly head: Buffer[] = [];
  private headBytes = 0;
  private tail = Buffer.alloc(0);
  private totalBytes = 0;

  push(chunk: Buffer): void {
    this.totalBytes += chunk.length;
    let rest = chunk;
    if (this.headBytes < OUTPUT_HEAD_BYTES) {
      const take = Math.min(OUTPUT_HEAD_BYTES - this.headBytes, rest.length);
      this.head.push(rest.subarray(0, take));
      this.headBytes += take;
      rest = rest.subarray(take);
    }
    if (rest.length === 0) return;
    this.tail = Buffer.concat([this.tail, rest]);
    if (this.tail.length > OUTPUT_TAIL_BYTES)
      this.tail = this.tail.subarray(this.tail.length - OUTPUT_TAIL_BYTES);
  }

  get truncated(): boolean {
    return this.totalBytes > OUTPUT_CAP_BYTES;
  }

  text(): string {
    const head = Buffer.concat(this.head).toString("utf8");
    if (!this.truncated) return head + this.tail.toString("utf8");
    return `${head}\n…[output truncated at 4 MiB]…\n${this.tail.toString("utf8")}`;
  }
}

export function createCommandRun(options: CommandRunnerOptions): CommandsPort["run"] {
  const unavailableCodes = options.unavailableExitCodes ?? UNAVAILABLE_EXIT_CODES;
  return (request, signal) =>
    new Promise<CommandRunOutcome>((resolve) => {
      if (signal.aborted) {
        resolve(stoppedOutcome("", 0, false, 0));
        return;
      }
      const markerPath = join(tmpdir(), `sigla-command-${randomUUID()}`);
      const markerFd = openSync(markerPath, "w", 0o600);
      const markerStat = fstatSync(markerFd);
      const marker = `${String(markerStat.dev)}:${String(markerStat.ino)}`;
      const startedAt = Date.now();
      const output = new OutputAccumulator();
      let settled = false;
      let exitCode: number | null = null;
      let timedOut = false;
      let aborted = false;
      let spawnFailed: string | null = null;
      let unavailableReason: string | null = null;
      let timeoutTimer: NodeJS.Timeout | null = null;
      let killTimer: NodeJS.Timeout | null = null;
      let closeTimer: NodeJS.Timeout | null = null;

      const child = spawn(
        options.spawnPath,
        [
          options.sandboxExec ?? "/usr/bin/sandbox-exec",
          "-p",
          options.profile,
          "/bin/zsh",
          "-lc",
          request.command,
        ],
        {
          cwd: request.cwd,
          env: { ...options.env },
          // 自成会话 / 进程组（setsid）；stdin 走 /dev/null，stdout / stderr 合并读取；
          // fd 3 = 残留进程标记文件（子进程及其子孙继承）。
          detached: true,
          stdio: ["ignore", "pipe", "pipe", markerFd],
        },
      );
      // 父进程不再需要这个 fd：只留子进程那一份，残留扫描才不会命中执行器自己。
      closeSync(markerFd);
      unlinkSync(markerPath);

      const groupKill = (sig: NodeJS.Signals) => {
        const pid = child.pid;
        if (pid === undefined) return;
        try {
          process.kill(-pid, sig);
        } catch {
          // 组已经空了：忽略。
        }
      };

      const clearTimers = () => {
        if (timeoutTimer !== null) clearTimeout(timeoutTimer);
        if (killTimer !== null) clearTimeout(killTimer);
        if (closeTimer !== null) clearTimeout(closeTimer);
      };

      const finish = async (kind: "ok" | "timeout" | "stopped") => {
        if (settled) return;
        settled = true;
        clearTimers();
        signal.removeEventListener("abort", onAbort);
        if (spawnFailed !== null) {
          resolve({ kind: "unavailable", reason: spawnFailed });
          return;
        }
        if (unavailableReason !== null) {
          resolve({ kind: "unavailable", reason: unavailableReason });
          return;
        }
        const leftovers = await killLeftovers(options.procsPath, options.env, marker);

        resolve({
          kind,
          exitCode: exitCode ?? 0,
          output: output.text(),
          durationMs: Date.now() - startedAt,
          truncated: output.truncated,
          leftoverProcesses: leftovers,
        });
      };

      /** 整组 SIGTERM，5 s 后 SIGKILL；等 close 落定。 */
      const terminate = (kind: "timeout" | "stopped") => {
        if (timedOut || aborted || settled) return;
        if (kind === "timeout") timedOut = true;
        else aborted = true;
        groupKill("SIGTERM");
        killTimer = setTimeout(() => {
          groupKill("SIGKILL");
          // 组里都没了还收不到 close：按已产生的输出收尾（不无限等）。
          closeTimer = setTimeout(() => void finish(kind), CLOSE_WAIT_MS);
        }, COMMAND_KILL_GRACE_MS);
      };

      const onAbort = () => terminate("stopped");
      signal.addEventListener("abort", onAbort, { once: true });

      child.stdout?.on("data", (chunk: Buffer) => output.push(chunk));
      child.stderr?.on("data", (chunk: Buffer) => output.push(chunk));
      child.on("error", () => {
        spawnFailed = "spawn_missing";
        void finish("ok");
      });
      child.on("spawn", () => {
        // 从真正开跑算超时（spawn 成功才算）。
        timeoutTimer = setTimeout(
          () => terminate("timeout"),
          Math.max(1, request.timeoutSec) * 1_000,
        );
      });
      // 🔴 用 `exit` 而不是 `close`：后台子进程会继承 stdout / stderr 管道，`close` 要等它们全部退出才触发
      //（正是我们要回收的那批），会一直挂到命令超时。`exit` 在顶层进程退出时就到；留一小段排空输出再收尾。
      child.on("exit", (code, sig) => {
        if (timeoutTimer !== null) clearTimeout(timeoutTimer);
        exitCode = code ?? (sig === null ? 1 : 128 + signalNumber(sig));
        if (timedOut || aborted) {
          if (timeoutTimer !== null) clearTimeout(timeoutTimer);
          if (killTimer !== null) clearTimeout(killTimer);
          killTimer = setTimeout(() => void finish(timedOut ? "timeout" : "stopped"), 50);
          return;
        }
        const unavailable = unavailableCodes.get(exitCode);
        if (unavailable !== undefined) {
          unavailableReason = unavailable;
          killTimer = setTimeout(() => void finish("ok"), 50);
          return;
        }
        // 正常结束：组里若还有后台子进程，先 SIGTERM 再 SIGKILL，然后做残留扫描（逃出组的由扫描兜底）。
        groupKill("SIGTERM");
        killTimer = setTimeout(() => {
          groupKill("SIGKILL");
          closeTimer = setTimeout(() => void finish("ok"), 50);
        }, NORMAL_KILL_GRACE_MS);
      });
    });
}

/** 扫描并 SIGKILL 逃出进程组的残留进程（`sigla-procs kill <marker>`），回杀掉的条数。 */
async function killLeftovers(
  procsPath: string,
  env: Readonly<Record<string, string>>,
  marker: string,
): Promise<number> {
  return new Promise<number>((resolve) => {
    execFile(
      procsPath,
      ["kill", marker],
      { env: { ...env }, timeout: SCAN_TIMEOUT_MS },
      (error, stdout) => {
        if (error !== null) {
          resolve(0);
          return;
        }
        try {
          const value = JSON.parse(stdout.trim()) as { killed?: unknown };
          resolve(
            Number.isSafeInteger(value.killed) && (value.killed as number) >= 0
              ? (value.killed as number)
              : 0,
          );
        } catch {
          resolve(0);
        }
      },
    );
  });
}

function stoppedOutcome(
  output: string,
  durationMs: number,
  truncated: boolean,
  leftoverProcesses: number,
): CommandRunOutcome {
  return {
    kind: "stopped",
    exitCode: 0,
    output,
    durationMs,
    truncated,
    leftoverProcesses,
  };
}

/** `SIGTERM` → 15 之类（只用于 exit code）。 */
function signalNumber(sig: NodeJS.Signals): number {
  const numbers: Partial<Record<NodeJS.Signals, number>> = {
    SIGHUP: 1,
    SIGINT: 2,
    SIGQUIT: 3,
    SIGKILL: 9,
    SIGTERM: 15,
  };
  return numbers[sig] ?? 1;
}
