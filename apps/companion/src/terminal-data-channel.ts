import type { CoreObservationRoute, CoreSessions } from "@sigo/environment/server";
import {
  decodeTerminalRecords,
  encodeTerminalRecord,
  MAX_TERMINAL_OUTPUT_CHUNK_BYTES,
  MAX_TERMINAL_RECORD_BYTES,
  TERMINAL_HISTORY_LINES,
  TERMINAL_RECORDS_VERSION,
  TerminalRecordError,
  type ChannelEndReason,
  type ControlRecord,
  type DownstreamRecord,
  type InputRejection,
  type TakeResult,
  type TerminalControlEvent,
  type TerminalReference,
  type UnmountReason,
  type UpstreamRecord,
} from "@sigo/terminals/contract";
import { observeTerminal, TerminalUnavailable, type TerminalControl } from "@sigo/terminals/server";

import { MountImages, openImageLanding, type OpenImageLanding } from "./terminal-data-images.ts";
import { OutputBudget } from "./terminal-output-budget.ts";
import type { WorkbenchAccess } from "./workbench.ts";

// 终端数据通道（SIGO-284，ADR-0028）：一条通道承载多个终端，core 的原始字节按二进制记录直接转发，
// 不经 JSON 或 base64。这一层与传输无关：本机监听上是 WebSocket（`terminal-records-socket.ts`），
// 之后的 MessagePort、中继转发复用同一个 `open`。
//
// 授权沿用 Access：打开前 `authorize` 核对会话（受信设备另要 `observe` 用途的持钥证明）；打开后
// `access.watch` 接住撤权、会话失效与换 core，立即结束整条通道并给出结束原因。客户端在通道里用
// mount 记录声明要挂的终端；接管、输入经 TerminalControl 仲裁，接管代次（epoch）由这里按挂载单调分配，
// 客户端按 takeId 对账。

/** 一条通道最多同时挂的终端（本机全挂，ADR-0028）。超出的 mount 回 `unmounted limit`。 */
const MAX_MOUNTS = 512;
/** 待写字节超过这个值时，终端输出暂停转发，等传输层排空。 */
const HIGH_WATER_BYTES = 1024 * 1024;
/** 待写字节超过这个值（控制记录不受背压，仍可能堆积）：以 backlog 结束，客户端重连后重新挂载。 */
const MAX_BACKLOG_BYTES = 16 * 1024 * 1024;
/**
 * 下行记录合批（SIGO-296）：同一轮事件循环里的记录拼成一条传输消息，单条消息不超过一条记录的上限（与合批前
 * 最大的消息一样大，传输与中继不必另设上限）。刷屏时 core 按 PTY 读的粒度（几 KB）一段段给字节，逐条发会让
 * 端口、客户端的数据通道 worker 与确认回路每秒处理上万条消息。
 */
const BATCH_BYTES = MAX_TERMINAL_RECORD_BYTES;
/**
 * 终端输出在两条传输消息之间至少隔这么久（攒满 BATCH_BYTES 的除外）。core 的套接字每读到一段（几 KB）就是一轮
 * 事件循环，只按轮合批仍是每秒数千条；距上次发出已超过间隔时本轮末尾立即发出（安静后的第一段不多等）。
 * 控制类记录（接管回执、输入回执、尺寸等）与回显不等间隔，见 ECHO_WINDOW_MS。
 */
const BATCH_INTERVAL_MS = 2;
/** 终端收到输入后这么久之内的输出算回显：本轮末尾立即发出，不排在别的终端刷屏的合批间隔后面。 */
const ECHO_WINDOW_MS = 1000;

/** 通道的对端：传输层实现。 */
export interface RecordTransport {
  /** 发出一段记录字节，返回此刻待写的字节数。 */
  send(bytes: Uint8Array): number;
  /** 待写字节排空（或连接已断）时 resolve。 */
  drained(): Promise<void>;
  /** 结束连接（`end` 记录已发出）；只调用一次。 */
  close(reason: ChannelEndReason): void;
}

export interface TerminalDataChannelOptions {
  coreSessions: CoreSessions;
  environmentId: string;
  terminalControl: TerminalControl;
  /** Companion 正在停止：此时结束的通道报 `shutdown`，不报换 core。 */
  shuttingDown?: () => boolean;
  /** 图片粘贴的落盘（默认经 herdr-core 文件 RPC；测试换替身）。 */
  openImageLanding?: OpenImageLanding;
}

/** 打开的通道：传输层把收到的消息交给 `receive`，对端断开时调 `close`。 */
export interface OpenChannel {
  receive(bytes: Uint8Array): void;
  close(): void;
}

/** 针对某个挂载的上行记录（通道级的 budget 不排进挂载队列）。 */
type MountRecord = Exclude<UpstreamRecord, { kind: "budget" }>;

export type ChannelRefusal = "session_required" | "invalid_request" | "invalid_proof";

interface Lease {
  generation: string;
  receipt: string;
  epoch: number;
}

interface Mount {
  id: number;
  reference: TerminalReference;
  controller: AbortController;
  visible: boolean;
  /** 首屏不带历史（mount 记录 bit1）。 */
  screenOnly: boolean;
  visibilityRevision: number;
  /** TerminalControl 给这条查看流的身份与当前代次（第一条控制事件到达后才有）。 */
  streamId?: string;
  generation?: string;
  epoch: number;
  last?: ControlRecord;
  lease?: Lease;
  /** 正在查看的 core 实例（图片落盘要核对同一实例）。 */
  route?: CoreObservationRoute;
  /** 最近一次写进输入的时刻（performance.now）；之后 ECHO_WINDOW_MS 内的输出按回显立即发出。 */
  inputAt: number;
  images?: MountImages;
  /** 控制投影就绪（第一条控制事件到达）或挂载已结束时兑现：早于它到的接管等它（review B8）。 */
  watching: Promise<void>;
  settleWatching: () => void;
}

export class TerminalDataChannels {
  readonly #options: TerminalDataChannelOptions;
  readonly #channels = new Set<DataChannel>();

  constructor(options: TerminalDataChannelOptions) {
    this.#options = options;
  }

  /** 当前开着的通道数。 */
  get size(): number {
    return this.#channels.size;
  }

  /** 打开前的授权：会话有效；受信设备另要 `observe` 用途的持钥证明（本机主人不要证明）。 */
  authorize(access: WorkbenchAccess, proof: unknown): ChannelRefusal | undefined {
    if (!access.active()) return "session_required";
    return access.authorize("observe", proof);
  }

  /** 打开一条通道（调用方已 `authorize`）：先发 hello，之后按收到的记录挂载、接管、输入。 */
  open(access: WorkbenchAccess, transport: RecordTransport): OpenChannel {
    const channel = new DataChannel(this.#options, access, transport, () =>
      this.#channels.delete(channel),
    );
    this.#channels.add(channel);
    channel.start();
    return channel;
  }

  /** 结束全部通道（Companion 停止）。 */
  closeAll(reason: ChannelEndReason): void {
    // 结束时通道把自己移出集合；Set 迭代中删除当前项是安全的。
    for (const channel of this.#channels) channel.end(reason);
  }
}

class DataChannel implements OpenChannel {
  readonly #options: TerminalDataChannelOptions;
  readonly #access: WorkbenchAccess;
  readonly #transport: RecordTransport;
  readonly #lifetime = new AbortController();
  readonly #mounts = new Map<number, Mount>();
  readonly #release: () => void;
  /**
   * 按挂载各自排队（SIGO-298）：同一终端的接管、输入、尺寸按到达顺序（接管完成前后面的输入不越过它）；
   * 一个终端等 core 接管（openActive 数百毫秒）时不挡别的终端。
   */
  readonly #queues = new Map<number, Promise<void>>();
  #ended = false;
  #cleanup: (() => void) | undefined;
  /** 客户端声明的输出流量上限（经中继的电脑）；没有声明时不限。 */
  #budget: OutputBudget | undefined;
  /** 还没交给传输的已编码记录（见 BATCH_BYTES），本轮事件循环结束时发出。 */
  readonly #batch: Uint8Array[] = [];
  #batchBytes = 0;
  #flushing: { readonly immediate: boolean; cancel(): void } | undefined;
  /** 最近一次交给传输的时刻（performance.now）。 */
  #flushedAt = Number.NEGATIVE_INFINITY;
  /** 最近一次交给传输后的待写字节数。 */
  #pending = 0;

  constructor(
    options: TerminalDataChannelOptions,
    access: WorkbenchAccess,
    transport: RecordTransport,
    release: () => void,
  ) {
    this.#options = options;
    this.#access = access;
    this.#transport = transport;
    this.#release = release;
  }

  start() {
    this.#send({
      kind: "hello",
      version: TERMINAL_RECORDS_VERSION,
      maxRecordBytes: MAX_TERMINAL_RECORD_BYTES,
    });
    // hello 立即发出：对端据此确认通道已打开，不等本轮合批。
    this.#flush();
    // 撤权、退出登录、会话到期、换 core、Companion 停止都由 access.watch 推过来、当场中止 lifetime（不轮询）。
    this.#cleanup = this.#access.watch(this.#lifetime);
    const lost = () => this.end(this.#lostReason());
    if (this.#lifetime.signal.aborted) lost();
    else this.#lifetime.signal.addEventListener("abort", lost, { once: true });
  }

  receive(bytes: Uint8Array) {
    if (this.#ended) return;
    let records: UpstreamRecord[];
    try {
      records = decodeTerminalRecords(bytes, "up");
    } catch (error) {
      if (error instanceof TerminalRecordError) return this.end("protocol_error");
      throw error;
    }
    for (const record of records)
      if (record.kind === "budget")
        this.#budget = record.bytesPerSecond ? new OutputBudget(record.bytesPerSecond) : undefined;
      else this.#enqueue(record);
  }

  /** 排进该挂载自己的队列；队列空了就移出表。 */
  #enqueue(record: MountRecord) {
    const { mountId } = record;
    const tail = (this.#queues.get(mountId) ?? Promise.resolve()).then(() =>
      this.#ended ? undefined : this.#handle(record),
    );
    this.#queues.set(mountId, tail);
    const settle = () => {
      if (this.#queues.get(mountId) === tail) this.#queues.delete(mountId);
    };
    void tail.then(settle, settle);
  }

  /** 对端已断开：收掉全部挂载，不再发送。 */
  close() {
    this.#finish(undefined);
  }

  end(reason: ChannelEndReason) {
    this.#finish(reason);
  }

  #finish(reason: ChannelEndReason | undefined) {
    if (this.#ended) return;
    this.#ended = true;
    this.#cleanup?.();
    for (const mount of this.#mounts.values()) {
      mount.images?.dispose();
      mount.controller.abort();
    }
    this.#mounts.clear();
    this.#lifetime.abort();
    this.#release();
    if (reason) {
      this.#flush();
      this.#transport.send(encodeTerminalRecord({ kind: "end", reason }));
      this.#transport.close(reason);
    }
  }

  #lostReason(): ChannelEndReason {
    if (this.#options.shuttingDown?.()) return "shutdown";
    if (!this.#access.active()) return this.#access.relay ? "access_revoked" : "session_ended";
    return "core_changed";
  }

  /**
   * 发一条下行记录（合批，见 BATCH_BYTES），返回待写字节数（含攒着的）；积压超限时结束通道。`deferrable` 的
   * （没有输入的终端的输出）可以等到合批间隔末尾，其余本轮末尾就发。
   */
  #send(record: DownstreamRecord, deferrable = false): number {
    if (this.#ended) return 0;
    const bytes = encodeTerminalRecord(record);
    if (this.#batchBytes + bytes.length > BATCH_BYTES) this.#flush();
    this.#batch.push(bytes);
    this.#batchBytes += bytes.length;
    if (!deferrable && this.#flushing && !this.#flushing.immediate) {
      this.#flushing.cancel();
      this.#flushing = undefined;
    }
    this.#flushing ??= this.#scheduleFlush(!deferrable);
    const pending = this.#pending + this.#batchBytes;
    if (pending > MAX_BACKLOG_BYTES) this.end("backlog");
    return pending;
  }

  /** 本轮事件循环末尾发出；可等的且离上次发出不到 BATCH_INTERVAL_MS 时等到间隔末尾。 */
  #scheduleFlush(urgent: boolean): { readonly immediate: boolean; cancel(): void } {
    const wait = this.#flushedAt + BATCH_INTERVAL_MS - performance.now();
    if (urgent || wait <= 0) {
      const immediate = setImmediate(() => this.#flush());
      return { immediate: true, cancel: () => clearImmediate(immediate) };
    }
    const timer = setTimeout(() => this.#flush(), wait);
    return { immediate: false, cancel: () => clearTimeout(timer) };
  }

  /** 攒着的记录拼成一条消息交给传输。 */
  #flush() {
    this.#flushing?.cancel();
    this.#flushing = undefined;
    if (!this.#batch.length) return;
    this.#flushedAt = performance.now();
    const parts = this.#batch.splice(0);
    const message = parts.length === 1 ? parts[0] : Buffer.concat(parts, this.#batchBytes);
    this.#batchBytes = 0;
    if (message) this.#pending = this.#transport.send(message);
  }

  async #handle(record: MountRecord): Promise<void> {
    if (record.kind === "mount")
      return this.#mount(record.mountId, record.reference, record.visible, record.screenOnly);
    const mount = this.#mounts.get(record.mountId);
    if (!mount) {
      // 已卸载或已结束的挂载上迟到的记录：告诉客户端它已不在，不结束整条通道；输入与图片分片照样给回执。
      if (record.kind === "input" || record.kind === "image")
        this.#rejectInput(record, "unmounted");
      this.#send({ kind: "unmounted", mountId: record.mountId, reason: "unmounted" });
      return;
    }
    switch (record.kind) {
      case "unmount":
        this.#mounts.delete(mount.id);
        mount.images?.dispose();
        mount.controller.abort();
        this.#send({ kind: "unmounted", mountId: mount.id, reason: "unmounted" });
        return;
      case "visibility":
        this.#setVisible(mount, record.visible);
        return;
      case "take":
        return this.#take(mount, record.takeId, { cols: record.cols, rows: record.rows });
      case "input":
        this.#input(mount, record);
        return;
      case "resize": {
        const lease = mount.lease;
        const { streamId } = mount;
        const result =
          lease && streamId && lease.epoch === record.epoch
            ? this.#options.terminalControl.resize(
                this.#access.controlScopeId,
                { streamId, ...lease },
                { cols: record.cols, rows: record.rows },
              )
            : "conflict";
        // 后台标签里本端持有的终端（租约挂起）：尺寸照写（ADR-0016 修订）。
        if (
          result !== "accepted" &&
          !mount.visible &&
          lease &&
          streamId &&
          this.#options.terminalControl.resizeSuspended(
            this.#access.controlScopeId,
            { streamId, receipt: lease.receipt },
            { cols: record.cols, rows: record.rows },
          ) === "accepted"
        )
          return;
        // 代次已过期或写不进去：尺寸不写，重发当前控制状态，客户端据此重新接管。
        if (result !== "accepted" && mount.last) this.#send(mount.last);
        return;
      }
      case "image":
        this.#image(mount, record);
        return;
      case "paste_cancel":
        mount.images?.cancel(record.pasteId);
        return;
    }
  }

  /**
   * 写一条输入并回执（SIGO-300）：每条恰好一条 `input_receipt`。被拒时字节不写，带上原因；代次过期与未持有时
   * 客户端重新接管后按序重发，其余（写不进、挂载已不在）在客户端提示没有发出。
   */
  #input(mount: Mount, record: Extract<UpstreamRecord, { kind: "input" }>) {
    // 用户后来的输入优先：尚未提交的图片粘贴取消（ADR-0027）。
    mount.images?.supersede();
    const { lease, streamId } = mount;
    if (!lease || !streamId) return this.#rejectInput(record, "not_held");
    if (lease.epoch !== record.epoch) return this.#rejectInput(record, "stale_epoch");
    mount.inputAt = performance.now();
    const result = this.#options.terminalControl.input(
      this.#access.controlScopeId,
      { streamId, ...lease },
      record.data,
    );
    if (result === "accepted")
      this.#send({ kind: "input_receipt", mountId: mount.id, seq: record.seq, result: "accepted" });
    // conflict：租约已不在本端或已挂起（转到后台、别处接管后代次还没传到这里）。
    // unknown：字节已交给 core 但回执丢失（SIGO-260），客户端提示结果未知、不重放。
    else
      this.#rejectInput(
        record,
        result === "conflict"
          ? "not_held"
          : result === "unknown"
            ? "outcome_unknown"
            : "unavailable",
      );
  }

  /**
   * 图片分片与输入同一条回执路（review B6）：到达时核对代次与输入权，逐片回执。被拒的那次粘贴就此撤掉（不再另回
   * paste 结果），客户端按回执重新接管后从头重发。收下的分片不等落盘，图片在自己的串行链上进行。
   */
  #image(mount: Mount, record: Extract<UpstreamRecord, { kind: "image" }>) {
    const rejection = this.#holdRejection(mount, record.epoch);
    if (rejection) {
      mount.images?.drop(record.pasteId);
      return this.#rejectInput(record, rejection);
    }
    this.#images(mount).receive(record);
    this.#send({ kind: "input_receipt", mountId: mount.id, seq: record.seq, result: "accepted" });
  }

  /** 以这个代次能不能写：没有租约或租约挂起为 not_held，代次不是当前租约为 stale_epoch。 */
  #holdRejection(mount: Mount, epoch: number): InputRejection | undefined {
    const { lease, streamId } = mount;
    if (!lease || !streamId || !this.#access.mayControl()) return "not_held";
    if (lease.epoch !== epoch) return "stale_epoch";
    return this.#options.terminalControl.holds(this.#access.controlScopeId, {
      streamId,
      ...lease,
    })
      ? undefined
      : "not_held";
  }

  #rejectInput(record: { mountId: number; seq: number }, reason: InputRejection) {
    this.#send({
      kind: "input_receipt",
      mountId: record.mountId,
      seq: record.seq,
      result: "rejected",
      reason,
    });
  }

  #images(mount: Mount): MountImages {
    mount.images ??= new MountImages({
      open: this.#options.openImageLanding ?? openImageLanding,
      route: () => mount.route,
      write: (epoch, bytes) => {
        const { lease, streamId } = mount;
        if (
          this.#ended ||
          this.#mounts.get(mount.id) !== mount ||
          !lease ||
          !streamId ||
          lease.epoch !== epoch ||
          !this.#access.mayControl()
        )
          return false;
        return (
          this.#options.terminalControl.input(
            this.#access.controlScopeId,
            { streamId, ...lease },
            bytes,
          ) === "accepted"
        );
      },
      reply: (pasteId, result) => {
        if (this.#mounts.get(mount.id) === mount)
          this.#send({ kind: "paste", mountId: mount.id, pasteId, result });
      },
    });
    return mount.images;
  }

  #mount(id: number, reference: TerminalReference, visible: boolean, screenOnly = false) {
    if (this.#mounts.has(id)) return this.end("protocol_error");
    if (this.#mounts.size >= MAX_MOUNTS) {
      this.#send({ kind: "unmounted", mountId: id, reason: "limit" });
      return;
    }
    const mount: Mount = {
      id,
      reference,
      controller: new AbortController(),
      visible,
      screenOnly,
      visibilityRevision: 0,
      inputAt: Number.NEGATIVE_INFINITY,
      epoch: 0,
      ...pendingWatch(),
    };
    this.#mounts.set(id, mount);
    void this.#run(mount);
  }

  async #run(mount: Mount) {
    const { coreSessions, environmentId, terminalControl } = this.#options;
    const signal = AbortSignal.any([this.#lifetime.signal, mount.controller.signal]);
    // 本地 VT 要在首画前拿到 core 的近期历史，回看与搜索才不只剩一屏（SIGO-287）。重放量按客户端引擎的档位：
    // 可见挂载 recent、后台挂载 background（review B1）；herdr-core 实测只留约 2630 行，recent 已覆盖全部。
    // 手机只要当前屏幕（SIGO-294）。
    const events = observeTerminal(
      coreSessions,
      environmentId,
      mount.reference,
      signal,
      (route) => {
        const previous = mount.route;
        mount.route = route;
        // 同一地址换了实例（keep 重启等）：尚未提交的图片粘贴取消，路径不交给新实例（ADR-0027）。
        if (previous && (previous.pid !== route.pid || previous.createdMs !== route.createdMs))
          mount.images?.supersede();
      },
      mount.screenOnly
        ? {}
        : { history: TERMINAL_HISTORY_LINES[mount.visible ? "recent" : "background"] },
    );
    let reason: UnmountReason = "terminal_ended";
    let unwatch: (() => void) | undefined;
    try {
      let next = await events.next();
      if (!next.done && !signal.aborted) {
        this.#send({ kind: "mounted", mountId: mount.id });
        // 先按第一条事件定下挂载成功，再挂控制投影：它的快照紧跟 mounted。
        unwatch = terminalControl.watch(
          mount.reference,
          this.#access.controlScopeId,
          (event) => this.#control(mount, event),
          this.#access.holder(),
          mount.visible,
        );
      }
      while (!next.done && !signal.aborted) {
        const event = next.value;
        if (event.kind === "resize")
          this.#send({ kind: "size", mountId: mount.id, cols: event.cols, rows: event.rows });
        else await this.#output(mount, event.data, signal);
        next = await events.next();
      }
    } catch (error) {
      reason = error instanceof TerminalUnavailable ? "terminal_unavailable" : "core_unavailable";
    } finally {
      unwatch?.();
      mount.settleWatching();
      void events.return(undefined).catch(() => undefined);
    }
    if (signal.aborted || this.#mounts.get(mount.id) !== mount) return;
    this.#mounts.delete(mount.id);
    mount.images?.dispose();
    this.#send({ kind: "unmounted", mountId: mount.id, reason });
  }

  /** 终端字节按单条上限切片转发；超出声明的流量上限或待写过多时等（只拖慢输出，不丢字节）。 */
  async #output(mount: Mount, data: Uint8Array, signal: AbortSignal) {
    const mountId = mount.id;
    for (let offset = 0; offset < data.length; offset += MAX_TERMINAL_OUTPUT_CHUNK_BYTES) {
      const chunk = data.subarray(offset, offset + MAX_TERMINAL_OUTPUT_CHUNK_BYTES);
      await this.#budget?.take(chunk.length, signal);
      const echo = performance.now() - mount.inputAt < ECHO_WINDOW_MS;
      if (this.#send({ kind: "output", mountId, data: chunk }, !echo) > HIGH_WATER_BYTES) {
        this.#flush();
        await this.#transport.drained();
        // 排空的那一刻待写为 0（之后的发送会再更新）。
        this.#pending = 0;
      }
    }
  }

  /** TerminalControl 的控制事件 → control 记录；代次变化时 epoch 加一（服务端单调分配）。 */
  #control(mount: Mount, event: TerminalControlEvent) {
    mount.streamId = event.streamId;
    if (event.generation !== mount.generation) {
      mount.generation = event.generation;
      mount.epoch++;
    }
    mount.last = controlRecord(mount, event, 0, "none");
    this.#send(mount.last);
    mount.settleWatching();
  }

  #setVisible(mount: Mount, visible: boolean) {
    if (mount.visible === visible) return;
    mount.visible = visible;
    if (mount.streamId)
      this.#options.terminalControl.setVisibility(
        this.#access.controlScopeId,
        mount.streamId,
        ++mount.visibilityRevision,
        visible,
      );
  }

  /**
   * 接管加 RESIZE（ADR-0016 修订）：可见挂载的接管是获得注意；后台挂载的接管只预定尺寸（SIGO-299）。成功后回执带 takeId 与
   * 新代次；冲突或 core 不可用时回执带结果与当前状态。不自动重试。
   */
  async #take(mount: Mount, takeId: number, grid: { cols: number; rows: number }) {
    // 挂载后立刻到的接管（客户端排好版就 presize）：等控制投影就绪再接，回执不能因为还没有 control 而落空。
    // 挂载在此之前失败时已回 unmounted，客户端据此收尾。
    if (!mount.last) {
      await mount.watching;
      if (this.#mounts.get(mount.id) !== mount || !mount.last) return;
    }
    const reply = (take: TakeResult) => {
      if (mount.last && this.#mounts.get(mount.id) === mount)
        this.#send({ ...mount.last, takeId, take });
    };
    const { streamId, generation } = mount;
    if (!streamId || !generation || !this.#access.mayControl()) return reply("unavailable");
    // 后台挂载的接管是预定尺寸（SIGO-299）：改 PTY 尺寸、租约挂起，不算获得注意；获得注意的接管先报可见。
    if (!mount.visible) {
      const presized = await this.#options.terminalControl.presize(
        this.#access.controlScopeId,
        { streamId, generation },
        grid,
        this.#access.holder(),
      );
      if (typeof presized === "string") return reply(presized);
      if (presized.generation !== mount.generation) return reply("conflict");
      mount.lease = { ...presized, epoch: mount.epoch };
      return reply("taken");
    }
    const result = await this.#options.terminalControl.take(
      this.#access.controlScopeId,
      // 设为可见可能推进代次，按此刻的代次接管。
      { streamId, generation: mount.generation ?? generation },
      grid,
      this.#access.holder(),
    );
    if (typeof result === "string") return reply(result);
    if (result.generation !== mount.generation) return reply("conflict");
    mount.lease = { ...result, epoch: mount.epoch };
    reply("taken");
  }
}

function pendingWatch(): Pick<Mount, "watching" | "settleWatching"> {
  let settleWatching!: () => void;
  const watching = new Promise<void>((resolve) => (settleWatching = resolve));
  return { watching, settleWatching };
}

function controlRecord(
  mount: Mount,
  event: TerminalControlEvent,
  takeId: number,
  take: TakeResult,
): ControlRecord {
  const base = {
    kind: "control",
    mountId: mount.id,
    epoch: mount.epoch,
    takeId,
    take,
    viewers: event.viewers ?? [],
  } as const;
  if (event.owner === "other" && event.holder)
    return { ...base, owner: "other", holder: event.holder };
  return { ...base, owner: event.owner === "self" ? "self" : "none" };
}
