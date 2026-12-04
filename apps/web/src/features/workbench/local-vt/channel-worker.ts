// 数据通道 worker（ADR-0028，SIGO-285）：直接持有到 Companion 的数据通道——浏览器里是二进制 WebSocket
// （`/api/terminal/records`），桌面托管 Companion 时是主进程交来的 MessagePort（SIGO-289），经中继的远程电脑是
// 端到端加密隧道（SIGO-293，每台电脑一条，挂载按 environmentId 分到各自的传输）；传输由主线程按所在壳给出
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
import { FirstScreen } from "./first-screen.ts";
import { HistoryTiers } from "./history-tiers.ts";
import {
  openPortLink,
  openRelayLink,
  openSocketLink,
  type RecordLink,
  type RecordLinkEvents,
} from "./record-link.ts";
import { RedrawWait } from "./redraw-wait.ts";
import { REMOTE_BUDGET_BYTES_PER_SECOND } from "./remote-mounts.ts";
import { WinchResponse } from "./winch-response.ts";

interface ChannelScope {
  postMessage(message: FromChannel, transfer?: Transferable[]): void;
  addEventListener(type: "message", listener: (event: MessageEvent<unknown>) => void): void;
}

const scope = globalThis as unknown as ChannelScope;

/**
 * 一台电脑的传输（SIGO-293）：本机电脑一条（回环 WebSocket 或端口），经中继的每台电脑各一条隧道。
 * `link` 为 `requested` 时已向主线程要、还没回。
 */
interface Route {
  readonly key: string;
  link: RecordLink | "requested" | undefined;
  open: boolean;
  readonly outbox: UpstreamRecord[];
}

let engine: TerminalEngine | undefined;
const routes = new Map<string, Route>();
/** 引擎就绪前到达的下行记录，就绪后按序处理。 */
const early: { route: string; record: DownstreamRecord }[] = [];
const mounts = new Map<number, ChannelMount>();
/** 各挂载在引擎里留多少历史（可见与最近访问 recent，其余 background）。 */
const tiers = new HistoryTiers();
/** 每个挂载走哪条传输。 */
const mountRoutes = new Map<number, string>();
/**
 * 挂载后第一屏收齐的判断（SIGO-293）；PTY 尺寸变了（接管后重画）再判断一次。
 */
const firstScreens = new Map<number, FirstScreen>();
const ptySizes = new Map<number, { cols: number; rows: number }>();
/** 点击兜底：等程序按新尺寸重画完的挂载（SIGO-299）。 */
const redraws = new Map<number, RedrawWait>();
/** 每个挂载的程序收到 SIGWINCH 会不会重画（SIGO-296）：点击兜底据此决定等不等。 */
const winches = new Map<number, WinchResponse>();

function winchOf(mountId: number): WinchResponse {
  let response = winches.get(mountId);
  if (!response) {
    response = new WinchResponse(
      (ms, run) => {
        const timer = setTimeout(run, ms);
        return () => clearTimeout(timer);
      },
      (redraws) => {
        if (mounts.has(mountId)) post({ t: "winch", mountId, redraws });
      },
    );
    winches.set(mountId, response);
  }
  return response;
}

function forgetWinch(mountId: number) {
  winches.get(mountId)?.dispose();
  winches.delete(mountId);
}

/** 当前聚焦/最近交互的挂载：同步给解析 worker 优先调度（SIGO-323）。 */
let focusedMountId: number | undefined;

function prioritize(mountId: number) {
  focusedMountId = mountId;
  if (mounts.get(mountId)?.engineMounted) engine?.setPriority(String(mountId));
}

function watchRedraw(mountId: number, grid: { cols: number; rows: number }) {
  redraws.get(mountId)?.cancel();
  const wait = new RedrawWait(grid, (ms, run) => {
    const timer = setTimeout(run, ms);
    return () => clearTimeout(timer);
  });
  redraws.set(mountId, wait);
  const pty = ptySizes.get(mountId);
  if (pty) wait.size(pty);
  void wait.done.then(() => {
    if (redraws.get(mountId) !== wait) return;
    redraws.delete(mountId);
    // 重画的字节都发布进 SAB 之后再报告：主线程据此当帧切过去。
    void engine?.flush().then(() => {
      if (mounts.has(mountId)) post({ t: "redrawn", mountId });
    });
  });
}
function post(message: FromChannel) {
  // oxlint-disable-next-line unicorn/require-post-message-target-origin -- Worker.postMessage 没有 targetOrigin
  scope.postMessage(message);
}

function routeOf(key: string): Route {
  let route = routes.get(key);
  if (!route) {
    route = { key, link: undefined, open: false, outbox: [] };
    routes.set(key, route);
  }
  return route;
}

function send(key: string, record: UpstreamRecord) {
  const route = routeOf(key);
  if (route.open && route.link && route.link !== "requested")
    route.link.send(encodeTerminalRecord(record));
  else route.outbox.push(record);
  if (!route.link) {
    route.link = "requested";
    post({ t: "link", route: key });
  }
}

/** 主线程回了传输：接上它；连不上（`unavailable`）按断开处理。 */
function connect(key: string, offer: RecordLinkOffer) {
  const route = routes.get(key);
  if (route?.link !== "requested") {
    if (offer.kind === "port") offer.port.close();
    return;
  }
  if (offer.kind === "unavailable") {
    route.link = undefined;
    closed(route);
    return;
  }
  const reader = new TerminalRecordReader(decodeDownstreamRecord);
  let current: RecordLink | undefined;
  const events: RecordLinkEvents = {
    open() {
      if (route.link !== current || !current) return;
      route.open = true;
      // 经中继的电脑：先声明这条通道的输出流量上限，由 Companion 执行（ADR-0028「挂载策略」）。
      if (offer.kind === "relay")
        current.send(
          encodeTerminalRecord({ kind: "budget", bytesPerSecond: REMOTE_BUDGET_BYTES_PER_SECOND }),
        );
      for (const record of route.outbox.splice(0)) current.send(encodeTerminalRecord(record));
    },
    message(bytes) {
      if (route.link !== current || !current) return;
      let records: DownstreamRecord[];
      try {
        records = reader.push(bytes);
      } catch {
        // 截断或超限的记录：通道失败，不跳过继续（ADR-0028）。
        current.close();
        return;
      }
      for (const record of records) receive(key, record);
    },
    close() {
      if (route.link !== current) return;
      route.link = undefined;
      closed(route);
    },
  };
  current =
    offer.kind === "port"
      ? openPortLink(offer.port, events)
      : offer.kind === "relay"
        ? openRelayLink(offer, events)
        : openSocketLink(offer.url, events);
  route.link = current;
}

function forget(id: number) {
  if (focusedMountId === id) focusedMountId = undefined;
  mounts.get(id)?.end();
  mounts.delete(id);
  mountRoutes.delete(id);
  firstScreens.get(id)?.dispose();
  firstScreens.delete(id);
  ptySizes.delete(id);
  forgetWinch(id);
  tiers.unmount(id);
  const redraw = redraws.get(id);
  redraws.delete(id);
  redraw?.cancel();
  engine?.unmount(String(id));
}

/**
 * 解析引擎超内存或崩溃后重建了这个终端（空白、原尺寸）：重新向 Companion 挂流，从一屏完整画面恢复（review B2）。
 * 收齐判断与重画等待按新流重来。
 */
function restart(id: number) {
  const mount = mounts.get(id);
  if (!mount) return;
  firstScreens.get(id)?.dispose();
  firstScreens.delete(id);
  const redraw = redraws.get(id);
  redraws.delete(id);
  redraw?.cancel();
  forgetWinch(id);
  mount.restart();
}

/** 传输断开：这条传输上的挂载全部结束，告诉主线程（之后新挂载会重开通道）。 */
function closed(route: Route) {
  route.open = false;
  route.outbox.length = 0;
  for (const [id, key] of mountRoutes) if (key === route.key) forget(id);
  post({ t: "end", route: route.key, reason: "closed" });
}

function watchFirstScreen(mountId: number) {
  let screen = firstScreens.get(mountId);
  if (!screen) {
    screen = new FirstScreen({
      schedule(ms, run) {
        const timer = setTimeout(run, ms);
        return () => clearTimeout(timer);
      },
      ready() {
        // 收齐的字节都发布进 SAB 之后再报告：主线程据此当帧切换。
        void engine?.flush().then(() => {
          if (mounts.has(mountId)) post({ t: "ready", mountId });
        });
      },
    });
    firstScreens.set(mountId, screen);
  }
  screen.activity();
}

function receive(key: string, record: DownstreamRecord) {
  if (!engine) {
    early.push({ route: key, record });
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
      post({ t: "end", route: key, reason: record.reason });
      return;
    case "output":
      if (
        mounts.get(record.mountId)?.engineMounted &&
        mounts.get(record.mountId)?.accepts("output")
      ) {
        redraws.get(record.mountId)?.output(record.data);
        winches.get(record.mountId)?.output(record.data);
        engine.write(String(record.mountId), record.data, { transfer: true });
        watchFirstScreen(record.mountId);
      }
      return;
    case "size": {
      const mount = mounts.get(record.mountId);
      if (!mount) return;
      mount.size(record.cols, record.rows);
      // PTY 尺寸变了（接管后程序收到 SIGWINCH 重画）：重画也按同样的节奏判断收齐，再报一次 ready。
      const previous = ptySizes.get(record.mountId);
      ptySizes.set(record.mountId, { cols: record.cols, rows: record.rows });
      redraws.get(record.mountId)?.size({ cols: record.cols, rows: record.rows });
      winchOf(record.mountId).size({ cols: record.cols, rows: record.rows });
      if (previous && (previous.cols !== record.cols || previous.rows !== record.rows)) {
        firstScreens.get(record.mountId)?.dispose();
        firstScreens.delete(record.mountId);
      }
      watchFirstScreen(record.mountId);
      return;
    }
    case "control":
      mounts.get(record.mountId)?.control(record);
      return;
    case "input_receipt":
      mounts.get(record.mountId)?.receipt(record);
      return;
    case "unmounted": {
      // 重新挂流时旧流的卸下回复不算数（挂载照旧在）。
      if (!mounts.get(record.mountId)?.unmounted()) return;
      forget(record.mountId);
      post({ t: "unmounted", mountId: record.mountId, reason: record.reason });
      return;
    }
  }
}

function handle(message: ToChannel) {
  switch (message.t) {
    case "link":
      connect(message.route, message.link);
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
          else if (event.kind === "remount") for (const id of event.ids) restart(Number(id));
        },
      });
      for (const { route, record } of early.splice(0)) receive(route, record);
      return;
    case "mount": {
      if (mounts.has(message.mountId)) return;
      const { mountId } = message;
      const id = String(mountId);
      const key = message.environmentId;
      mountRoutes.set(mountId, key);
      tiers.mount(mountId, message.visible);
      const mount = new ChannelMount(
        mountId,
        message.visible,
        { environmentId: message.environmentId, coreId: message.coreId, address: message.address },
        {
          send: (record) => send(key, record),
          post,
          mountEngine: (grid) => {
            engine?.mount(id, { ...grid, history: tiers.tier(mountId) ?? "recent" });
            if (focusedMountId === mountId) engine?.setPriority(id);
          },
          resizeEngine: (grid) => engine?.resize(id, grid.cols, grid.rows),
        },
      );
      mounts.set(mountId, mount);
      mount.open();
      return;
    }
    case "unmount": {
      const key = mountRoutes.get(message.mountId);
      if (!mounts.has(message.mountId) || key === undefined) return;
      forget(message.mountId);
      send(key, { kind: "unmount", mountId: message.mountId });
      return;
    }
    case "visibility": {
      const mount = mounts.get(message.mountId);
      if (!mount) return;
      mount.setVisible(message.visible);
      if (!message.visible && focusedMountId === message.mountId) {
        focusedMountId = undefined;
        engine?.setPriority(undefined);
      }
      for (const [id, tier] of tiers.visibility(message.mountId, message.visible))
        if (mounts.get(id)?.engineMounted) engine?.setHistory(String(id), tier);
      return;
    }
    case "focus":
      if (mounts.has(message.mountId)) prioritize(message.mountId);
      return;
    case "take": {
      const mount = mounts.get(message.mountId);
      if (!mount) return;
      if (mount.visible) prioritize(message.mountId);
      mount.take(message.takeId, { cols: message.cols, rows: message.rows });
      return;
    }
    case "resize":
      mounts.get(message.mountId)?.resize({ cols: message.cols, rows: message.rows });
      return;
    case "redraw":
      if (mounts.has(message.mountId))
        watchRedraw(message.mountId, { cols: message.cols, rows: message.rows });
      return;
    case "input": {
      const mount = mounts.get(message.mountId);
      if (mount) {
        prioritize(message.mountId);
        mount.input(message.data);
      }
      return;
    }
    case "image": {
      const mount = mounts.get(message.mountId);
      if (mount) {
        prioritize(message.mountId);
        mount.image(message);
      } else
        post({
          t: "paste",
          mountId: message.mountId,
          pasteId: message.pasteId,
          result: "rejected",
        });
      return;
    }
    case "dropUnsent":
      mounts.get(message.mountId)?.dropUnsent();
      return;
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
