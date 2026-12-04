import { execFile } from "node:child_process";

// Single entrypoint for invoking git on the Environment side (ADR-0009): run directly via execFile without a shell,
// always pass hardening overrides, strip inherited GIT_* env vars, enforce a timeout, and return undefined on any failure.
// Shared by repository projection and worktree creation.

/** Overrides passed on every invocation: repo `.git/config` is controlled by the repo author, so block fsmonitor, hooks, external diff, and pager execution. */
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

/** Strip inherited `GIT_*` variables (which could redirect commands to another repo or enable tracing) and add non-interactive read-only flags. */
export function gitEnvironment(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env))
    if (!key.startsWith("GIT_")) env[key] = value;
  env.GIT_OPTIONAL_LOCKS = "0";
  env.GIT_TERMINAL_PROMPT = "0";
  return env;
}

export interface GitRunner {
  /** Run `git <hardening> <args>` in cwd; returns stdout on success, or undefined on failure or timeout. */
  run(args: readonly string[], cwd: string, timeoutMs?: number): Promise<string | undefined>;
}

export function gitRunner(git: string, timeoutMs: number): GitRunner {
  const env = gitEnvironment();
  return {
    run: (args, cwd, timeout = timeoutMs) =>
      new Promise((done) => {
        // Run directly with execFile without a shell; kill on timeout.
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
        // git should not read stdin; close it immediately so unexpected prompts get EOF instead of hanging until timeout.
        child.stdin?.end();
      }),
  };
}
