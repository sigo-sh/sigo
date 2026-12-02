// 数据通道 worker（ADR-0028，SIGO-285）：直接持有到 Companion 的数据通道——浏览器里是二进制 WebSocket
// （`/api/terminal/records`），桌面托管 Companion 时是主进程交来的 MessagePort（SIGO-289）；传输由主线程按所在壳给出
// （`link` 请求），终端字节从传输进本地终端引擎（解析 worker 池），主线程不经手。主线程只发挂载、接管、尺寸与已编码的
// 输入；这里收回屏幕 SAB、PTY 尺寸与控制状态转给主线程。
//
// 输入按 ADR-0016 修订排队：接管加 RESIZE 一条记录发出后不等回执，之后的输入先攒着，收到这次 takeId 的
// taken 回执（新代次）再按顺序带上代次发出；被拒就丢弃并告诉主线程没发出。
import { createTerminalEngine, type TerminalEngine } from "@sigo/terminal-vt/engine";
import {
  decodeDownstreamRecord,
  encodeTerminalRecord,
  MAX_TERMINAL_INPUT_CHUNK_BYTES,
  TerminalRecordReader,
  type DownstreamRecord,
  type UpstreamRecord,
} from "@sigo/terminals/contract";

import {
  toChannelSchema,
  type FromChannel,
  type RecordLinkOffer,
  type ToChannel,
} from "./channel-protocol.ts";
import {
  openPortLink,
  openSocketLink,
  type RecordLink,
  type RecordLinkEvents,
} from "./record-link.ts";

interface ChannelScope {
  postMessage(message: FromChannel, transfer?: Transferable[]): void;
  addEventListener(type: "message", listener: (event: MessageEvent<unknown>) => void): void;
}

const scope = globalThis as unknown as ChannelScope;

interface Mount {
  readonly id: number;
  /** 引擎已按 PTY 尺寸挂上（第一条 size 之后）。 */
  engineMounted: boolean;
  epoch: number;
  owner: "none" | "self" | "other";
  /** 等回执的接管；有它时输入排队。 */
  pendingTake: number | undefined;
  readonly queue: Uint8Array[];
}

let engine: TerminalEngine | undefined;
/** 当前传输；`requested` 是已向主线程要、还没回的状态。 */
let link: RecordLink | "requested" | undefined;
let open = false;
const outbox: UpstreamRecord[] = [];
/** 引擎就绪前到达的下行记录，就绪后按序处理。 */
const early: DownstreamRecord[] = [];
const mounts = new Map<number, Mount>();

function post(message: FromChannel) {
  // oxlint-disable-next-line unicorn/require-post-message-target-origin -- Worker.postMessage 没有 targetOrigin
  scope.postMessage(message);
}

function send(record: UpstreamRecord) {
  if (open && link && link !== "requested") link.send(encodeTerminalRecord(record));
  else outbox.push(record);
  if (!link) {
    link = "requested";
    post({ t: "link" });
  }
}

/** 主线程回了传输：接上它；连不上（`unavailable`）按断开处理。 */
function connect(offer: RecordLinkOffer) {
  if (link !== "requested") {
    if (offer.kind === "port") offer.port.close();
    return;
  }
  if (offer.kind === "unavailable") {
    link = undefined;
    closed();
    return;
  }
  const reader = new TerminalRecordReader(decodeDownstreamRecord);
  let current: RecordLink | undefined;
  const events: RecordLinkEvents = {
    open() {
      if (link !== current || !current) return;
      open = true;
      for (const record of outbox.splice(0)) current.send(encodeTerminalRecord(record));
    },
    message(bytes) {
      if (link !== current || !current) return;
      let records: DownstreamRecord[];
      try {
        records = reader.push(bytes);
      } catch {
        // 截断或超限的记录：通道失败，不跳过继续（ADR-0028）。
        current.close();
        return;
      }
      for (const record of records) receive(record);
    },
    close() {
      if (link !== current) return;
      link = undefined;
      closed();
    },
  };
  current =
    offer.kind === "port" ? openPortLink(offer.port, events) : openSocketLink(offer.url, events);
  link = current;
}

/** 传输断开：挂载全部结束，告诉主线程（之后新挂载会重开通道）。 */
function closed() {
  open = false;
  outbox.length = 0;
  for (const mount of mounts.values()) discard(mount);
  for (const id of mounts.keys()) engine?.unmount(String(id));
  mounts.clear();
  post({ t: "end", reason: "closed" });
}

function discard(mount: Mount) {
  const bytes = mount.queue.reduce((total, chunk) => total + chunk.byteLength, 0);
  mount.queue.length = 0;
  mount.pendingTake = undefined;
  if (bytes) post({ t: "unsent", mountId: mount.id, bytes });
}

function writeInput(mount: Mount, data: Uint8Array) {
  for (let offset = 0; offset < data.byteLength; offset += MAX_TERMINAL_INPUT_CHUNK_BYTES)
    send({
      kind: "input",
      mountId: mount.id,
      epoch: mount.epoch,
      data: data.subarray(offset, offset + MAX_TERMINAL_INPUT_CHUNK_BYTES),
    });
}

function receive(record: DownstreamRecord) {
  if (!engine) {
    early.push(record);
    return;
  }
  switch (record.kind) {
    case "hello":
    case "mounted":
    case "paste":
      return;
    case "end":
      post({ t: "end", reason: record.reason });
      return;
    case "output":
      if (mounts.get(record.mountId)?.engineMounted)
        engine.write(String(record.mountId), record.data);
      return;
    case "size": {
      const mount = mounts.get(record.mountId);
      if (!mount) return;
      if (mount.engineMounted) engine.resize(String(mount.id), record.cols, record.rows);
      else {
        engine.mount(String(mount.id), { cols: record.cols, rows: record.rows });
        mount.engineMounted = true;
      }
      post({ t: "size", mountId: mount.id, cols: record.cols, rows: record.rows });
      return;
    }
    case "control": {
      const mount = mounts.get(record.mountId);
      if (!mount) return;
      mount.epoch = record.epoch;
      mount.owner = record.owner;
      if (record.takeId !== 0 && record.takeId === mount.pendingTake) {
        mount.pendingTake = undefined;
        if (record.take === "taken")
          for (const data of mount.queue.splice(0)) writeInput(mount, data);
        else discard(mount);
      }
      post({
        t: "control",
        mountId: mount.id,
        epoch: record.epoch,
        takeId: record.takeId,
        take: record.take,
        owner: record.owner,
        ...(record.owner === "other" && { holder: record.holder }),
        viewers: record.viewers,
      });
      return;
    }
    case "unmounted": {
      const mount = mounts.get(record.mountId);
      if (mount) discard(mount);
      mounts.delete(record.mountId);
      engine.unmount(String(record.mountId));
      post({ t: "unmounted", mountId: record.mountId, reason: record.reason });
      return;
    }
  }
}

function handle(message: ToChannel) {
  switch (message.t) {
    case "link":
      connect(message.link);
      return;
    case "init":
      if (engine) return;
      engine = createTerminalEngine({
        module: message.module,
        spawn() {
          const worker = new Worker(new URL("./parse-worker.ts", import.meta.url), {
            type: "module",
            name: "sigo-terminal-parse",
          });
          return {
            postMessage: (data, transfer) => worker.postMessage(data, transfer ?? []),
            listen: (handler) => worker.addEventListener("message", (event) => handler(event.data)),
            terminate: () => worker.terminate(),
          };
        },
        onEvent(event) {
          if (event.kind === "screen")
            post({ t: "screen", mountId: Number(event.id), buffer: event.buffer });
          else if (event.kind === "clipboard" && event.target === "standard")
            post({ t: "clipboard", mountId: Number(event.id), text: event.text });
        },
      });
      for (const record of early.splice(0)) receive(record);
      return;
    case "mount": {
      if (mounts.has(message.mountId)) return;
      mounts.set(message.mountId, {
        id: message.mountId,
        engineMounted: false,
        epoch: 0,
        owner: "none",
        pendingTake: undefined,
        queue: [],
      });
      send({
        kind: "mount",
        mountId: message.mountId,
        visible: message.visible,
        reference: {
          environmentId: message.environmentId,
          coreId: message.coreId,
          address: message.address,
        },
      });
      return;
    }
    case "unmount": {
      const mount = mounts.get(message.mountId);
      if (!mount) return;
      discard(mount);
      mounts.delete(mount.id);
      engine?.unmount(String(mount.id));
      send({ kind: "unmount", mountId: mount.id });
      return;
    }
    case "visibility":
      if (mounts.has(message.mountId))
        send({ kind: "visibility", mountId: message.mountId, visible: message.visible });
      return;
    case "take": {
      const mount = mounts.get(message.mountId);
      if (!mount) return;
      mount.pendingTake = message.takeId;
      send({
        kind: "take",
        mountId: mount.id,
        takeId: message.takeId,
        cols: message.cols,
        rows: message.rows,
      });
      return;
    }
    case "resize": {
      const mount = mounts.get(message.mountId);
      // 没有输入权时改尺寸要经接管（主线程负责发 take）。
      if (!mount || mount.owner !== "self" || mount.pendingTake !== undefined) return;
      send({
        kind: "resize",
        mountId: mount.id,
        epoch: mount.epoch,
        cols: message.cols,
        rows: message.rows,
      });
      return;
    }
    case "input": {
      const mount = mounts.get(message.mountId);
      if (!mount || message.data.byteLength === 0) return;
      if (mount.pendingTake !== undefined) mount.queue.push(message.data);
      else if (mount.owner === "self") writeInput(mount, message.data);
      // 没有输入权也没在接管：不写（主线程先发 take 再发输入）。
      else post({ t: "unsent", mountId: mount.id, bytes: message.data.byteLength });
      return;
    }
    case "history":
    case "search":
      query(message);
      return;
  }
}

/** 本地历史与搜索（SIGO-287）：在引擎里读，结果带 SAB 帧号转回主线程。 */
function query(message: Extract<ToChannel, { t: "history" | "search" }>) {
  const mount = mounts.get(message.mountId);
  if (!engine || !mount?.engineMounted) {
    post({ t: "failed", req: message.req });
    return;
  }
  const id = String(mount.id);
  if (message.t === "history")
    engine.history(id, message.start, message.count).then(
      (history) => {
        const reply: FromChannel = { t: "history", req: message.req, ...history };
        scope.postMessage(reply, [history.cells.buffer, history.extras.buffer]);
      },
      () => post({ t: "failed", req: message.req }),
    );
  else
    engine
      .search(id, message.needle, { caseSensitive: message.caseSensitive, limit: message.limit })
      .then(
        (found) => post({ t: "search", req: message.req, ...found, matches: [...found.matches] }),
        () => post({ t: "failed", req: message.req }),
      );
}

scope.addEventListener("message", (event) => {
  const parsed = toChannelSchema.safeParse(event.data);
  if (parsed.success) handle(parsed.data);
});
