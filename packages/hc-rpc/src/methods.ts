import { CoreInputUnavailable, CoreProtocolError, CoreRpcError } from "./errors.ts";
import type { CoreRpcCallOptions, CoreRpcSession } from "./session.ts";

/** `machine.exec` 的一次运行结果：退出码、stdout 与 stderr 的原始字节（线上是 base64）。 */
export interface CoreMachineExecResult {
  code: number | null;
  timedOut: boolean;
  truncated: boolean;
  stdout: Buffer;
  stderr: Buffer;
}

export interface CoreMachineExecRequest {
  argv: readonly string[];
  cwd?: string | null;
  env?: Readonly<Record<string, string>>;
  /** 在另一台已连接机器上运行（`machine.name`）；省略时在本 core 上运行。 */
  on?: string;
  /** 秒；core 的默认 60，最多 600。 */
  timeoutSeconds?: number;
}

/** 重新运行时沿用的启动参数，取自已结束终端的 `terminal.get`。 */
export interface CoreRunRequest {
  argv: readonly string[];
  cwd: string | null;
  /** core 明确拒绝启动时可在这个目录再试一次。null 由目标 core 选主目录。 */
  fallbackCwd?: string | null;
  name: string | null;
  labels: Readonly<Record<string, string>>;
  keep: boolean;
  /**
   * 在另一台已连接机器上起终端（SIGO-200）：给出 `machine.name`，core 返回
   * `machine/t7` 形式的地址。省略时在本 core 上起。
   */
  on?: string;
}

export type CoreDocumentReply =
  | { readonly kind: "result"; readonly value: unknown }
  | { readonly kind: "conflict"; readonly value?: never };

export const EXEC_TIMEOUT_MS = 70_000;
export const INPUT_TIMEOUT_MS = 10_000;
const MAX_EXEC_STDOUT_BYTES = 8 * 1024 * 1024;

function decodeBase64(value: unknown): Buffer {
  if (typeof value !== "string") throw new CoreProtocolError("Invalid machine.exec reply.");
  const buffer = Buffer.from(value, "base64");
  if (buffer.length > MAX_EXEC_STDOUT_BYTES)
    throw new CoreProtocolError("machine.exec output exceeds limit.");
  return buffer;
}

/** 在长期会话上读取终端目录（`terminal.list`）。 */
export function readSessionDirectory(
  session: CoreRpcSession,
  options: CoreRpcCallOptions & { finished?: boolean } = {},
): Promise<unknown> {
  const { finished = false, ...callOptions } = options;
  return session.call("terminal.list", finished ? { all: true } : {}, callOptions);
}

/** 在长期会话上读取宿主 core 已添加的机器目标状态（`machine.list`）。 */
export function readSessionMachines(
  session: CoreRpcSession,
  options: CoreRpcCallOptions = {},
): Promise<unknown> {
  return session.call("machine.list", {}, options);
}

/** 在长期会话上执行 `machine.exec`。 */
export async function execSessionProgram(
  session: CoreRpcSession,
  exec: CoreMachineExecRequest,
  signal?: AbortSignal,
): Promise<CoreMachineExecResult> {
  const result = await session.call(
    "machine.exec",
    {
      argv: [...exec.argv],
      ...(exec.cwd !== undefined && { cwd: exec.cwd }),
      ...(exec.env && { env: exec.env }),
      ...(exec.on && { on: exec.on }),
      ...(exec.timeoutSeconds !== undefined && { timeout: exec.timeoutSeconds }),
    },
    { timeoutMs: EXEC_TIMEOUT_MS, ...(signal && { signal }) },
  );
  if (typeof result !== "object" || result === null || !("code" in result)) {
    throw new CoreProtocolError("Invalid machine.exec reply.");
  }
  const code = result.code;
  const stdout = "stdout" in result ? result.stdout : undefined;
  const stderr = "stderr" in result ? result.stderr : undefined;
  const timedOut = "timed_out" in result ? result.timed_out : undefined;
  const truncated = "truncated" in result ? result.truncated : undefined;
  if (code !== null && typeof code !== "number")
    throw new CoreProtocolError("Invalid machine.exec reply.");
  return {
    code: code ?? null,
    timedOut: timedOut === true,
    truncated: truncated === true,
    stdout: decodeBase64(stdout ?? ""),
    stderr: decodeBase64(stderr ?? ""),
  };
}

/** 在长期会话上读取单个终端事实（`terminal.get`）；不存在时返回 undefined。 */
export async function readSessionTerminal(
  session: CoreRpcSession,
  address: string,
  signal?: AbortSignal,
): Promise<unknown> {
  try {
    return await session.call("terminal.get", { terminal: address }, { ...(signal && { signal }) });
  } catch (error) {
    if (error instanceof CoreRpcError && error.kind === "not_found") return undefined;
    throw error;
  }
}

/** 在长期会话上启动新终端（`terminal.run`）。 */
export async function runSessionTerminal(
  session: CoreRpcSession,
  run: CoreRunRequest,
  signal?: AbortSignal,
): Promise<string> {
  const params = {
    argv: run.argv,
    cwd: run.cwd,
    labels: run.labels,
    keep: run.keep,
    no_parent: true,
    no_notify: true,
    ...(run.on && { on: run.on }),
  };
  let result: unknown;
  try {
    result = await session.call(
      "terminal.run",
      { ...params, name: run.name },
      { write: true, ...(signal && { signal }) },
    );
  } catch (error) {
    if (!(error instanceof CoreRpcError)) throw error;
    if (error.kind === "name_taken" && run.name) {
      result = await session.call("terminal.run", params, {
        write: true,
        ...(signal && { signal }),
      });
    } else if (error.kind === "spawn_failed" && run.fallbackCwd !== undefined) {
      result = await session.call(
        "terminal.run",
        { ...params, cwd: run.fallbackCwd, name: run.name },
        { write: true, ...(signal && { signal }) },
      );
    } else {
      throw error;
    }
  }
  if (
    typeof result !== "object" ||
    result === null ||
    !("address" in result) ||
    typeof result.address !== "string" ||
    !result.address
  ) {
    throw new CoreProtocolError("Invalid terminal run reply.");
  }
  return result.address;
}

/** 在长期会话上结束并移除终端（`terminal.kill` + `terminal.rm`）。 */
export async function killSessionTerminal(
  session: CoreRpcSession,
  address: string,
  signal?: AbortSignal,
): Promise<void> {
  for (const method of ["terminal.kill", "terminal.rm"] as const) {
    try {
      await session.call(method, { terminal: address }, { write: true, ...(signal && { signal }) });
    } catch (error) {
      if (error instanceof CoreRpcError && error.kind === "not_found") return;
      throw error;
    }
  }
}

/** 在长期会话上设置或清除终端标签（`terminal.label`）。 */
export async function labelSessionTerminal(
  session: CoreRpcSession,
  address: string,
  labels: Readonly<Record<string, string>>,
  signal?: AbortSignal,
): Promise<void> {
  await session.call(
    "terminal.label",
    { terminal: address, labels },
    { write: true, ...(signal && { signal }) },
  );
}

/**
 * 在长期会话上读取终端屏幕文字（`terminal.read`）；`lines` 大于 0 时连同屏幕之上这么多行历史一起读（主屏）。
 */
export async function readSessionScreen(
  session: CoreRpcSession,
  address: string,
  signal?: AbortSignal,
  lines = 0,
): Promise<string | undefined> {
  let result: unknown;
  try {
    result = await session.call(
      "terminal.read",
      { terminal: address, lines },
      { ...(signal && { signal }) },
    );
  } catch (error) {
    if (error instanceof CoreRpcError && error.kind === "not_found") return undefined;
    throw error;
  }
  if (typeof result !== "object" || result === null || !("text" in result)) {
    throw new CoreProtocolError("Invalid terminal read reply.");
  }
  if (typeof result.text !== "string") throw new CoreProtocolError("Invalid terminal read reply.");
  return result.text;
}

/** 在长期会话上发送命名按键或文本（`terminal.keys` / `terminal.send`）。 */
export async function sendSessionInput(
  session: CoreRpcSession,
  address: string,
  input: { keys: readonly string[] } | { text: string },
  signal?: AbortSignal,
): Promise<void> {
  try {
    if ("keys" in input) {
      await session.call(
        "terminal.keys",
        { terminal: address, keys: input.keys },
        { timeoutMs: INPUT_TIMEOUT_MS, write: true, ...(signal && { signal }) },
      );
    } else {
      await session.call(
        "terminal.send",
        { terminal: address, text: input.text, force: true, wait: false },
        { timeoutMs: INPUT_TIMEOUT_MS, write: true, ...(signal && { signal }) },
      );
    }
  } catch (error) {
    if (
      error instanceof CoreRpcError &&
      (error.kind === "not_found" || error.kind === "finished" || error.kind === "unavailable")
    ) {
      throw new CoreInputUnavailable();
    }
    throw error;
  }
}

/** 在长期会话上读写共享文档（`doc.get` / `doc.set`）。 */
export async function callSessionDocument(
  session: CoreRpcSession,
  method: "doc.get" | "doc.set",
  params:
    | { name: string; on?: string }
    | { name: string; version: number; value: object; on?: string },
  signal?: AbortSignal,
): Promise<CoreDocumentReply> {
  try {
    const value = await session.call(method, params, {
      write: method === "doc.set",
      ...(signal && { signal }),
    });
    return { kind: "result", value } as const;
  } catch (error) {
    if (method === "doc.set" && error instanceof CoreRpcError && error.kind === "conflict") {
      return { kind: "conflict" } as const;
    }
    throw error;
  }
}
