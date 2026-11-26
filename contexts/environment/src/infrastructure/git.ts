import { execFile } from "node:child_process";

// 环境一侧调用 git 的唯一入口（ADR-0009）：execFile 直接执行、不经 shell，每次都带覆盖项，去掉继承来的 GIT_* 变量，
// 设超时，失败一律返回 undefined。仓库投影和新建 worktree 共用。

/** 每次调用都带的覆盖项：仓库 `.git/config` 归仓库作者控制，不让它借 fsmonitor、hooks、外部 diff、分页器执行命令。 */
export const GIT_HARDENING: readonly string[] = [
  "-c",
  "core.fsmonitor=false",
  "-c",
  "core.hooksPath=/dev/null",
  "-c",
  "diff.external=",
  "-c",
  "core.pager=cat",
];

const MAX_OUTPUT_BYTES = 1024 * 1024;

/** 去掉继承来的 `GIT_*` 变量（可能把命令重定向到别的仓库或开启 trace），再加只读、不提示凭据的开关。 */
export function gitEnvironment(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env))
    if (!key.startsWith("GIT_")) env[key] = value;
  env.GIT_OPTIONAL_LOCKS = "0";
  env.GIT_TERMINAL_PROMPT = "0";
  return env;
}

export interface GitRunner {
  /** 在 cwd 里跑 `git <覆盖项> <args>`，成功时返回 stdout，失败或超时返回 undefined。 */
  run(args: readonly string[], cwd: string, timeoutMs?: number): Promise<string | undefined>;
}

export function gitRunner(git: string, timeoutMs: number): GitRunner {
  const env = gitEnvironment();
  return {
    run: (args, cwd, timeout = timeoutMs) =>
      new Promise((done) => {
        // execFile 直接执行，不经 shell；超时就杀掉。
        const child = execFile(
          git,
          [...GIT_HARDENING, ...args],
          {
            cwd,
            env,
            timeout,
            killSignal: "SIGKILL",
            maxBuffer: MAX_OUTPUT_BYTES,
            windowsHide: true,
            encoding: "utf8",
          },
          (error, stdout) => done(error ? undefined : stdout),
        );
        // git 不该读 stdin；关掉它，万一有交互也立即拿到 EOF 而不是挂到超时。
        child.stdin?.end();
      }),
  };
}
