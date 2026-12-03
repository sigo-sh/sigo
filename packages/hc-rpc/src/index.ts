import { randomBytes } from "node:crypto";
import { createConnection, type Socket } from "node:net";

import {
  CoreIdentityChangedError,
  CoreProtocolError,
  CoreRpcError,
  CoreSessionError,
} from "./errors.ts";
import {
  CoreReader,
  encodeFrame,
  encodeJsonRpcRequest,
  FRAME_KIND,
  parseHandshakeResult,
  readReply,
} from "./framing.ts";
import { readSessionTerminal } from "./methods.ts";
import { CoreRpcSession } from "./session.ts";

export {
  CoreIdentityChangedError,
  CoreInputUnavailable,
  CoreProtocolError,
  CoreRpcError,
  CoreSessionError,
  isCoreFailure,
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
  DEFAULT_MAX_BUFFERED_EVENTS,
  DEFAULT_MAX_IN_FLIGHT,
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
  type CoreSessionCreditEvent,
  type CoreSessionCreditListener,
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
const { DATA, CREDIT, CLOSE, RESIZE } = FRAME_KIND;

async function helloFramed(socket: Socket, reader: CoreReader): Promise<string> {
  socket.write(encodeJsonRpcRequest(1, "hello", { generation: 1, framed: true }) + "\n");
  const identity = parseHandshakeResult(readReply(await reader.line(), 1));
  if (!identity.framed) throw new CoreProtocolError("Unsupported core handshake.");
  return identity.id;
}

interface LandedTerminalFile {
  path: string;
  foreground: string | undefined;
}

function terminalForeground(foreground: unknown): string | undefined {
  if (
    typeof foreground === "object" &&
    foreground &&
    "name" in foreground &&
    typeof foreground.name === "string"
  )
    return foreground.name;
}

export interface CoreFileTransfer {
  chunk(offset: number, data: Buffer): Promise<void>;
  finish(): Promise<LandedTerminalFile>;
  close(): void;
}

/** 独立连接按片上传。关闭前通知 core 丢弃尚未完成的传输。 */
export async function openCoreFileTransfer(
  path: string,
  coreId: string,
  address: string,
  name: string,
  bytes: number,
  expected: { pid: number; createdMs: number },
  signal: AbortSignal,
): Promise<CoreFileTransfer> {
  signal.throwIfAborted();
  const socket = createConnection({ path });
  const reader = new CoreReader(socket);
  const transfer = randomBytes(16).toString("hex");
  let id = 1;
  let begun = false;
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    signal.removeEventListener("abort", close);
    if (begun && !socket.destroyed) {
      socket.end(
        encodeFrame(
          0,
          DATA,
          Buffer.from(encodeJsonRpcRequest(++id, "terminal.put_abort", { transfer })),
        ),
      );
    } else socket.destroy();
  }
  signal.addEventListener("abort", close, { once: true });
  socket.setTimeout(RPC_TIMEOUT_MS, () => socket.destroy());
  async function call(method: string, params: object) {
    signal.throwIfAborted();
    if (closed) throw new CoreProtocolError("Core file transfer is closed.");
    const requestId = ++id;
    socket.write(
      encodeFrame(0, DATA, Buffer.from(encodeJsonRpcRequest(requestId, method, params))),
    );
    const reply = await reader.frame();
    if (reply?.channel !== 0 || reply.kind !== DATA)
      throw new CoreProtocolError("Missing core file reply.");
    signal.throwIfAborted();
    return readReply(reply.data, requestId);
  }
  async function instance() {
    const value = await call("terminal.get", { terminal: address });
    if (
      !value ||
      typeof value !== "object" ||
      !("state" in value) ||
      value.state !== "live" ||
      !("created_ms" in value) ||
      value.created_ms !== expected.createdMs ||
      !("pid" in value) ||
      value.pid !== expected.pid
    )
      throw new CoreProtocolError("Terminal is unavailable for file transfer.");
    return terminalForeground("foreground" in value ? value.foreground : undefined);
  }
  try {
    if ((await helloFramed(socket, reader)) !== coreId) throw new CoreIdentityChangedError();
    await instance();
    begun = true;
    const reply = await call("terminal.put_begin", { terminal: address, name, bytes, transfer });
    if (
      !reply ||
      typeof reply !== "object" ||
      !("transfer" in reply) ||
      reply.transfer !== transfer
    )
      throw new CoreProtocolError("Invalid core file begin reply.");
    socket.setTimeout(0);
    return {
      async chunk(offset: number, data: Buffer) {
        socket.setTimeout(RPC_TIMEOUT_MS);
        const reply = await call("terminal.put_chunk", {
          transfer,
          offset,
          data: data.toString("base64"),
        });
        if (
          !reply ||
          typeof reply !== "object" ||
          !("bytes" in reply) ||
          reply.bytes !== offset + data.byteLength
        )
          throw new CoreProtocolError("Invalid core file chunk reply.");
        socket.setTimeout(0);
      },
      async finish() {
        socket.setTimeout(RPC_TIMEOUT_MS);
        await instance();
        const reply = await call("terminal.put_finish", { transfer });
        begun = false;
        if (
          !reply ||
          typeof reply !== "object" ||
          !("bytes" in reply) ||
          reply.bytes !== bytes ||
          !("path" in reply) ||
          typeof reply.path !== "string"
        )
          throw new CoreProtocolError("Invalid core file finish reply.");
        return { path: reply.path, foreground: await instance() };
      },
      close,
    };
  } catch (error) {
    close();
    throw error;
  }
}

/** 宿主 core 的 terminal.put 经已配置的机器连接分块转发，由目标 core 保存文件。 */
export async function putMachineTerminalFile(
  socketPath: string,
  route: {
    hostCoreId: string;
    coreId: string;
    machineName: string;
    address: string;
    pid: number;
    createdMs: number;
  },
  name: string,
  bytes: Buffer,
  signal: AbortSignal,
): Promise<LandedTerminalFile | undefined> {
  signal.throwIfAborted();
  const socket = createConnection({ path: socketPath, signal });
  const reader = new CoreReader(socket);
  const terminal = `${route.coreId}/${route.address}`;
  const address = `${route.machineName}/${route.address}`;
  async function call(id: number, method: string, params: object) {
    signal.throwIfAborted();
    socket.write(encodeFrame(0, DATA, Buffer.from(encodeJsonRpcRequest(id, method, params))));
    const reply = await reader.frame();
    if (reply?.channel !== 0 || reply.kind !== DATA)
      throw new CoreProtocolError("Missing core file reply.");
    signal.throwIfAborted();
    return readReply(reply.data, id);
  }
  async function matchingInstance(id: number) {
    const value = await call(id, "terminal.get", { terminal }).catch((error: unknown) => {
      if (
        error instanceof CoreRpcError &&
        typeof error.kind === "string" &&
        ["not_found", "finished", "unavailable", "machine_unknown"].includes(error.kind)
      )
        return;
      throw error;
    });
    if (
      typeof value === "object" &&
      value !== null &&
      "address" in value &&
      value.address === address &&
      "state" in value &&
      value.state === "live" &&
      "created_ms" in value &&
      value.created_ms === route.createdMs &&
      "pid" in value &&
      value.pid === route.pid
    )
      return {
        foreground: terminalForeground("foreground" in value ? value.foreground : undefined),
      };
  }
  try {
    socket.setTimeout(RPC_TIMEOUT_MS, () => socket.destroy());
    if ((await helloFramed(socket, reader)) !== route.hostCoreId || !(await matchingInstance(2)))
      return;
    socket.setTimeout(0);
    const reply = await call(3, "terminal.put", { terminal, name, data: bytes.toString("base64") });
    if (
      typeof reply !== "object" ||
      reply === null ||
      !("bytes" in reply) ||
      reply.bytes !== bytes.length ||
      !("path" in reply) ||
      typeof reply.path !== "string"
    )
      throw new CoreProtocolError("Invalid core file reply.");
    socket.setTimeout(RPC_TIMEOUT_MS);
    const instance = await matchingInstance(4);
    if (instance) return { path: reply.path, ...instance };
  } finally {
    socket.destroy();
  }
}

export type CoreObserveEvent =
  | { kind: "resize"; cols: number; rows: number }
  | { kind: "data"; data: Uint8Array };

/** PTY 尺寸：列数和行数。 */
export type Grid = { cols: number; rows: number };
export type ViewerCommand = { kind: "data"; data: Uint8Array } | ({ kind: "resize" } & Grid);
export type SendViewerCommand = (command: ViewerCommand) => boolean;

export interface CoreAttachedInstance {
  pid: number;
  createdMs: number;
}

export interface ObserveCoreOptions {
  /** 可选复用已有的本机 core 共享控制会话，避免远端/旧 core 尺寸轮询额外建连。 */
  session?: CoreRpcSession;
  onInstance?: (instance: CoreAttachedInstance) => void;
  /** attach 时请 core 在首画前先重放的主屏历史行数（SIGO-287，本地 VT 用）。 */
  history?: number;
}

export function observeCore(
  path: string,
  coreId: string,
  address: string,
  signal: AbortSignal,
  options?: ObserveCoreOptions,
): AsyncGenerator<CoreObserveEvent> {
  return readViewer(
    path,
    coreId,
    address,
    signal,
    undefined,
    options?.session,
    options?.onInstance,
    options?.history,
  );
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
  if (first.done || !send) throw new CoreProtocolError("Active viewer closed before attach.");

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
 * 复用独立 framed RPC 会话读取终端尺寸（避免在 attach 画面帧通道混入 RPC 回复），画面流结束立即中止。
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
  sharedSession?: CoreRpcSession,
  onInstance?: (instance: CoreAttachedInstance) => void,
  history?: number,
): AsyncGenerator<CoreObserveEvent> {
  const socket = createConnection({ path, signal });
  const reader = new CoreReader(socket);
  const timeout = setTimeout(
    () => socket.destroy(new CoreProtocolError("Core attach timed out.")),
    RPC_TIMEOUT_MS,
  );
  try {
    // 在实际 attach 的同一条连接上核对身份，防止目录查询后 socket 被替换。
    if ((await helloFramed(socket, reader)) !== coreId) return;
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
            ...(!active && history && { history }),
          }),
        ),
      ),
    );
    const reply = await reader.frame();
    if (!reply || reply.channel !== 0 || reply.kind !== DATA) {
      throw new CoreProtocolError("Missing core attach reply.");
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
      throw new CoreProtocolError("Unsupported core attach response.");
    }

    if (result.terminal.address !== address) return;
    const terminal = result.terminal;
    if (
      onInstance &&
      "pid" in terminal &&
      typeof terminal.pid === "number" &&
      Number.isSafeInteger(terminal.pid) &&
      terminal.pid > 0 &&
      "created_ms" in terminal &&
      typeof terminal.created_ms === "number" &&
      Number.isSafeInteger(terminal.created_ms) &&
      terminal.created_ms >= 0
    )
      onInstance({ pid: terminal.pid, createdMs: terminal.created_ms });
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

    // 下游接收后才归还 credit，同一轮里接收的帧攒成一条归还（SIGO-296）：刷屏时 core 一帧几 KB、一秒几千帧，
    // 逐帧回一条 CREDIT 就是几千次小写入。攒到这一轮的宏任务结束再写，限流语义不变（只晚一轮）。
    let owed = 0;
    let returning: ReturnType<typeof setImmediate> | undefined;
    const returnCredit = () => {
      returning = undefined;
      if (!owed || socket.destroyed) return;
      const credit = Buffer.allocUnsafe(4);
      credit.writeUInt32LE(owed);
      owed = 0;
      socket.write(encodeFrame(channel, CREDIT, credit));
    };

    async function* frameEvents(): AsyncGenerator<CoreObserveEvent> {
      try {
        yield* receivedFrames();
      } finally {
        if (returning) clearImmediate(returning);
      }
    }

    async function* receivedFrames(): AsyncGenerator<CoreObserveEvent> {
      for (let message = await reader.frame(); message; message = await reader.frame()) {
        if (message.channel !== channel) throw new CoreProtocolError("Unexpected core channel.");
        if (message.kind === CLOSE) return;
        if (message.kind === RESIZE && message.data.length === 4) {
          const cols = message.data.readUInt16LE(0);
          const rows = message.data.readUInt16LE(2);
          if (!cols || !rows) throw new CoreProtocolError("Invalid core grid.");
          clearTimeout(timeout);
          hasGrid = true;
          lastGrid = { cols, rows };
          yield { kind: "resize", cols, rows };
        } else if (message.kind === DATA && (active || hasGrid)) {
          clearTimeout(timeout);
          yield { kind: "data", data: message.data };
          // 下游接收这一帧后才归还 credit，限制慢连接的缓存。
          owed += message.data.length;
          returning ??= setImmediate(returnCredit);
        } else {
          throw new CoreProtocolError("Unsupported core viewer frame.");
        }
      }
    }

    async function* pollGrids(): AsyncGenerator<CoreObserveEvent> {
      let delay = GRID_POLL_MS;
      let ownedPollSession: CoreRpcSession | undefined;
      try {
        while (!pollSignal.aborted) {
          await waitFor(delay, pollSignal);
          if (pollSignal.aborted) return;
          let facts: unknown;
          const useShared =
            sharedSession !== undefined &&
            sharedSession.state === "open" &&
            sharedSession.coreId === coreId;
          try {
            let activeSession: CoreRpcSession;
            if (useShared) {
              activeSession = sharedSession;
            } else {
              if (!ownedPollSession || ownedPollSession.state !== "open") {
                ownedPollSession?.close();
                ownedPollSession = await CoreRpcSession.connect(path, {
                  expectedCoreId: coreId,
                  signal: pollSignal,
                });
              }
              activeSession = ownedPollSession;
            }
            facts = await readSessionTerminal(activeSession, address, pollSignal);
          } catch {
            if (pollSignal.aborted) return;
            if (!useShared) {
              ownedPollSession?.close();
              ownedPollSession = undefined;
            }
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
        ownedPollSession?.close();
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
