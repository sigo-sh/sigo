import { createConnection, type Socket } from "node:net";

import {
  CoreIdentityChangedError,
  CoreInputUnavailable,
  CoreRpcError,
  CoreSessionError,
  isWriteOutcomeUnknown,
} from "./errors.ts";
import {
  CoreReader,
  encodeFrame,
  encodeJsonRpcRequest,
  FRAME_KIND,
  parseHandshakeResult,
  readReply,
} from "./framing.ts";
import {
  EXEC_TIMEOUT_MS,
  INPUT_TIMEOUT_MS,
  type CoreDocumentReply,
  type CoreMachineExecRequest,
  type CoreMachineExecResult,
  type CoreRunRequest,
} from "./methods.ts";

export {
  CoreIdentityChangedError,
  CoreInputUnavailable,
  CoreRpcError,
  CoreSessionError,
  isCoreRpcTimeout,
  isWriteOutcomeUnknown,
  type CoreSessionErrorCode,
  type CoreSessionErrorOptions,
  type CoreSessionErrorStage,
} from "./errors.ts";
export {
  CoreReader,
  encodeFrame,
  encodeJsonRpcRequest,
  FRAME_KIND,
  HEADER_BYTES,
  MAX_MESSAGE_BYTES,
  parseHandshakeResult,
  parseJsonRpcMessage,
  readReply,
  type CoreFrame,
  type CoreHandshakeIdentity,
  type FrameKind,
  type JsonRpcIncoming,
} from "./framing.ts";
export {
  computeReconnectDelay,
  DEFAULT_RECONNECT_BASE_DELAY_MS,
  DEFAULT_RECONNECT_JITTER_RATIO,
  DEFAULT_RECONNECT_MAX_DELAY_MS,
  type ReconnectBackoffOptions,
} from "./backoff.ts";
export {
  CoreRpcSession,
  DEFAULT_CONNECT_TIMEOUT_MS,
  DEFAULT_HANDSHAKE_TIMEOUT_MS,
  DEFAULT_IDLE_HEARTBEAT_MS,
  DEFAULT_PROBE_TIMEOUT_MS,
  DEFAULT_RPC_TIMEOUT_MS,
  probeCoreAlive,
  type CoreEventNotification,
  type CoreEventSubscribeOptions,
  type CoreEventSubscription,
  type CoreHeartbeatEvent,
  type CoreHeartbeatTrigger,
  type CoreRpcCallOptions,
  type CoreRpcSessionOptions,
  type CoreSessionCloseListener,
  type CoreSessionHeartbeatListener,
  type CoreSessionNotification,
  type CoreSessionNotificationListener,
} from "./session.ts";
export {
  callSessionDocument,
  EXEC_TIMEOUT_MS,
  execSessionProgram,
  INPUT_TIMEOUT_MS,
  killSessionTerminal,
  labelSessionTerminal,
  readSessionDirectory,
  readSessionMachines,
  readSessionScreen,
  readSessionTerminal,
  runSessionTerminal,
  sendSessionInput,
  type CoreDocumentReply,
  type CoreMachineExecRequest,
  type CoreMachineExecResult,
  type CoreRunRequest,
} from "./methods.ts";

const RPC_TIMEOUT_MS = 3000;
const MAX_EXEC_STDOUT_BYTES = 8 * 1024 * 1024;
const { DATA, CREDIT, CLOSE, RESIZE } = FRAME_KIND;

async function helloIdentity(socket: Socket, reader: CoreReader, framed: boolean) {
  socket.write(
    encodeJsonRpcRequest(1, "hello", { generation: 1, ...(framed && { framed }) }) + "\n",
  );
  const identity = parseHandshakeResult(readReply(await reader.line(), 1));
  if (framed && !identity.framed) throw new Error("Unsupported core handshake.");
  return { id: identity.id, name: identity.name };
}

async function hello(socket: Socket, reader: CoreReader, framed: boolean): Promise<string> {
  return (await helloIdentity(socket, reader, framed)).id;
}

/**
 * core 的终端目录（`terminal.list`）。`finished`：连已结束的终端一起列出（带退出码和结束时间），
 * 窗格据此显示「进程已退出 · 代码 N」；默认只列运行中的。
 */
export async function readCoreDirectory(
  path: string,
  signal?: AbortSignal,
  { finished = false }: { finished?: boolean } = {},
): Promise<{ coreId: string; coreName: string | null; directory: unknown }> {
  const socket = createConnection({
    path,
    signal: signal
      ? AbortSignal.any([signal, AbortSignal.timeout(RPC_TIMEOUT_MS)])
      : AbortSignal.timeout(RPC_TIMEOUT_MS),
  });
  const reader = new CoreReader(socket);
  try {
    const { id: coreId, name: coreName } = await helloIdentity(socket, reader, false);
    socket.write(encodeJsonRpcRequest(2, "terminal.list", finished ? { all: true } : {}) + "\n");
    return { coreId, coreName, directory: readReply(await reader.line(), 2) };
  } finally {
    socket.destroy();
  }
}

function decodeBase64(value: unknown): Buffer {
  if (typeof value !== "string") throw new Error("Invalid machine.exec reply.");
  const buffer = Buffer.from(value, "base64");
  if (buffer.length > MAX_EXEC_STDOUT_BYTES) throw new Error("machine.exec output exceeds limit.");
  return buffer;
}

/**
 * 在 core 本机或另一台已连接机器上跑一个程序（`machine.exec`）：不经终端、返回退出码和原始输出。
 * 远端仓库投影用它跑只读 git 和目录检查（SIGO-200）。核对过 core 身份才发送。
 */
export async function execCoreProgram(
  path: string,
  coreId: string,
  exec: CoreMachineExecRequest,
  signal: AbortSignal,
): Promise<CoreMachineExecResult> {
  const socket = createConnection({
    path,
    signal: AbortSignal.any([signal, AbortSignal.timeout(EXEC_TIMEOUT_MS)]),
  });
  const reader = new CoreReader(socket);
  try {
    if ((await hello(socket, reader, false)) !== coreId) throw new CoreIdentityChangedError();
    socket.write(
      encodeJsonRpcRequest(2, "machine.exec", {
        argv: [...exec.argv],
        ...(exec.cwd !== undefined && { cwd: exec.cwd }),
        ...(exec.env && { env: exec.env }),
        ...(exec.on && { on: exec.on }),
        ...(exec.timeoutSeconds !== undefined && { timeout: exec.timeoutSeconds }),
      }) + "\n",
    );
    const result: unknown = readReply(await reader.line(), 2);
    if (typeof result !== "object" || result === null || !("code" in result)) {
      throw new Error("Invalid machine.exec reply.");
    }
    const { code, stdout, stderr, timed_out, truncated } = result as Record<string, unknown>;
    if (code !== null && typeof code !== "number") throw new Error("Invalid machine.exec reply.");
    return {
      code: code ?? null,
      timedOut: timed_out === true,
      truncated: truncated === true,
      stdout: decodeBase64(stdout ?? ""),
      stderr: decodeBase64(stderr ?? ""),
    };
  } finally {
    socket.destroy();
  }
}

/** 单个终端的事实（`terminal.get`）；不存在时返回 undefined。 */
export async function readCoreTerminal(
  path: string,
  coreId: string,
  address: string,
  signal: AbortSignal,
): Promise<unknown> {
  const socket = createConnection({
    path,
    signal: AbortSignal.any([signal, AbortSignal.timeout(RPC_TIMEOUT_MS)]),
  });
  const reader = new CoreReader(socket);
  try {
    if ((await hello(socket, reader, false)) !== coreId) throw new CoreIdentityChangedError();
    socket.write(encodeJsonRpcRequest(2, "terminal.get", { terminal: address }) + "\n");
    try {
      return readReply(await reader.line(), 2);
    } catch (error) {
      if (error instanceof CoreRpcError && error.kind === "not_found") return undefined;
      throw error;
    }
  } finally {
    socket.destroy();
  }
}

function preSendAbort(method: string, signal: AbortSignal): CoreSessionError {
  const isTimeout = signal.reason instanceof Error && signal.reason.name === "TimeoutError";
  return new CoreSessionError("rpc", isTimeout ? "timeout" : "aborted", {
    method,
    outcomeUnknown: false,
    cause: signal.reason,
  });
}

function unknownWriteError(
  method: string,
  startedAt: number,
  signal: AbortSignal,
  cause: unknown,
): CoreSessionError {
  const durationMs = Date.now() - startedAt;
  if (signal.aborted) {
    const isTimeout = signal.reason instanceof Error && signal.reason.name === "TimeoutError";
    return new CoreSessionError("rpc", isTimeout ? "timeout" : "aborted", {
      method,
      durationMs,
      outcomeUnknown: true,
      cause,
    });
  }
  const isTimeout = cause instanceof Error && cause.name === "TimeoutError";
  return new CoreSessionError(isTimeout ? "rpc" : "stream", isTimeout ? "timeout" : "closed", {
    method,
    durationMs,
    outcomeUnknown: true,
    cause,
  });
}

/**
 * 短连接发送写操作 RPC 并读回执：
 * - 发送前取消抛 `outcomeUnknown: false`；
 * - 请求已写入 socket 后遇超时/取消/断连一律抛 `CoreSessionError(..., { outcomeUnknown: true })`；
 * - core 明确返回的 `CoreRpcError` 原样抛出，供调用方按明确拒绝处理。
 */
async function callShortWrite(
  socket: Socket,
  reader: CoreReader,
  id: number,
  method: string,
  params: object,
  signal: AbortSignal,
): Promise<unknown> {
  if (signal.aborted) throw preSendAbort(method, signal);
  const startedAt = Date.now();
  try {
    socket.write(encodeJsonRpcRequest(id, method, params) + "\n");
    return readReply(await reader.line(), id);
  } catch (error) {
    if (error instanceof CoreRpcError || isWriteOutcomeUnknown(error)) throw error;
    throw unknownWriteError(method, startedAt, signal, error);
  }
}

/**
 * 在 core 上起一个新终端（`terminal.run`，后台、无父终端、不往父终端写提示），返回新地址。
 * 名字被占用时去掉名字，或明确无法启动且给了备用目录时在备用目录重试。核对过 core 身份才发送。
 */
export async function runCoreTerminal(
  path: string,
  coreId: string,
  run: CoreRunRequest,
  signal: AbortSignal,
): Promise<string> {
  if (signal.aborted) throw preSendAbort("terminal.run", signal);
  const timeoutSignal = AbortSignal.any([signal, AbortSignal.timeout(RPC_TIMEOUT_MS)]);
  const socket = createConnection({ path, signal: timeoutSignal });
  const reader = new CoreReader(socket);
  try {
    if ((await hello(socket, reader, false)) !== coreId) throw new CoreIdentityChangedError();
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
      result = await callShortWrite(
        socket,
        reader,
        2,
        "terminal.run",
        { ...params, name: run.name },
        timeoutSignal,
      );
    } catch (error) {
      if (!(error instanceof CoreRpcError)) throw error;
      if (error.kind === "name_taken" && run.name) {
        result = await callShortWrite(socket, reader, 3, "terminal.run", params, timeoutSignal);
      } else if (error.kind === "spawn_failed" && run.fallbackCwd !== undefined) {
        result = await callShortWrite(
          socket,
          reader,
          3,
          "terminal.run",
          { ...params, cwd: run.fallbackCwd, name: run.name },
          timeoutSignal,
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
    )
      throw new Error("Invalid terminal run reply.");
    return result.address;
  } finally {
    socket.destroy();
  }
}

/**
 * 结束一个终端的程序并把它从目录里移除（`terminal.kill` 后 `terminal.rm`），不留下已结束的记录。
 * 终端已经不在时视为完成。核对过 core 身份才发送。
 */
export async function killCoreTerminal(
  path: string,
  coreId: string,
  address: string,
  signal: AbortSignal,
): Promise<void> {
  if (signal.aborted) throw preSendAbort("terminal.kill", signal);
  const timeoutSignal = AbortSignal.any([signal, AbortSignal.timeout(RPC_TIMEOUT_MS)]);
  const socket = createConnection({ path, signal: timeoutSignal });
  const reader = new CoreReader(socket);
  try {
    if ((await hello(socket, reader, false)) !== coreId) throw new CoreIdentityChangedError();
    for (const [id, method] of [
      [2, "terminal.kill"],
      [3, "terminal.rm"],
    ] as const) {
      try {
        await callShortWrite(socket, reader, id, method, { terminal: address }, timeoutSignal);
      } catch (error) {
        if (error instanceof CoreRpcError && error.kind === "not_found") return;
        throw error;
      }
    }
  } finally {
    socket.destroy();
  }
}

/**
 * 设置或清除终端的标签（`terminal.label`；`key=` 清除一个）。核对过 core 身份才发送。
 * 停放窗格时用它清掉 `herdr.space` / `herdr.tab`，免得 Herdr App、rodeo 按遗留标签把终端挂回来（SIGO-197）。
 */
export async function labelCoreTerminal(
  path: string,
  coreId: string,
  address: string,
  labels: Readonly<Record<string, string>>,
  signal: AbortSignal,
): Promise<void> {
  if (signal.aborted) throw preSendAbort("terminal.label", signal);
  const timeoutSignal = AbortSignal.any([signal, AbortSignal.timeout(RPC_TIMEOUT_MS)]);
  const socket = createConnection({ path, signal: timeoutSignal });
  const reader = new CoreReader(socket);
  try {
    if ((await hello(socket, reader, false)) !== coreId) throw new CoreIdentityChangedError();
    await callShortWrite(
      socket,
      reader,
      2,
      "terminal.label",
      { terminal: address, labels },
      timeoutSignal,
    );
  } finally {
    socket.destroy();
  }
}

/** 终端当前屏幕的文字（`terminal.read`，不带历史）；终端不存在时返回 undefined。 */
export async function readCoreScreen(
  path: string,
  coreId: string,
  address: string,
  signal: AbortSignal,
): Promise<string | undefined> {
  const socket = createConnection({
    path,
    signal: AbortSignal.any([signal, AbortSignal.timeout(RPC_TIMEOUT_MS)]),
  });
  const reader = new CoreReader(socket);
  try {
    if ((await hello(socket, reader, false)) !== coreId) throw new CoreIdentityChangedError();
    socket.write(encodeJsonRpcRequest(2, "terminal.read", { terminal: address, lines: 0 }) + "\n");
    let result: unknown;
    try {
      result = readReply(await reader.line(), 2);
    } catch (error) {
      if (error instanceof CoreRpcError && error.kind === "not_found") return undefined;
      throw error;
    }
    if (typeof result !== "object" || result === null || !("text" in result))
      throw new Error("Invalid terminal read reply.");
    if (typeof result.text !== "string") throw new Error("Invalid terminal read reply.");
    return result.text;
  } finally {
    socket.destroy();
  }
}

/**
 * 不经 viewer 直接向终端输入：`terminal.keys` 按命名按键，`terminal.send` 粘贴文本后回车
 * （`force`：程序处于 blocked 时也送达，由程序自己的对话框接收）。核对过 core 身份才发送。
 */
export async function sendCoreInput(
  path: string,
  coreId: string,
  address: string,
  input: { keys: readonly string[] } | { text: string },
  signal: AbortSignal,
): Promise<void> {
  const method = "keys" in input ? "terminal.keys" : "terminal.send";
  if (signal.aborted) throw preSendAbort(method, signal);
  const timeoutSignal = AbortSignal.any([signal, AbortSignal.timeout(INPUT_TIMEOUT_MS)]);
  const socket = createConnection({ path, signal: timeoutSignal });
  const reader = new CoreReader(socket);
  try {
    if ((await hello(socket, reader, false)) !== coreId) throw new CoreIdentityChangedError();
    const params =
      "keys" in input
        ? { terminal: address, keys: input.keys }
        : { terminal: address, text: input.text, force: true, wait: false };
    try {
      await callShortWrite(socket, reader, 2, method, params, timeoutSignal);
    } catch (error) {
      if (
        error instanceof CoreRpcError &&
        (error.kind === "not_found" || error.kind === "finished" || error.kind === "unavailable")
      )
        throw new CoreInputUnavailable();
      throw error;
    }
  } finally {
    socket.destroy();
  }
}

/** `events.subscribe` 的线上消息：首帧快照，之后是事件、落后时的新快照。 */
export type CoreSubscriptionMessage =
  | { kind: "snapshot"; seq: number; terminals: unknown }
  | { kind: "event"; seq: number; type: string; terminal: string; data: unknown };

/** 心跳每 15 秒一次；超过这个时间没有任何消息就当连接已断。 */
const SUBSCRIPTION_IDLE_MS = 45_000;

/**
 * 订阅 core 的事实变化（plain 模式）。先返回 core 身份；`messages` 首帧是快照，`missed` 也作为新快照交出，
 * 调用方按 seq 丢弃快照之前的事件。连接断开或超时时生成器抛错。
 * `docs` 只订阅这些共享文档（可带 `*` 前缀），只关心文档时终端快照是空的。
 */
export async function subscribeCore(
  path: string,
  signal: AbortSignal,
  { docs }: { docs?: readonly string[] } = {},
): Promise<{
  coreId: string;
  messages: AsyncGenerator<CoreSubscriptionMessage>;
  /** 主动关闭订阅：清掉心跳定时器并销毁连接；可以重复调用。 */
  close(): void;
}> {
  const socket = createConnection({ path, signal });
  const reader = new CoreReader(socket);
  let idle = setTimeout(
    () => socket.destroy(new Error("Core subscription timed out.")),
    RPC_TIMEOUT_MS,
  );
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(idle);
    socket.destroy();
  }
  function touch() {
    clearTimeout(idle);
    idle = setTimeout(
      () => socket.destroy(new Error("Core subscription timed out.")),
      SUBSCRIPTION_IDLE_MS,
    );
  }
  let coreId: string;
  let first: CoreSubscriptionMessage;
  try {
    coreId = await hello(socket, reader, false);
    socket.write(
      encodeJsonRpcRequest(2, "events.subscribe", docs?.length ? { docs: [...docs] } : {}) + "\n",
    );
    first = readSnapshot(readReply(await reader.line(), 2));
    touch();
  } catch (error) {
    close();
    throw error;
  }
  async function* messages(): AsyncGenerator<CoreSubscriptionMessage> {
    try {
      yield first;
      while (true) {
        const line = await reader.line();
        touch();
        const message: unknown = JSON.parse(line.toString());
        if (typeof message !== "object" || message === null || !("method" in message)) {
          throw new Error("Invalid core notification.");
        }
        const params = "params" in message ? message.params : undefined;
        if (message.method === "missed") yield readSnapshot(params);
        else if (message.method === "event") yield readEvent(params);
        else if (message.method !== "heartbeat") throw new Error("Unknown core notification.");
      }
    } finally {
      close();
    }
  }
  return { coreId, messages: messages(), close };
}

function readSeq(value: unknown): number {
  if (typeof value !== "object" || value === null || !("seq" in value)) {
    throw new Error("Missing core event sequence.");
  }
  const { seq } = value;
  if (typeof seq !== "number" || !Number.isSafeInteger(seq) || seq < 0) {
    throw new Error("Invalid core event sequence.");
  }
  return seq;
}

function readSnapshot(value: unknown): CoreSubscriptionMessage {
  const seq = readSeq(value);
  if (typeof value !== "object" || value === null || !("terminals" in value)) {
    throw new Error("Missing core snapshot.");
  }
  return { kind: "snapshot", seq, terminals: value.terminals };
}

function readEvent(value: unknown): CoreSubscriptionMessage {
  const seq = readSeq(value);
  if (
    typeof value !== "object" ||
    value === null ||
    !("type" in value) ||
    typeof value.type !== "string"
  ) {
    throw new Error("Invalid core event.");
  }
  const terminal = "terminal" in value && typeof value.terminal === "string" ? value.terminal : "";
  return {
    kind: "event",
    seq,
    type: value.type,
    terminal,
    data: "data" in value ? value.data : undefined,
  };
}

export async function callCoreDocument(
  path: string,
  coreId: string,
  method: "doc.get" | "doc.set",
  params:
    | { name: string; on?: string }
    | { name: string; version: number; value: object; on?: string },
  signal: AbortSignal,
): Promise<CoreDocumentReply> {
  if (signal.aborted) throw preSendAbort(method, signal);
  const timeoutSignal = AbortSignal.any([signal, AbortSignal.timeout(RPC_TIMEOUT_MS)]);
  const socket = createConnection({ path, signal: timeoutSignal });
  const reader = new CoreReader(socket);
  try {
    if ((await hello(socket, reader, false)) !== coreId) throw new CoreIdentityChangedError();
    if (method === "doc.set") {
      try {
        return {
          kind: "result",
          value: await callShortWrite(socket, reader, 2, method, params, timeoutSignal),
        } as const;
      } catch (error) {
        if (error instanceof CoreRpcError && error.kind === "conflict")
          return { kind: "conflict" } as const;
        throw error;
      }
    }
    socket.write(encodeJsonRpcRequest(2, method, params) + "\n");
    return {
      kind: "result",
      value: readReply(await reader.line(), 2),
    } as const;
  } finally {
    socket.destroy();
  }
}

/**
 * 订阅一个共享文档的变化：首次订阅和 core 补发快照（`missed`）时先给一次通知，让调用方补读；
 * 之后每收到这个文档的 `doc` 事件再通知一次。事件只带版本，不带文档内容，调用方自己 `doc.get`。
 * 连接断开或超时时生成器抛错，由调用方重连。
 */
export async function* watchCoreDocument(
  path: string,
  coreId: string,
  name: string,
  signal: AbortSignal,
): AsyncGenerator<void> {
  const subscription = await subscribeCore(path, signal, { docs: [name] });
  if (subscription.coreId !== coreId) {
    subscription.close();
    throw new CoreIdentityChangedError();
  }
  try {
    for await (const message of subscription.messages) {
      if (message.kind === "snapshot" || message.type === "doc") yield;
    }
  } finally {
    // 调用方提前放弃（stream 被取消、window 关闭）时也放掉 socket；生成器 finally 之外再兜一次。
    subscription.close();
  }
}

export type CoreObserveEvent =
  | { kind: "resize"; cols: number; rows: number }
  | { kind: "data"; data: Uint8Array };

/** PTY 尺寸：列数和行数。 */
export type Grid = { cols: number; rows: number };
export type ViewerCommand = { kind: "data"; data: Uint8Array } | ({ kind: "resize" } & Grid);
export type SendViewerCommand = (command: ViewerCommand) => boolean;

export function observeCore(
  path: string,
  coreId: string,
  address: string,
  signal: AbortSignal,
): AsyncGenerator<CoreObserveEvent> {
  return readViewer(path, coreId, address, signal);
}

export async function openActiveCore(
  path: string,
  coreId: string,
  address: string,
  grid: Grid,
  signal: AbortSignal,
): Promise<{
  send: SendViewerCommand;
  closed: Promise<void | undefined>;
}> {
  let send: SendViewerCommand | undefined;
  const viewer = readViewer(path, coreId, address, signal, {
    grid,
    onReady: (write) => {
      send = write;
    },
  });
  const first = await viewer.next();
  if (first.done || !send) throw new Error("Active viewer closed before attach.");

  // 画面仍由查看流转发。读取 active 流以归还 credit 并检测关闭。
  const closed = (async () => {
    while (!(await viewer.next()).done) {
      if (signal.aborted) {
        await viewer.return(undefined);
        break;
      }
    }
  })().catch(() => undefined);
  return { send, closed };
}

/**
 * 远端 / 旧 core 的观察流靠轮询终端事实跟踪尺寸；未变化时退到 3 秒一次。
 * 每次 `terminal.get` 新建一条到本机 core 的连接，机器目标还要多一层 ssh 往返；没有在已 framed 的
 * attach 连接上复用 RPC，避免把普通 JSON 回复混进画面帧流。上限是每个观察终端每 3 秒一次、
 * 单次最多 3 秒 RPC 超时，画面流一结束就 abort。
 */
const GRID_POLL_MS = 1000;
const GRID_POLL_MAX_MS = 3000;

function waitFor(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
    signal.addEventListener("abort", done, { once: true });
  });
}

/** 合并两条观察事件流：谁先来就先交出去；结束时收掉另一条。 */
async function* mergeObserve(
  frames: AsyncGenerator<CoreObserveEvent>,
  grids: AsyncGenerator<CoreObserveEvent>,
): AsyncGenerator<CoreObserveEvent> {
  let nextFrame = frames.next();
  let nextGrid = grids.next();
  const tagged = <Side extends "frames" | "grids">(
    side: Side,
    value: Promise<IteratorResult<CoreObserveEvent>>,
  ) => value.then((result) => ({ side, result }));
  try {
    while (true) {
      const ready = await Promise.race([tagged("frames", nextFrame), tagged("grids", nextGrid)]);
      if (ready.result.done) return;
      yield ready.result.value;
      if (ready.side === "frames") nextFrame = frames.next();
      else nextGrid = grids.next();
    }
  } finally {
    await frames.return?.(undefined).catch(() => undefined);
    await grids.return?.(undefined).catch(() => undefined);
  }
}

async function* readViewer(
  path: string,
  coreId: string,
  address: string,
  signal: AbortSignal,
  active?: { grid: Grid; onReady: (send: SendViewerCommand) => void },
): AsyncGenerator<CoreObserveEvent> {
  const socket = createConnection({ path, signal });
  const reader = new CoreReader(socket);
  const timeout = setTimeout(
    () => socket.destroy(new Error("Core attach timed out.")),
    RPC_TIMEOUT_MS,
  );
  try {
    // 在实际 attach 的同一条连接上核对身份，防止目录查询后 socket 被替换。
    if ((await hello(socket, reader, true)) !== coreId) return;
    socket.write(
      encodeFrame(
        0,
        DATA,
        Buffer.from(
          encodeJsonRpcRequest(2, "terminal.attach", {
            terminal: address,
            ...(active?.grid ?? { cols: 80, rows: 24 }),
            observe: !active,
            resize_notifications: !active,
          }),
        ),
      ),
    );
    const reply = await reader.frame();
    if (!reply || reply.channel !== 0 || reply.kind !== DATA) {
      throw new Error("Missing core attach reply.");
    }
    let result: unknown;
    try {
      result = readReply(reply.data, 2);
    } catch (error) {
      if (
        error instanceof CoreRpcError &&
        (error.kind === "not_found" || error.kind === "finished" || error.kind === "unavailable")
      )
        return;
      throw error;
    }
    if (
      typeof result !== "object" ||
      result === null ||
      !("channel" in result) ||
      typeof result.channel !== "number" ||
      !Number.isInteger(result.channel) ||
      result.channel < 1 ||
      result.channel > 0xffffffff ||
      !("terminal" in result) ||
      typeof result.terminal !== "object" ||
      result.terminal === null ||
      !("address" in result.terminal)
    ) {
      throw new Error("Unsupported core attach response.");
    }

    if (result.terminal.address !== address) return;
    const channel = result.channel;
    const reported = (grid: Grid | undefined): grid is Grid =>
      grid !== undefined && grid.cols > 0 && grid.rows > 0;
    const attachedGrid =
      "cols" in result.terminal &&
      "rows" in result.terminal &&
      typeof result.terminal.cols === "number" &&
      typeof result.terminal.rows === "number"
        ? { cols: result.terminal.cols, rows: result.terminal.rows }
        : undefined;
    // 旧 core 和经 `hc machine` 转发的远端核心不理解 resize 通知（`resize_notifications: false`）；
    // core 文档要求观察方自己跟踪尺寸，这里按周期读终端事实，变化时补一条 resize（SIGO-200）。
    const tracksGrid =
      !active && (!("resize_notifications" in result) || result.resize_notifications !== true);
    let hasGrid = false;
    let lastGrid: Grid | undefined;
    if (tracksGrid && reported(attachedGrid)) {
      clearTimeout(timeout);
      hasGrid = true;
      lastGrid = attachedGrid;
      yield { kind: "resize", cols: attachedGrid.cols, rows: attachedGrid.rows };
    }
    active?.onReady((command) => {
      if (signal.aborted || !socket.writable || socket.writableLength > 65536) return false;
      try {
        if (command.kind === "data") {
          socket.write(encodeFrame(channel, DATA, Buffer.from(command.data)));
        } else {
          // 接管后本端行列已经应用，回给 core 的同时记下来，避免下一次轮询再报一遍旧尺寸。
          lastGrid = { cols: command.cols, rows: command.rows };
          const size = Buffer.allocUnsafe(4);
          size.writeUInt16LE(command.cols);
          size.writeUInt16LE(command.rows, 2);
          socket.write(encodeFrame(channel, RESIZE, size));
        }
      } catch (error) {
        throw new CoreSessionError("stream", "closed", {
          method: command.kind === "data" ? "terminal.input" : "terminal.resize",
          outcomeUnknown: command.kind === "data",
          cause: error,
        });
      }
      return true;
    });

    const pollAbort = new AbortController();
    const pollSignal = AbortSignal.any([signal, pollAbort.signal]);
    async function* frames(): AsyncGenerator<CoreObserveEvent> {
      try {
        yield* frameEvents();
      } finally {
        // 画面流先结束（终端关闭、连接断开）时不用等下一次轮询或 terminal.get 超时。
        pollAbort.abort();
      }
    }

    async function* frameEvents(): AsyncGenerator<CoreObserveEvent> {
      for (let message = await reader.frame(); message; message = await reader.frame()) {
        if (message.channel !== channel) throw new Error("Unexpected core channel.");
        if (message.kind === CLOSE) return;
        if (message.kind === RESIZE && message.data.length === 4) {
          const cols = message.data.readUInt16LE(0);
          const rows = message.data.readUInt16LE(2);
          if (!cols || !rows) throw new Error("Invalid core grid.");
          clearTimeout(timeout);
          hasGrid = true;
          lastGrid = { cols, rows };
          yield { kind: "resize", cols, rows };
        } else if (message.kind === DATA && (active || hasGrid)) {
          clearTimeout(timeout);
          yield { kind: "data", data: message.data };
          // 下游接收这一帧后才归还 credit，限制慢连接的缓存。
          if (message.data.length && !socket.destroyed) {
            const credit = Buffer.allocUnsafe(4);
            credit.writeUInt32LE(message.data.length);
            socket.write(encodeFrame(channel, CREDIT, credit));
          }
        } else {
          throw new Error("Unsupported core viewer frame.");
        }
      }
    }

    async function* pollGrids(): AsyncGenerator<CoreObserveEvent> {
      let delay = GRID_POLL_MS;
      try {
        while (!pollSignal.aborted) {
          await waitFor(delay, pollSignal);
          if (pollSignal.aborted) return;
          let facts: unknown;
          try {
            facts = await readCoreTerminal(path, coreId, address, pollSignal);
          } catch {
            if (pollSignal.aborted) return;
            delay = Math.min(delay * 2, GRID_POLL_MAX_MS);
            continue;
          }
          if (
            typeof facts !== "object" ||
            facts === null ||
            !("cols" in facts) ||
            !("rows" in facts)
          ) {
            delay = Math.min(delay * 2, GRID_POLL_MAX_MS);
            continue;
          }
          const cols = facts.cols;
          const rows = facts.rows;
          if (typeof cols !== "number" || typeof rows !== "number" || cols < 1 || rows < 1) {
            delay = Math.min(delay * 2, GRID_POLL_MAX_MS);
            continue;
          }
          if (lastGrid?.cols === cols && lastGrid.rows === rows) {
            // 没变就退到 3 秒一次，少给机器目标加 ssh 往返。
            delay = Math.min(delay * 2, GRID_POLL_MAX_MS);
            continue;
          }
          delay = GRID_POLL_MS;
          lastGrid = { cols, rows };
          hasGrid = true;
          yield { kind: "resize", cols, rows };
        }
      } finally {
        pollAbort.abort();
      }
    }

    if (!tracksGrid) {
      yield* frames();
      return;
    }
    yield* mergeObserve(frames(), pollGrids());
  } finally {
    clearTimeout(timeout);
    socket.destroy();
  }
}
