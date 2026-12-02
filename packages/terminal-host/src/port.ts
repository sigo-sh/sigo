import type { HostAttachment } from "./attachment-proof.ts";
import {
  MAX_TERMINAL_SEARCH_MATCHES,
  TERMINAL_HOST_PROTOCOL,
  TERMINAL_HOST_SEARCH_PROTOCOL,
  terminalHostRequestSchema,
  type TerminalHostGreeting,
  type TerminalHostMessage,
  type TerminalSearchPage,
} from "./contract.ts";
import { readSearchPage, readSearchResult, readSelectResult } from "./gesture.ts";
import type { LoadedTerminalHost, NativeObservation } from "./native.ts";

/**
 * Host 一侧的端口：Electron utilityProcess 里的 `MessagePortMain`（EventEmitter，`message` 事件给 `{ data }`），
 * 测试里用同形的适配器包 Node 的 `MessagePort`。只用到这些成员。
 */
export interface TerminalHostPort {
  postMessage(message: unknown): void;
  start(): void;
  on(event: "message", listener: (event: { data: unknown }) => void): unknown;
  on(event: "close", listener: () => void): unknown;
}

export interface ServeOptions {
  /** 只向本机桌面窗口通告该订阅实际选中的路由。 */
  reportRoute?: boolean;
  sealAttachment?: (route: HostAttachment) => string | undefined;
  /**
   * 这一刻可连的本机 core socket（按「HC_SOCKET → 保存的选择 → 本机扫描」，由装配方给）。每次订阅时解析，
   * Host 依次连接、按 core id 取对的那个。
   */
  sockets?: () => Promise<readonly string[]>;
}

/** 帧头第二个字节是帧类型；4 = 历史帧（ADR-0017，SIGO-181）。 */
const HISTORY_FRAME = 4;

/** 一条订阅在 Host 侧的控制面：原生订阅建好之前先记下暂停状态，建好后补上。 */
type Controls = Pick<NativeObservation, "close" | "ready" | "pause" | "resume" | "requestHistory">;

interface SearchSnapshot {
  readonly token: string;
  readonly query: string;
  readonly caseSensitive: boolean;
  readonly revision: number;
}

interface PagedSearch {
  snapshot: SearchSnapshot | undefined;
}

type SearchReply = Omit<Extract<TerminalHostMessage, { kind: "matches" }>, "kind" | "id" | "seq">;
const NO_MATCHES = { total: 0, matches: [] } as const;

function searchObservation(
  observation: NativeObservation,
  query: string,
  caseSensitive: boolean | undefined,
  page: TerminalSearchPage | undefined,
  paging: PagedSearch | undefined,
): SearchReply {
  if (paging && (!query || !page?.snapshot)) paging.snapshot = undefined;
  if (!page || !query) {
    const raw = observation.search?.(query, caseSensitive);
    if (raw == null) return { ...NO_MATCHES, status: "error" };
    const result = readSearchResult(raw);
    if (result.status) return result;
    return { ...result, range: { start: 0, end: result.matches.length } };
  }
  if (!paging || !observation.searchPage) return { ...NO_MATCHES, status: "unavailable" };
  const exact = caseSensitive ?? false;
  const previous = paging.snapshot;
  if (
    page.snapshot &&
    (previous?.token !== page.snapshot ||
      previous.query !== query ||
      previous.caseSensitive !== exact)
  )
    return { ...NO_MATCHES, status: "stale" };

  const start = page.index - (page.index % MAX_TERMINAL_SEARCH_MATCHES);
  const result = readSearchPage(observation.searchPage(query, exact, start));
  if (!result) return { ...NO_MATCHES, status: "error" };
  if (result === "pending") return { ...NO_MATCHES, status: "pending" };
  const { revision, total, matches } = result;
  if (previous && previous.revision !== revision) {
    paging.snapshot = undefined;
    return { ...NO_MATCHES, status: "stale" };
  }
  const end = Math.min(total, start + MAX_TERMINAL_SEARCH_MATCHES);
  if ((total > 0 && page.index >= total) || matches.length !== end - start)
    return { ...NO_MATCHES, status: "error" };
  const token = previous?.token ?? crypto.randomUUID();
  paging.snapshot = { token, query, caseSensitive: exact, revision };
  return { total, matches, range: { start, end }, snapshot: token, display: revision };
}

/** 原生帧可能是池化 Buffer 的一段：拷成恰好大小的 ArrayBuffer 再发（MessagePortMain 只能转移端口，帧按值克隆）。 */
function ownBuffer(frame: Uint8Array): ArrayBuffer {
  const copy = new ArrayBuffer(frame.byteLength);
  new Uint8Array(copy).set(frame);
  return copy;
}

/**
 * 接管一条渲染端端口（每个窗口一条，主进程开窗时经 preload 交给渲染端，之后不再经手）。
 * 先发握手：Host 与 Ghostty 版本，或原生模块不可用的原因。之后按渲染端的订阅请求接 core、推差分帧；
 * 端口关闭（页面重载、窗口关闭）时取消这条端口上的全部订阅。
 */
export function serveTerminalHostPort(
  port: TerminalHostPort,
  host: LoadedTerminalHost,
  { sockets = () => Promise.resolve([]), reportRoute = false, sealAttachment }: ServeOptions = {},
): void {
  const greeting: TerminalHostGreeting =
    host.kind === "loaded"
      ? { kind: "hello", protocol: TERMINAL_HOST_PROTOCOL, host: host.info }
      : { kind: "unavailable", reason: host.reason };
  // 解析 socket 期间是占位（只有暂停与取消算数）：这时来的接管请求不执行，输入报 unsent。
  const observations = new Map<string, Controls | NativeObservation>();
  const pagedSearches = new Map<string, PagedSearch>();
  let closed = false;
  const send = (message: TerminalHostMessage) => {
    if (!closed) port.postMessage(message);
  };

  async function subscribe(
    id: string,
    coreId: string,
    address: string,
    {
      paced = false,
      history = false,
      extras = false,
      searchPaging = false,
    }: { paced?: boolean; history?: boolean; extras?: boolean; searchPaging?: boolean },
  ) {
    if (host.kind !== "loaded") return send({ kind: "end", id, reason: "unavailable" });
    // 解析 socket 期间先占住 id：重复订阅不重复连，期间取消、暂停也作数（节拍与拉历史这时没有意义，丢掉）。
    let cancelled = false;
    let paused = false;
    let resumeId: number | undefined;
    const placeholder: Controls = {
      close: () => (cancelled = true),
      pause: () => (paused = true),
      resume: (next) => {
        if (next !== undefined) {
          if (resumeId !== undefined && next <= resumeId) return;
          resumeId = next;
        }
        paused = false;
      },
      ready: () => undefined,
      requestHistory: () => undefined,
    };
    observations.set(id, placeholder);
    const paths = await sockets().catch(() => []);
    if (closed) return;
    if (cancelled || observations.get(id) !== placeholder) {
      if (observations.get(id) === placeholder) observations.delete(id);
      return send({ kind: "end", id, reason: "cancelled" });
    }
    const extensionSha256 = host.info.searchExtensionSha256;
    const searchDisplay =
      history && searchPaging && host.info.searchPaging === true && !!extensionSha256;
    const observation = host.native.observeTerminal(
      paths,
      coreId,
      address,
      (event) => {
        switch (event.kind) {
          case "route": {
            if (!reportRoute || observations.get(id) !== observation) return;
            const proof =
              (event.direct || event.machine) && event.socket && event.instance
                ? sealAttachment?.({
                    coreId,
                    address,
                    socket: event.socket,
                    ...event.instance,
                    ...(event.machine && { machine: event.machine }),
                  })
                : undefined;
            return send({ kind: "route", id, direct: event.direct, ...(proof && { proof }) });
          }
          case "frame":
            // 没要历史的订阅（旧渲染端）不收历史帧。
            if (!history && event.frame[1] === HISTORY_FRAME) return;
            return send({ kind: "frame", id, frame: ownBuffer(event.frame) });
          case "search-display":
            if (pagedSearches.has(id) && observations.get(id) === observation)
              send({ ...event, id });
            return;
          case "control":
            return send({
              kind: "control",
              id,
              state: event.state,
              takeId: event.takeId,
              ...(event.automaticInput !== undefined && { automaticInput: event.automaticInput }),
            });
          case "written":
            return send({ kind: "written", id, seq: event.seq, at: event.at });
          case "unsent":
          case "unknown":
            return send({ kind: event.kind, id, seq: event.seq });
          case "end":
            if (observations.get(id) === observation) {
              observations.delete(id);
              pagedSearches.delete(id);
            }
            return send({ kind: "end", id, reason: event.reason });
        }
      },
      {
        paced,
        ...(extras && { extras }),
        ...(searchDisplay && { searchDisplay }),
        ...(reportRoute && { reportRoute }),
      },
    );
    if (resumeId !== undefined) observation.resume(resumeId);
    if (paused) observation.pause();
    observations.set(id, observation);
    if (typeof observation.guardedPaste === "function") send({ kind: "guarded-paste-ready", id });
    if (host.info.legacyEditing) send({ kind: "legacy-edit-ready", id });
    const paging = searchDisplay && typeof observation.searchPage === "function";
    if (paging) pagedSearches.set(id, { snapshot: undefined });
    if (extensionSha256 && typeof observation.search === "function")
      send({
        kind: "search-ready",
        id,
        version: TERMINAL_HOST_SEARCH_PROTOCOL,
        extensionSha256,
        ...(paging && { paging: true }),
      });
  }

  port.on("message", ({ data }) => {
    const request = terminalHostRequestSchema.safeParse(data);
    // 不合规的请求不回：端口上只有本页这一个对端，回错误码没人能处理。
    if (!request.success) return;
    const { data: message } = request;
    if (message.kind === "subscribe") {
      const { id, coreId, address, paced, history, extras, searchPaging } = message;
      if (!observations.has(id))
        void subscribe(id, coreId, address, {
          ...(paced !== undefined && { paced }),
          ...(history !== undefined && { history }),
          ...(extras !== undefined && { extras }),
          ...(searchPaging !== undefined && { searchPaging }),
        });
      return;
    }
    const observation = observations.get(message.id);
    switch (message.kind) {
      case "unsubscribe":
        pagedSearches.delete(message.id);
        return observation?.close();
      case "ready":
        return observation?.ready();
      case "pause":
        return observation?.pause();
      case "resume":
        return observation?.resume(message.resumeId);
      case "history":
        return observation?.requestHistory(message.first, message.count);
      // SIGO-192：选区手势与回看搜索只读 Host 那份 VT，不经接管；还没建好订阅（或旧原生模块）时回空结果。
      case "select": {
        const raw =
          observation && "select" in observation ? observation.select?.(message.event) : null;
        return send({
          kind: "selection",
          id: message.id,
          seq: message.seq,
          ...readSelectResult(raw),
        });
      }
      case "search": {
        const { id, seq, query, caseSensitive, page } = message;
        const response = { kind: "matches", id, seq } as const;
        const extension = host.kind === "loaded" && host.info.searchExtensionSha256;
        if (!observation || !("search" in observation) || !observation.search || !extension)
          return send({ ...response, status: "unavailable", total: 0, matches: [] });
        try {
          return send({
            ...response,
            ...searchObservation(observation, query, caseSensitive, page, pagedSearches.get(id)),
          });
        } catch {
          return send({ ...response, status: "error", total: 0, matches: [] });
        }
      }
    }
    // 输入与接管（SIGO-180）：按到达顺序原样交给原生订阅，写在它那条 core 连接上。
    if (!observation || !("take" in observation)) {
      if (
        message.kind === "input" ||
        message.kind === "guarded-paste" ||
        message.kind === "key" ||
        message.kind === "mouse"
      )
        send({ kind: "unsent", id: message.id, seq: message.seq });
      return;
    }
    switch (message.kind) {
      case "take":
        return observation.take(message.cols, message.rows, message.takeId);
      case "input":
        return observation.input(message.seq, new Uint8Array(message.data));
      case "guarded-paste":
        if (!observation.guardedPaste)
          return send({ kind: "unsent", id: message.id, seq: message.seq });
        return observation.guardedPaste(
          message.seq,
          new Uint8Array(message.data),
          message.takeId,
          message.bracketed,
        );
      // SIGO-186：语义化按键与鼠标事件，由原生订阅按它那份 VT 此刻的模式编码后写出。
      case "key":
        return observation.key(message.seq, message.event);
      case "mouse":
        return observation.mouse(message.seq, message.event);
      case "resize":
        return observation.resize(message.cols, message.rows);
      case "focus":
        return observation.focus(message.focused);
      // SIGO-193：格子像素（kitty 图片换算、经 FACTS 告诉 core）。
      case "cell":
        return observation.cell(message.width, message.height);
      case "release":
        return observation.release();
    }
  });
  port.on("close", () => {
    closed = true;
    for (const observation of observations.values()) observation.close();
    observations.clear();
    pagedSearches.clear();
  });
  port.start();
  port.postMessage(greeting);
}

/** 主进程发给 Host 进程的消息：`connect` 附带一条渲染端端口（每开一个窗口、每次渲染端重载各一条）。 */
export interface TerminalHostConnectMessage {
  readonly kind: "connect";
  readonly scope?: string;
}

/**
 * Host 进程的父端口：Electron utilityProcess 里的 `process.parentPort`。事件里的 `ports` 是主进程随
 * 消息转来的 `MessagePortMain`。
 */
export interface TerminalHostParent {
  on(
    event: "message",
    listener: (message: { data: unknown; ports: readonly TerminalHostPort[] }) => void,
  ): unknown;
}

function isConnect(data: unknown): data is TerminalHostConnectMessage {
  return (
    typeof data === "object" &&
    data !== null &&
    "kind" in data &&
    data.kind === "connect" &&
    (!("scope" in data) || typeof data.scope === "string")
  );
}

/**
 * Host 进程的入口逻辑：主进程每转来一条 `connect` 端口就接管它（{@link serveTerminalHostPort}）。
 * 主进程只在开窗时交接端口，之后的数据都在端口上直达渲染端，不经主进程。
 */
export function serveTerminalHostConnections(
  parent: TerminalHostParent,
  host: LoadedTerminalHost,
  options: ServeOptions & {
    sealWindowAttachment?: (route: HostAttachment, scope: string) => string | undefined;
  } = {},
): void {
  parent.on("message", ({ data, ports }) => {
    const [port] = ports;
    if (!isConnect(data) || !port) return;
    const scope = data.scope;
    serveTerminalHostPort(port, host, {
      ...options,
      ...(scope && { sealAttachment: (route) => options.sealWindowAttachment?.(route, scope) }),
    });
  });
}
