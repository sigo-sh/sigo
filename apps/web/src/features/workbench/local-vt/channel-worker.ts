// 数据通道 worker（ADR-0028，SIGO-285）：直接持有到 Companion 的数据通道——浏览器里是二进制 WebSocket
// （`/api/terminal/records`），桌面托管 Companion 时是主进程交来的 MessagePort（SIGO-289）；传输由主线程按所在壳给出
// （`link` 请求），终端字节从传输进本地终端引擎（解析 worker 池），主线程不经手。主线程只发挂载、接管、尺寸与已编码的
// 输入；这里收回屏幕 SAB、PTY 尺寸与控制状态转给主线程。
//
// 接管、尺寸与输入排队按挂载交给 ChannelMount（ADR-0016 修订，SIGO-291）：接管加 RESIZE 一条记录发出后不等回执，
// 本地画面当场 reflow；之后的输入先攒着，收到这次 takeId 的 taken 回执（新代次）再按顺序带上代次发出。
import { createTerminalEngine, type TerminalEngine } from "@sigo/terminal-vt/engine";
import {
  decodeDownstreamRecord,
  encodeTerminalRecord,
  TerminalRecordReader,
  type DownstreamRecord,
  type UpstreamRecord,
} from "@sigo/terminals/contract";

import { ChannelMount } from "./channel-mount.ts";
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

let engine: TerminalEngine | undefined;
/** 当前传输；`requested` 是已向主线程要、还没回的状态。 */
let link: RecordLink | "requested" | undefined;
let open = false;
const outbox: UpstreamRecord[] = [];
/** 引擎就绪前到达的下行记录，就绪后按序处理。 */
const early: DownstreamRecord[] = [];
const mounts = new Map<number, ChannelMount>();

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
  for (const mount of mounts.values()) mount.discard();
  for (const id of mounts.keys()) engine?.unmount(String(id));
  mounts.clear();
  post({ t: "end", reason: "closed" });
}

function receive(record: DownstreamRecord) {
  if (!engine) {
    early.push(record);
    return;
  }
  switch (record.kind) {
    case "hello":
    case "mounted":
      return;
    case "paste":
      if (mounts.has(record.mountId))
        post({
          t: "paste",
          mountId: record.mountId,
          pasteId: record.pasteId,
          result: record.result,
        });
      return;
    case "end":
      post({ t: "end", reason: record.reason });
      return;
    case "output":
      if (mounts.get(record.mountId)?.engineMounted)
        engine.write(String(record.mountId), record.data);
      return;
    case "size":
      mounts.get(record.mountId)?.size(record.cols, record.rows);
      return;
    case "control":
      mounts.get(record.mountId)?.control(record);
      return;
    case "unmounted": {
      mounts.get(record.mountId)?.discard();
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
      const id = String(message.mountId);
      mounts.set(
        message.mountId,
        new ChannelMount(message.mountId, message.visible, {
          send,
          post,
          mountEngine: (grid) => engine?.mount(id, grid),
          resizeEngine: (grid) => engine?.resize(id, grid.cols, grid.rows),
        }),
      );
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
      mount.discard();
      mounts.delete(mount.id);
      engine?.unmount(String(mount.id));
      send({ kind: "unmount", mountId: mount.id });
      return;
    }
    case "visibility":
      mounts.get(message.mountId)?.setVisible(message.visible);
      return;
    case "take":
      mounts.get(message.mountId)?.take(message.takeId, { cols: message.cols, rows: message.rows });
      return;
    case "resize":
      mounts.get(message.mountId)?.resize({ cols: message.cols, rows: message.rows });
      return;
    case "input": {
      const mount = mounts.get(message.mountId);
      if (mount) mount.input(message.data);
      return;
    }
    case "image": {
      const mount = mounts.get(message.mountId);
      if (mount) mount.image(message);
      else
        post({
          t: "paste",
          mountId: message.mountId,
          pasteId: message.pasteId,
          result: "rejected",
        });
      return;
    }
    case "pasteCancel":
      mounts.get(message.mountId)?.cancelPaste(message.pasteId);
      return;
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
