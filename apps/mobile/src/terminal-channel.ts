import { MountUplink } from "@sigo/terminals/client";
import {
  decodeDownstreamRecord,
  encodeTerminalRecord,
  TerminalRecordReader,
  type ChannelEndReason,
  type ControlHolder,
  type ControlRecord,
  type DownstreamRecord,
  type InputRejection,
  type PasteResult,
  type TerminalGrid,
  type TerminalImageType,
  type TerminalReference,
  type UpstreamRecord,
} from "@sigo/terminals/contract";

import {
  EnvironmentError,
  type DeviceSigner,
  type EnvironmentConnection,
  type RecordsTunnel,
} from "./environment/connection.ts";
import { proveDevice } from "./environment/join.ts";

// 手机的终端数据通道（ADR-0028，SIGO-294）：与 Web 同一种二进制记录，经中继端到端加密隧道直达电脑上的本机数据通道。
// 一个终端页一条通道、一个挂载；字节原样交给原生 expo-libghostty，不经 JSON / base64 编解码。
// 接管与 RESIZE 合成一条 take 记录，回执按 takeId 对账；输入与改尺寸带回执里的代次（epoch）。每条输入与图片分片
// 带序号，Companion 逐片回执（SIGO-300）：代次过期等被拒时字节不写，这里以 `InputRejected` 告诉调用方，草稿不丢。
// takeId、序号与切片由 `@sigo/terminals/client` 的 MountUplink 对账（与 Web 的数据通道 worker 共用）。

const MOUNT_ID = 1;

/** 控制状态：谁持有输入权（别处持有时带 `holder`），以及服务端按挂载单调分配的代次。 */
export interface ChannelControl {
  owner: "none" | "self" | "other";
  holder?: ControlHolder;
  epoch: number;
  viewers: ControlHolder[];
}

export type ChannelEvent =
  | ({ kind: "control" } & ChannelControl)
  | { kind: "resize"; cols: number; rows: number }
  | { kind: "data"; data: Uint8Array };

/** 接管没有成功：`conflict` 是别的设备刚接管（代次已变），`unavailable` 是终端或 core 此刻接不了。 */
export class TakeRefused extends Error {
  readonly result: "conflict" | "unavailable";
  constructor(result: "conflict" | "unavailable") {
    super(`Terminal take ${result}.`);
    this.result = result;
  }
}

/** 输入或图片分片被 Companion 拒了，字节没有写进终端（SIGO-300）。 */
export class InputRejected extends Error {
  readonly reason: InputRejection;
  constructor(reason: InputRejection) {
    super(`Terminal input rejected: ${reason}.`);
    this.reason = reason;
  }
}

/** 通道已经结束（终端页关闭、隧道断开、Companion 结束通道）。 */
export class ChannelClosed extends Error {
  constructor() {
    super("Terminal channel closed.");
  }
}

export interface TerminalImage {
  type: TerminalImageType;
  data: Uint8Array;
  bracketed: boolean;
}

export interface TerminalChannel {
  /** 依次产出控制、尺寸与终端字节；通道正常结束时返回，终端失效等按 `EnvironmentError` 抛出。只能读一次。 */
  readonly events: AsyncGenerator<ChannelEvent, ChannelEndReason | undefined>;
  /** 按 `grid` 接管：回执到达时以新的控制状态兑现，冲突或不可用时以 `TakeRefused` 拒绝。 */
  take(grid: TerminalGrid): Promise<ChannelControl>;
  /**
   * 以 `epoch` 写入字节（按单条上限切片，一次发出）。全部切片都写进终端才兑现；任一片被拒以 `InputRejected`
   * 拒绝（之前的切片可能已写入），通道先关时以 `ChannelClosed` 拒绝（字节可能已到也可能没到）。
   */
  input(epoch: number, bytes: Uint8Array): Promise<void>;
  /** 已持有输入权时改尺寸。 */
  resize(epoch: number, grid: TerminalGrid): Promise<void>;
  /** 终端页可见性（后台或被首页盖住时不可见，Companion 据此不让这个挂载接管）。 */
  setVisible(visible: boolean): void;
  /** 以 `epoch` 粘贴一张图片：切片发出，等 Companion 的结果；`signal` 中止时发取消。 */
  pasteImage(epoch: number, image: TerminalImage, signal: AbortSignal): Promise<PasteResult>;
  close(): void;
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve(value: T): void;
  reject(reason: unknown): void;
}

/** 等回执的承诺；没人等时（发送已失败、通道已关）被拒也不算未处理。 */
function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  promise.catch(() => undefined);
  return { promise, resolve, reject };
}

function controlOf(record: ControlRecord): ChannelControl {
  const { epoch, viewers } = record;
  return record.owner === "other"
    ? { owner: "other", holder: record.holder, epoch, viewers }
    : { owner: record.owner, epoch, viewers };
}

function unmountedError(reason: Extract<DownstreamRecord, { kind: "unmounted" }>["reason"]) {
  if (reason === "terminal_unavailable" || reason === "terminal_ended")
    return new EnvironmentError(404);
  if (reason === "denied") return new EnvironmentError(403);
  return new EnvironmentError(503);
}

/** 接不上本机数据通道时最多试几次（含接入后的重试）。 */
const OPEN_ATTEMPTS = 3;

/**
 * 打开记录隧道：带 observe 持钥证明。没有 AccessSession（首次打开、冷启动、会话过期）时挑战返回 401 或 Companion
 * 接不上本机数据通道，先接入环境再重试；撤权等真正被拒的情况在接入时以 401 / `AccessRefused` 抛出。
 * 挑战绑定签发时的会话：冷启动时别的请求也在接入、会话刚被换掉，证明会落空，所以接入后再多试一次。
 */
async function openTunnel(environment: EnvironmentConnection, signal: AbortSignal) {
  const open = environment.openRecords;
  if (!open) throw new EnvironmentError(501);
  const device = await environment.device();
  if (!device) throw new EnvironmentError(401);
  const attempt = async (signer: DeviceSigner): Promise<RecordsTunnel | number> => {
    try {
      const proof = await proveDevice(environment.post, signer, "observe", signal);
      const tunnel = await open(JSON.stringify(proof), signal);
      if (tunnel.head.status === 200) return tunnel;
      tunnel.close();
      return tunnel.head.status;
    } catch (error) {
      if (error instanceof EnvironmentError && error.status === 401) return 401;
      throw error;
    }
  };
  for (let tries = 1; ; tries += 1) {
    const result = await attempt(device);
    if (typeof result !== "number") return result;
    if (tries === OPEN_ATTEMPTS) throw new EnvironmentError(result);
    if (tries === 1) await environment.join(signal);
  }
}

export async function openTerminalChannel(
  environment: EnvironmentConnection,
  reference: TerminalReference,
  visible: boolean,
  signal: AbortSignal,
): Promise<TerminalChannel> {
  const tunnel = await openTunnel(environment, signal);
  const reader = new TerminalRecordReader(decodeDownstreamRecord);
  const body = tunnel.body[Symbol.asyncIterator]();
  let closed = false;
  let nextPasteId = 1;
  /** 一次写入（输入或一张图片）：切片逐片回执；输入在最后一片写入后兑现，图片等 paste 结果。 */
  interface Sending {
    pending: Deferred<void>;
    remaining: number;
  }
  const uplink = new MountUplink<Sending>(MOUNT_ID);
  const takes = new Map<number, Deferred<ChannelControl>>();
  const pastes = new Map<number, Deferred<PasteResult>>();

  function close() {
    if (closed) return;
    closed = true;
    tunnel.close();
    for (const pending of [
      ...takes.values(),
      ...pastes.values(),
      ...uplink.takeInflight().map((sending) => sending.pending),
    ])
      pending.reject(new ChannelClosed());
    takes.clear();
    pastes.clear();
  }

  function sending(records: UpstreamRecord[], token: Sending) {
    token.remaining = records.length;
    return send(...records);
  }
  signal.addEventListener("abort", close, { once: true });

  function send(...records: UpstreamRecord[]) {
    if (closed) return Promise.reject(new ChannelClosed());
    const parts = records.map(encodeTerminalRecord);
    const message = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
    let offset = 0;
    for (const part of parts) {
      message.set(part, offset);
      offset += part.length;
    }
    return tunnel.send(message).catch((error: unknown) => {
      close();
      throw error;
    });
  }

  /** 按需从隧道读出下一批记录；隧道结束时返回 undefined。 */
  const buffered: DownstreamRecord[] = [];
  async function nextRecord(): Promise<DownstreamRecord | undefined> {
    while (!buffered.length) {
      const chunk = await body.next();
      if (chunk.done) {
        reader.finish();
        return undefined;
      }
      buffered.push(...reader.push(chunk.value));
    }
    return buffered.shift();
  }

  // 不等 hello 再挂载：中继桥接在回 200 之后才开始转发，hello 可能先到先丢（见 SIGO-294 证据）；版本已由子协议定下。
  try {
    // 首屏只要当前屏幕：原生终端的回看沿用观察流的行为，不在打开时多拉 core 的近期历史。
    await send({ kind: "mount", mountId: MOUNT_ID, visible, reference, screenOnly: true });
  } catch (error) {
    close();
    throw error;
  }

  async function* events(): AsyncGenerator<ChannelEvent, ChannelEndReason | undefined> {
    try {
      for (;;) {
        const record = await nextRecord();
        if (!record) return undefined;
        switch (record.kind) {
          case "end":
            return record.reason;
          case "hello":
          case "mounted":
            break;
          case "unmounted":
            throw unmountedError(record.reason);
          case "output":
            yield { kind: "data", data: record.data };
            break;
          case "size":
            yield { kind: "resize", cols: record.cols, rows: record.rows };
            break;
          case "control": {
            const control = controlOf(record);
            const answer = uplink.control(record);
            const pending = answer && takes.get(answer.takeId);
            if (answer && pending) {
              takes.delete(answer.takeId);
              if (answer.take === "taken") pending.resolve(control);
              else pending.reject(new TakeRefused(answer.take));
            }
            yield { kind: "control", ...control };
            break;
          }
          case "input_receipt": {
            const answer = uplink.receipt(record);
            if (!answer) break;
            if (answer.result === "rejected") {
              uplink.forget(answer.token);
              answer.token.pending.reject(new InputRejected(answer.reason));
              break;
            }
            answer.token.remaining -= 1;
            if (!answer.token.remaining) answer.token.pending.resolve();
            break;
          }
          case "paste": {
            const pending = pastes.get(record.pasteId);
            pastes.delete(record.pasteId);
            pending?.resolve(record.result);
            break;
          }
        }
      }
    } finally {
      close();
    }
  }

  return {
    events: events(),
    async take(grid) {
      const record = uplink.take(grid);
      const pending = deferred<ChannelControl>();
      if (record.kind === "take") takes.set(record.takeId, pending);
      await send(record);
      return pending.promise;
    },
    async input(epoch, bytes) {
      if (!bytes.length) return;
      const input: Sending = { pending: deferred<void>(), remaining: 0 };
      await sending(uplink.input(bytes, input, epoch), input);
      return input.pending.promise;
    },
    resize(epoch, grid) {
      return send({ kind: "resize", mountId: MOUNT_ID, epoch, cols: grid.cols, rows: grid.rows });
    },
    setVisible(next) {
      if (!closed)
        send({ kind: "visibility", mountId: MOUNT_ID, visible: next }).catch(() => undefined);
    },
    async pasteImage(epoch, image, pasteSignal) {
      const pasteId = nextPasteId++;
      const pending = deferred<PasteResult>();
      pastes.set(pasteId, pending);
      const cancel = () => {
        if (!pastes.delete(pasteId)) return;
        pending.reject(pasteSignal.reason);
        send({ kind: "paste_cancel", mountId: MOUNT_ID, pasteId }).catch(() => undefined);
      };
      pasteSignal.addEventListener("abort", cancel, { once: true });
      // 分片被拒（代次过期、没有输入权）时以 InputRejected 结束，不再等 paste 结果。
      const chunks: Sending = { pending: deferred<void>(), remaining: 0 };
      chunks.pending.promise.catch((error: unknown) => pending.reject(error));
      try {
        const records = uplink.image({ ...image, pasteId }, chunks, epoch);
        chunks.remaining = records.length;
        for (const record of records) {
          pasteSignal.throwIfAborted();
          await send(record);
        }
        return await pending.promise;
      } finally {
        uplink.forget(chunks);
        pasteSignal.removeEventListener("abort", cancel);
        pastes.delete(pasteId);
      }
    },
    close,
  };
}
