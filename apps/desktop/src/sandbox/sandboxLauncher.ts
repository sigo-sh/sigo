import { spawn } from "node:child_process";

/**
 * 沙箱启动器（规格 `docs/bot/desktop-node.md` §1 / §5.2，ADR-0265 §1 / ADR-0274 §6 / ADR-0275 §6，SIGLA-2254）：
 * 桌面节点里**唯一能起子进程的模块**。执行器目录禁 `fs` / `child_process`（lint），模型给的路径只经这里交给每次现起的
 * Seatbelt 子进程：
 *
 *   sigla-sandbox-spawn（posix_spawn + disclaim）→ /usr/bin/sandbox-exec -p <H2 profile> → sigla-files <op>
 *
 * 请求 JSON 走 stdin，结果一行 JSON 走 stdout。环境只给最小的一份（不带 `ELECTRON_*` / `NODE_OPTIONS` / Sigla 自己的变量）。
 * 起不来（启动器 / `sandbox-exec` 缺失、profile 加载失败、helper 被拒 exec）一律 `unavailable`——由金丝雀据此停用 `files`。
 */

export type SandboxRunResult =
  | { readonly kind: "ok"; readonly result: Record<string, unknown> }
  | { readonly kind: "error"; readonly error: string; readonly extra: Record<string, unknown> }
  /** 沙箱本身起不来（不是 helper 的业务错误）。 */
  | { readonly kind: "unavailable"; readonly reason: string };

/** helper 的操作（与 `native/files-helper/main.swift` 的入口同一份）。 */
export type SandboxOp =
  "ping" | "resolve" | "list" | "read" | "read_bytes" | "write" | "probe_read" | "probe_exec";

export type SandboxRun = (
  op: SandboxOp,
  request: Record<string, unknown>,
) => Promise<SandboxRunResult>;

export interface SandboxLauncherOptions {
  /** `sigla-sandbox-spawn` 的路径。 */
  readonly spawnPath: string;
  /** 文件 helper `sigla-files` 的路径。 */
  readonly helperPath: string;
  /** `desktopSandboxProfile` 生成的 profile 文本。 */
  readonly profile: string;
  readonly env: Readonly<Record<string, string>>;
  /** `sandbox-exec` 的位置（测试可换）。 */
  readonly sandboxExec?: string;
  /** 单次调用的时限（缺省 60 s：含用户回答 TCC 授权框的时间）。 */
  readonly timeoutMs?: number;
}

/** helper 一次最多回多少字节（列表 500 条 / 一页 2 万字符，远低于此；超了按 internal）。 */
const STDOUT_MAX_BYTES = 4 * 1024 * 1024;
/** `read_bytes`（复制到云电脑，SIGLA-2257）：25 MB 文件 base64 后约 33.4 MB，留在内存里一次交给执行器。 */
const COPY_STDOUT_MAX_BYTES = 36 * 1024 * 1024;
/**
 * 单次调用的缺省时限。🔴 首次碰 `~/Documents` / `~/Desktop` 等 TCC 目录时 macOS 弹授权框，helper 卡在系统调用里等用户回答
 *（SIGLA-2254 spike S15）：留够用户读框、点按钮的时间。
 */
const DEFAULT_TIMEOUT_MS = 60_000;
/** `sandbox-exec`：profile 解析失败 65、exec 目标失败 71；启动器 spawn 失败 112。 */
const UNAVAILABLE_EXIT_CODES = new Map<number, string>([
  [65, "profile_rejected"],
  [71, "helper_exec_failed"],
  [112, "spawn_failed"],
]);

/** 起一次沙箱子进程跑 helper 的一个 op。 */
export function createSandboxRun(options: SandboxLauncherOptions): SandboxRun {
  return (op, request) =>
    new Promise<SandboxRunResult>((resolve) => {
      let settled = false;
      const done = (result: SandboxRunResult) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(result);
      };
      const child = spawn(
        options.spawnPath,
        [
          options.sandboxExec ?? "/usr/bin/sandbox-exec",
          "-p",
          options.profile,
          options.helperPath,
          op,
        ],
        { env: { ...options.env }, stdio: ["pipe", "pipe", "pipe"] },
      );
      const chunks: Buffer[] = [];
      let size = 0;
      let overflow = false;
      const maxBytes = op === "read_bytes" ? COPY_STDOUT_MAX_BYTES : STDOUT_MAX_BYTES;
      child.stdout.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > maxBytes) {
          overflow = true;
          // SIGTERM：启动器会转发给沙箱里的子进程（SIGKILL 转发不了，会留下孤儿）。
          child.kill("SIGTERM");
          return;
        }
        chunks.push(chunk);
      });
      child.stderr.resume();
      const timer = setTimeout(() => {
        child.kill("SIGTERM");
        setTimeout(() => child.kill("SIGKILL"), 1_000).unref();
        done({ kind: "error", error: "internal", extra: { reason: "timeout" } });
      }, options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
      child.on("error", () => done({ kind: "unavailable", reason: "spawn_missing" }));
      child.on("close", (code) => {
        if (overflow)
          return done({ kind: "error", error: "internal", extra: { reason: "output_too_large" } });
        const unavailable = code === null ? undefined : UNAVAILABLE_EXIT_CODES.get(code);
        if (unavailable !== undefined) return done({ kind: "unavailable", reason: unavailable });
        done(parseHelperOutput(Buffer.concat(chunks).toString("utf8")));
      });
      child.stdin.on("error", () => undefined);
      child.stdin.end(JSON.stringify(request));
    });
}

/** helper 的一行 JSON → 结果；形状不对 = internal（不猜）。 */
export function parseHelperOutput(text: string): SandboxRunResult {
  let value: unknown;
  try {
    value = JSON.parse(text.trim());
  } catch {
    return { kind: "error", error: "internal", extra: { reason: "bad_output" } };
  }
  if (typeof value !== "object" || value === null) {
    return { kind: "error", error: "internal", extra: { reason: "bad_output" } };
  }
  const record = value as Record<string, unknown>;
  if (record["ok"] === true && typeof record["result"] === "object" && record["result"] !== null) {
    return { kind: "ok", result: record["result"] as Record<string, unknown> };
  }
  if (record["ok"] === false && typeof record["error"] === "string") {
    const { ok: _ok, error, ...extra } = record;
    return { kind: "error", error, extra };
  }
  return { kind: "error", error: "internal", extra: { reason: "bad_output" } };
}

/** 沙箱子进程的环境：只留登录 shell 需要的几项（规格 §5.4「去掉 `ELECTRON_*`、`NODE_OPTIONS` 与 Sigla 自己的变量」）。 */
const SANDBOX_ENV_KEYS = ["HOME", "USER", "LOGNAME", "PATH", "TMPDIR", "LANG", "LC_ALL", "SHELL"];

export function sandboxEnv(
  env: Readonly<Record<string, string | undefined>>,
): Record<string, string> {
  const clean: Record<string, string> = {};
  for (const key of SANDBOX_ENV_KEYS) {
    const value = env[key];
    if (value !== undefined) clean[key] = value;
  }
  return clean;
}
