import { constants, createDeflateRaw } from "node:zlib";

import {
  MAX_TERMINAL_HOST_INPUT_BYTES,
  terminalHostGreetingSchema,
  terminalHostMessageSchema,
  type TerminalHostGreeting,
  type ScreenControlVersion,
  type ScreenTakeResult,
  type TerminalHostMessage,
  type TerminalHostRequest,
} from "./contract.ts";
import type { LoadedTerminalHost } from "./native.ts";
import { serveTerminalHostPort, type ServeOptions, type TerminalHostPort } from "./port.ts";
import { RemotePacer, type RemotePacerStats } from "./remote-pacer.ts";
import {
  encodeRemoteRecord,
  MAX_SCREEN_PENDING_INPUT,
  remoteHostRequestSchema,
  SCREEN_PROTOCOL_VERSION,
  type RemoteHostRequest,
} from "./remote.ts";

// Companion 内嵌的 Host 对远端（经中继的设备、本机浏览器）提供的通道（SIGO-189）：同一套端口协议
// （serveTerminalHostPort），只是端口换成「压缩下行流 + 成批上行请求」，并由 RemotePacer 替远端决定
// 何时给 Host 发 ready，让链路上的积压有上界。接管与输入（含 SIGO-186 的 key / mouse）也走这条通道、由 Host
// 编码执行，但只在装配方的 `authorizeInput` 认可（这个访问会话经 TerminalControl 持有该终端的输入权）时才交给 Host。

export interface RemoteTerminalHost {
  /** 下行字节流：deflate-raw，每批同步刷出；流里是远程记录（见 remote.ts）。 */
  readonly body: ReadableStream<Uint8Array>;
  /** 远端的一批请求（未校验）：按序处理，不合规的丢掉。 */
  deliver(messages: readonly unknown[]): void;
  /** 结束通道：取消全部订阅，下行流正常结束。 */
  close(): void;
  stats(): RemotePacerStats;
}

export interface RemoteServeOptions extends ServeOptions {
  /**
   * 这一刻远端能否写这个终端（接管、输入、按键、鼠标、尺寸、焦点）。Companion 按 TerminalControl 的租约答：
   * 仲裁仍在 TerminalControl，Host 只执行。省略时一律不许写。
   */
  authorizeInput?: (terminal: { readonly coreId: string; readonly address: string }) => boolean;
  /** 接管等租约的上限（毫秒），默认 10 秒（与隧道握手超时相同）。 */
  leaseWaitMs?: number;
  screenControl?: (
    target: { coreId: string; address: string },
    version: ScreenControlVersion,
    onClose: () => void,
    onHide: () => void,
  ) => ScreenArbitration;
}

type ScreenArbitration =
  | {
      result: Extract<ScreenTakeResult, { status: 200 }>;
      valid(): boolean;
      release(): void;
      beforeInput?(): void;
    }
  | { result: Exclude<ScreenTakeResult, { status: 200 }> };

interface ScreenAttempt {
  requestId: number;
  takeId: number;
  active: boolean;
  lease?: Omit<Extract<ScreenArbitration, { result: { status: 200 } }>, "result">;
}

interface ScreenSubscription {
  attempt?: ScreenAttempt;
  seq: number;
  part: number;
  paused: boolean;
  pending: Map<number, number>;
}

function decodeBase64(value: string): Uint8Array {
  return new Uint8Array(Buffer.from(value, "base64"));
}

/** 接管等 Companion 记下租约的上限与轮询间隔（毫秒）。经中继时租约请求要另开隧道，通常晚到一两个往返。 */
const LEASE_WAIT_MS = 10_000;
const LEASE_POLL_MS = 20;

/** 下行流缓冲的水位；在途字节由 RemotePacer 约束，这里只是给 Node 的读取方一个节拍。 */
const BODY_HIGH_WATER_BYTES = 64 * 1024;

export function serveRemoteTerminalHost(
  host: LoadedTerminalHost,
  {
    authorizeInput = () => false,
    leaseWaitMs = LEASE_WAIT_MS,
    screenControl,
    ...options
  }: RemoteServeOptions = {},
): RemoteTerminalHost {
  const screens = new Map<string, ScreenSubscription>();
  const seenScreenIds = new Set<string>();
  const targets = new Map<string, { coreId: string; address: string }>();
  /** 拆段输入：每个订阅最多一段在拼（新序号到了丢掉旧的）。 */
  const partial = new Map<
    string,
    { seq: number; format: string; chunks: Uint8Array[]; bytes: number }
  >();
  const listeners = {
    message: [] as ((event: { data: unknown }) => void)[],
    close: [] as (() => void)[],
  };
  const deflate = createDeflateRaw({ level: 6 });
  let sink!: ReadableStreamDefaultController<Uint8Array>;
  let closed = false;
  let flushing = false;
  /** 这一批里出过帧的订阅：压缩刷出、字节计入在途之后才告诉 pacer（否则会在字节入账前就放行）。 */
  let emitted = new Set<string>();
  const toHost = (request: TerminalHostRequest) => {
    for (const listener of listeners.message) listener({ data: request });
  };
  const pacer = new RemotePacer({
    now: () => performance.now(),
    grant: (id) => toHost({ kind: "ready", id }),
    setTimer: (run, ms) => setTimeout(run, ms),
    clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  });

  deflate.on("data", (chunk: Buffer) => {
    if (closed) return;
    pacer.sent(chunk.length);
    sink.enqueue(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.length));
  });
  deflate.on("error", () => close());

  /** 同一轮里写进的记录合成一次同步刷出：一批帧只出一段压缩数据。 */
  function write(record: Uint8Array) {
    if (closed) return;
    deflate.write(record);
    if (flushing) return;
    flushing = true;
    queueMicrotask(() => {
      flushing = false;
      if (closed) return;
      const batch = emitted;
      emitted = new Set();
      deflate.flush(constants.Z_SYNC_FLUSH, () => {
        if (closed) return;
        for (const id of batch) pacer.emitted(id);
      });
    });
  }

  const port: TerminalHostPort = {
    postMessage(message: unknown) {
      // Host 经端口发出的每条消息都是线上结构：按 schema 收窄一次再编码（不把 unknown 断言成某一种）。
      const parsed = terminalHostMessageSchema.safeParse(message);
      const outgoing: TerminalHostGreeting | TerminalHostMessage | undefined = parsed.success
        ? parsed.data
        : (() => {
            const greeting = terminalHostGreetingSchema.safeParse(message);
            return greeting.success ? greeting.data : undefined;
          })();
      if (!outgoing) return;
      if (outgoing.kind === "control") {
        const attempt = screens.get(outgoing.id)?.attempt;
        if (attempt?.takeId === outgoing.takeId) {
          attempt.active = outgoing.state === "active";
          if (!attempt.active) attempt.lease?.release();
        }
      }
      if (
        outgoing.kind === "written" ||
        outgoing.kind === "unsent" ||
        outgoing.kind === "unknown"
      ) {
        const pending = screens.get(outgoing.id)?.pending;
        if (pending) {
          const requestId = pending.get(outgoing.seq);
          if (requestId === undefined) return;
          pending.delete(outgoing.seq);
          return write(encodeRemoteRecord({ ...outgoing, requestId }));
        }
      }
      if (outgoing.kind === "frame") emitted.add(outgoing.id);
      else if (outgoing.kind === "end") {
        pacer.close(outgoing.id);
        clearScreen(outgoing.id);
        targets.delete(outgoing.id);
        partial.delete(outgoing.id);
        unpark(outgoing.id);
      }
      write(encodeRemoteRecord(outgoing));
    },
    start: () => undefined,
    on(event: "message" | "close", listener: ((event: { data: unknown }) => void) & (() => void)) {
      listeners[event].push(listener);
      return port;
    },
  };

  function close() {
    if (closed) return;
    // 删除当前键不影响 Map 的迭代。
    for (const id of screens.keys()) clearScreen(id);
    for (const id of parked.keys()) unpark(id);
    for (const listener of listeners.close) listener();
    closed = true;
    deflate.destroy();
    try {
      sink.close();
    } catch {
      // 读取方已取消：流已关闭。
    }
  }

  const body = new ReadableStream<Uint8Array>(
    {
      start(controller) {
        sink = controller;
      },
      cancel: () => close(),
    },
    new ByteLengthQueuingStrategy({ highWaterMark: BODY_HIGH_WATER_BYTES }),
  );
  if (screenControl)
    write(encodeRemoteRecord({ kind: "screen-hello", version: SCREEN_PROTOCOL_VERSION }));
  serveTerminalHostPort(port, host, options);

  const mayWrite = (id: string) => {
    const target = targets.get(id);
    return target !== undefined && authorizeInput(target);
  };
  const refuse = (message: TerminalHostMessage) => write(encodeRemoteRecord(message));

  /** 拼拆段输入；整段到齐返回字节，未完或超限返回 undefined（超限即报 unsent）。 */
  function assemble(message: Extract<RemoteHostRequest, { kind: "input" | "guarded-paste" }>) {
    const piece = decodeBase64(message.data);
    const format =
      message.kind === "guarded-paste"
        ? `${message.kind}:${message.takeId}:${message.bracketed}`
        : message.kind;
    let current = partial.get(message.id);
    if (!current || current.seq !== message.seq)
      current = { seq: message.seq, format, chunks: [], bytes: 0 };
    current.chunks.push(piece);
    current.bytes += piece.length;
    if (current.format !== format || current.bytes > MAX_TERMINAL_HOST_INPUT_BYTES) {
      partial.delete(message.id);
      refuse({
        kind: "unsent",
        id: message.id,
        seq: message.seq,
        ...(message.requestId !== undefined && { requestId: message.requestId }),
      });
      return undefined;
    }
    if (message.more) {
      partial.set(message.id, current);
      return undefined;
    }
    partial.delete(message.id);
    const data = new ArrayBuffer(current.bytes);
    const view = new Uint8Array(data);
    let offset = 0;
    for (const chunk of current.chunks) {
      view.set(chunk, offset);
      offset += chunk.length;
    }
    return data;
  }

  type Write = Extract<
    TerminalHostRequest,
    { kind: "take" | "input" | "guarded-paste" | "resize" | "focus" | "key" | "mouse" }
  >;
  /**
   * 接管先于 Companion 记下租约到达（远端「接管 + 这次按键」不等回执，租约走另一个请求）：这条订阅的接管与之后的
   * 写入按序暂存，租约一到原样交给 Host；等不到（被拒、超时）就逐条报没发出。
   */
  const parked = new Map<
    string,
    { writes: Write[]; deadline: number; timer?: ReturnType<typeof setTimeout> }
  >();

  /** 写类请求交给 Host；输入类顺带催 pacer 放行一次，回显不等节流间隔（SIGO-191）。 */
  function writeToHost(write: Write) {
    toHost(write);
    if (
      write.kind === "input" ||
      write.kind === "guarded-paste" ||
      write.kind === "key" ||
      write.kind === "mouse"
    )
      pacer.nudge(write.id);
  }

  function refusalOf(write: Write): TerminalHostMessage | undefined {
    if (
      write.kind === "input" ||
      write.kind === "guarded-paste" ||
      write.kind === "key" ||
      write.kind === "mouse"
    )
      return { kind: "unsent", id: write.id, seq: write.seq };
    if (write.kind === "take")
      return { kind: "control", id: write.id, state: "unavailable", takeId: write.takeId };
    return undefined;
  }

  function refuseAll(writes: readonly Write[]) {
    for (const write of writes) {
      const refusal = refusalOf(write);
      if (refusal) refuse(refusal);
    }
  }

  function unpark(id: string) {
    const entry = parked.get(id);
    if (!entry) return undefined;
    clearTimeout(entry.timer);
    parked.delete(id);
    return entry.writes;
  }

  function waitForLease(id: string) {
    const entry = parked.get(id);
    if (!entry || closed) return;
    if (mayWrite(id)) {
      for (const write of unpark(id) ?? []) writeToHost(write);
      return;
    }
    if (performance.now() >= entry.deadline) {
      refuseAll(unpark(id) ?? []);
      return;
    }
    entry.timer = setTimeout(() => waitForLease(id), LEASE_POLL_MS);
  }

  function writeRequest(
    message: Exclude<
      RemoteHostRequest,
      {
        kind:
          | "subscribe"
          | "unsubscribe"
          | "ready"
          | "pause"
          | "resume"
          | "history"
          | "cell"
          | "select"
          | "search";
      }
    >,
  ) {
    if (message.kind === "release") {
      // 远端自己放开（例如 Companion 拒了它的接管）：暂存的接管悄悄作废，只把没写出的输入报回。
      refuseAll((unpark(message.id) ?? []).filter(({ kind }) => kind !== "take"));
      return toHost(message);
    }
    let write: Write;
    if (message.kind === "input" || message.kind === "guarded-paste") {
      const data = assemble(message);
      if (!data) return;
      const { more: _more, ...request } = message;
      write = { ...request, data };
    } else write = message;
    const entry = parked.get(write.id);
    if (entry) {
      entry.writes.push(write);
      return;
    }
    if (mayWrite(write.id)) return writeToHost(write);
    if (write.kind === "take") {
      parked.set(write.id, { writes: [write], deadline: performance.now() + leaseWaitMs });
      return waitForLease(write.id);
    }
    const refusal = refusalOf(write);
    if (refusal) refuse(refusal);
  }

  function clearPartial(id: string, state: ScreenSubscription) {
    const piece = partial.get(id);
    if (piece) {
      partial.delete(id);
      const requestId = state.pending.get(piece.seq);
      state.pending.delete(piece.seq);
      refuse({ kind: "unsent", id, seq: piece.seq, ...(requestId !== undefined && { requestId }) });
    }
  }

  function clearScreen(id: string) {
    const state = screens.get(id);
    if (!state) return;
    clearPartial(id, state);
    state.attempt?.lease?.release();
    screens.delete(id);
  }

  function screenWrite(
    message: Extract<
      RemoteHostRequest,
      {
        kind: "take" | "release" | "resize" | "focus" | "input" | "guarded-paste" | "key" | "mouse";
      }
    >,
  ) {
    const { id, requestId } = message;
    const state = screens.get(id);
    const target = targets.get(id);
    if (!screenControl || !state || !target || requestId === undefined) return;
    if (message.kind === "take") {
      if (!message.screen || requestId <= (state.attempt?.requestId ?? 0)) return;
      const previous = state.attempt;
      const attempt: ScreenAttempt = {
        requestId,
        takeId: message.takeId,
        active: previous?.active ?? false,
      };
      const closeActive = () => {
        if (state.attempt !== attempt) return;
        clearPartial(id, state);
        delete attempt.lease;
        attempt.active = false;
        toHost({ kind: "release", id });
      };
      const hide = () => {
        if (state.attempt !== attempt) return;
        clearPartial(id, state);
        if (!attempt.active) toHost({ kind: "release", id });
      };
      clearPartial(id, state);
      // 同订阅续租沿用已有 active 通道。旧租约的关闭回调只属于旧请求。
      state.attempt = attempt;
      const answer = state.paused
        ? ({ result: { status: 409, error: "control_changed" } } as const)
        : screenControl(target, message.screen, closeActive, hide);
      if (!("valid" in answer) && previous?.lease) {
        previous.lease.release();
        attempt.active = false;
        toHost({ kind: "release", id });
      }
      refuse({ kind: "screen-take", id, requestId, result: answer.result });
      if ("valid" in answer) {
        attempt.lease = answer;
        writeToHost({
          kind: "take",
          id,
          cols: message.cols,
          rows: message.rows,
          takeId: message.takeId,
        });
      }
      return;
    }
    const attempt = state.attempt;
    const lease = attempt?.requestId === requestId ? attempt.lease : undefined;
    if (message.kind === "release") {
      lease?.release();
      return;
    }
    if (message.kind === "resize" || message.kind === "focus") {
      if (!state.paused && lease?.valid()) writeToHost(message);
      return;
    }
    const { seq } = message;
    const piece =
      message.kind === "input" || message.kind === "guarded-paste" ? message : undefined;
    const part = piece ? piece.part : 0;
    if (part === undefined || seq < state.seq) return;
    if (
      seq === state.seq &&
      (!partial.has(id) || part < state.part || state.pending.get(seq) !== requestId)
    )
      return;
    if (seq > state.seq) {
      clearPartial(id, state);
      state.seq = seq;
      state.part = 0;
    }
    if (
      state.paused ||
      !lease?.valid() ||
      part !== state.part ||
      (!state.pending.has(seq) && state.pending.size >= MAX_SCREEN_PENDING_INPUT)
    ) {
      if (partial.has(id)) clearPartial(id, state);
      else refuse({ kind: "unsent", id, seq, requestId });
      return;
    }
    state.pending.set(seq, requestId);
    if (piece) {
      if (piece.more && !piece.data) {
        if (partial.has(id)) clearPartial(id, state);
        else {
          state.pending.delete(seq);
          refuse({ kind: "unsent", id, seq, requestId });
        }
        return;
      }
      const data = assemble(piece);
      if (!data) {
        if (partial.has(id)) state.part++;
        else state.pending.delete(seq);
        return;
      }
      lease.beforeInput?.();
      if (piece.kind === "guarded-paste") {
        writeToHost({
          kind: piece.kind,
          id,
          seq,
          takeId: piece.takeId,
          bracketed: piece.bracketed,
          data,
        });
      } else writeToHost({ kind: piece.kind, id, seq, data });
    } else if (message.kind === "key" || message.kind === "mouse") {
      if (message.kind === "key" && message.event.action !== "release") lease.beforeInput?.();
      writeToHost(message);
    }
  }

  return {
    body,
    deliver(messages) {
      for (const raw of messages) {
        if (closed) return;
        const parsed = remoteHostRequestSchema.safeParse(raw);
        if (!parsed.success) continue;
        const message = parsed.data;
        switch (message.kind) {
          case "subscribe":
            if (targets.has(message.id)) break;
            if (screenControl) {
              if (seenScreenIds.has(message.id)) break;
              if (screens.size >= 64 || seenScreenIds.size >= 4096) {
                refuse({ kind: "end", id: message.id, reason: "unavailable" });
                break;
              }
              seenScreenIds.add(message.id);
              screens.set(message.id, {
                seq: -1,
                part: 0,
                paused: false,
                pending: new Map(),
              });
            }
            pacer.open(message.id);
            targets.set(message.id, { coreId: message.coreId, address: message.address });
            toHost({ ...message, paced: true });
            break;
          case "ready":
            // 远端的 ready 只是确认；给 Host 的 ready 由 pacer 按预算放行。
            if (message.received !== undefined) pacer.ack(message.received);
            break;
          case "unsubscribe":
            clearScreen(message.id);
            targets.delete(message.id);
            pacer.close(message.id);
            toHost(message);
            break;
          case "pause":
          case "resume": {
            const state = screens.get(message.id);
            if (state) {
              state.paused = message.kind === "pause";
              if (state.paused) clearPartial(message.id, state);
            }
            toHost(message);
            break;
          }
          case "history":
          // SIGO-192：选区与搜索只读 Host 那份 VT，不核对输入权。
          case "select":
          case "search":
          // 格子像素只影响 Host 的换算与接管中的 FACTS（接管本身另经授权），不算写类请求（SIGO-193）。
          case "cell":
            toHost(message);
            break;
          default:
            if (screenControl) screenWrite(message);
            else writeRequest(message);
        }
      }
    },
    close,
    stats: () => pacer.stats(),
  };
}
