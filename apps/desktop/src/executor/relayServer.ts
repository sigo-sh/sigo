import { createServer, type Server, type Socket } from "node:net";

import type {
  DesktopActResult,
  DesktopBrowserAction,
  DesktopBrowserTab,
  DesktopScreenshot,
} from "@sigla/execution-target/server";

import {
  createRelayDecoder,
  encodeRelayMessage,
  type RelayRequestBody,
  type RelayResponse,
} from "../shared/relayProtocol";
import type {
  BrowserSnapshot,
  RelayActResult,
  RelayFailure,
  RelayPort,
  RelayReadResult,
  RelayScreenshotResult,
  RelayTabsResult,
} from "./ports";

/**
 * 执行器这一侧的 relay 端口（规格 §1）：在本用户专属目录（userData 下 0700）里监听 Unix socket，relay 由 Chrome 拉起后
 * 连进来。只认最近一条连接（扩展重连 / Chrome 重启时新的顶掉旧的）。请求带自增 id，超时按 `internal`。
 *
 * socket 文件的创建目录与残留清理在 main（执行器目录不碰 fs）。
 *
 * 信任边界：只靠 socket 所在目录 0700（同一 OS 用户才连得进来），不做 `getpeereid` 对端校验（Node `net` 拿不到）。
 * 同用户的进程本就能读写 Sigla userData；把模型子进程挡在 socket 外是 H2 沙箱的事（规格 §5.2「Sigla 的本地 socket」）。
 * 扩展回的内容恒为污染（ADR-0256），按 `snapshotOf` 只收白名单字段。
 */

/** 给 `url` 时要等页面加载完，留足时间；`navigate` 同理；其余请求很快。 */
const READ_TIMEOUT_MS = 60_000;
const ACT_TIMEOUT_MS = 45_000;
const QUICK_TIMEOUT_MS = 10_000;

type Waiter = {
  resolve: (response: RelayResponse | null) => void;
  timer: ReturnType<typeof setTimeout>;
};

/** 扩展回的快照：形状不对按 `internal`（不让扩展往上下文里塞别的字段）。 */
function snapshotOf(value: unknown): BrowserSnapshot | null {
  if (typeof value !== "object" || value === null) return null;
  const { tabId, url, title, capturedAt, text } = value as Record<string, unknown>;
  if (
    typeof tabId !== "string" ||
    typeof url !== "string" ||
    typeof title !== "string" ||
    typeof capturedAt !== "string" ||
    typeof text !== "string"
  )
    return null;
  return { tabId, url, title, capturedAt, text };
}

export class RelayServer implements RelayPort {
  private server: Server | null = null;
  private socket: Socket | null = null;
  private nextId = 0;
  private readonly waiters = new Map<number, Waiter>();
  private readonly socketPath: string;
  private readonly onConnection: (connected: boolean) => void;

  constructor(options: { socketPath: string; onConnection?: (connected: boolean) => void }) {
    this.socketPath = options.socketPath;
    this.onConnection = options.onConnection ?? (() => undefined);
  }

  listen(): Promise<void> {
    return new Promise((resolve, reject) => {
      const server = createServer((socket) => this.accept(socket));
      server.once("error", reject);
      server.listen(this.socketPath, () => {
        server.off("error", reject);
        this.server = server;
        resolve();
      });
    });
  }

  close(): void {
    this.socket?.destroy();
    this.server?.close();
    this.server = null;
  }

  connected(): boolean {
    return this.socket !== null;
  }

  async tabUrl(tabId: string): Promise<string | null> {
    const response = await this.request({ type: "tab_url", tabId }, QUICK_TIMEOUT_MS);
    return response?.ok === true && typeof response.result === "string" ? response.result : null;
  }

  async read(request: {
    readonly tabId?: string;
    readonly url?: string;
    readonly runId: string | null;
  }): Promise<RelayReadResult> {
    if (!this.connected()) return { ok: false, error: "browser_unavailable" };
    const response = await this.request({ type: "read", ...request }, READ_TIMEOUT_MS);
    // 中途断开（Chrome 关了）= 扩展不在了。
    if (response === null) return this.disconnected();
    if (!response.ok) return failureOf(response);
    const snapshot = snapshotOf(response.result);
    return snapshot === null ? { ok: false, error: "internal" } : { ok: true, snapshot };
  }

  async refInfo(
    tabId: string,
    ref: string,
  ): Promise<
    | { readonly ok: true; readonly role: string; readonly name: string }
    | { readonly ok: false; readonly error: "element_not_found" | "internal" }
  > {
    const response = await this.request({ type: "ref_info", tabId, ref }, QUICK_TIMEOUT_MS);
    if (response === null) return { ok: false, error: "internal" };
    if (!response.ok)
      return {
        ok: false,
        error: response.error === "element_not_found" ? "element_not_found" : "internal",
      };
    const info = elementInfoOf(response.result);
    return info === null ? { ok: false, error: "internal" } : { ok: true, ...info };
  }

  async tabs(): Promise<RelayTabsResult> {
    if (!this.connected()) return { ok: false, error: "browser_unavailable" };
    const response = await this.request({ type: "tabs" }, QUICK_TIMEOUT_MS);
    if (response === null) return this.disconnected();
    if (!response.ok) return failureOf(response);
    const tabs = tabsOf(response.result);
    return tabs === null ? { ok: false, error: "internal" } : { ok: true, tabs };
  }

  async screenshot(tabId: string): Promise<RelayScreenshotResult> {
    if (!this.connected()) return { ok: false, error: "browser_unavailable" };
    const response = await this.request({ type: "screenshot", tabId }, QUICK_TIMEOUT_MS);
    if (response === null) return this.disconnected();
    if (!response.ok) return failureOf(response);
    const screenshot = screenshotOf(response.result);
    return screenshot === null ? { ok: false, error: "internal" } : { ok: true, screenshot };
  }

  async act(request: {
    readonly tabId: string;
    readonly action: DesktopBrowserAction;
    readonly financeSites: readonly string[];
  }): Promise<RelayActResult> {
    if (!this.connected()) return { ok: false, error: "browser_unavailable" };
    const response = await this.request(
      {
        type: "act",
        tabId: request.tabId,
        action: request.action,
        financeSites: request.financeSites,
      },
      ACT_TIMEOUT_MS,
    );
    if (response === null) return this.disconnected();
    if (!response.ok) return failureOf(response);
    const page = pageOf(response.result);
    return page === null ? { ok: false, error: "internal" } : { ok: true, page };
  }

  async closeRunTabs(runId: string): Promise<void> {
    await this.request({ type: "close_run_tabs", runId }, QUICK_TIMEOUT_MS);
  }

  /** 等回包时连接断了：扩展不在了（`browser_unavailable`），否则是内部错误。 */
  private disconnected(): RelayFailure {
    return { ok: false, error: this.connected() ? "internal" : "browser_unavailable" };
  }

  private request(body: RelayRequestBody, timeoutMs: number): Promise<RelayResponse | null> {
    const socket = this.socket;
    if (socket === null) return Promise.resolve(null);
    const id = ++this.nextId;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.waiters.delete(id);
        resolve(null);
      }, timeoutMs);
      this.waiters.set(id, { resolve, timer });
      socket.write(encodeRelayMessage({ ...body, id }));
    });
  }

  private accept(socket: Socket): void {
    const previous = this.socket;
    this.socket = socket;
    previous?.destroy();
    this.onConnection(true);
    const decode = createRelayDecoder();
    socket.on("data", (chunk: Buffer) => {
      let messages: unknown[];
      try {
        messages = decode(chunk);
      } catch {
        socket.destroy();
        return;
      }
      for (const message of messages) {
        const response = message as Partial<RelayResponse>;
        if (typeof response.id !== "number") continue;
        const waiter = this.waiters.get(response.id);
        if (waiter === undefined) continue;
        clearTimeout(waiter.timer);
        this.waiters.delete(response.id);
        waiter.resolve(response as RelayResponse);
      }
    });
    socket.on("error", () => undefined);
    socket.on("close", () => {
      if (this.socket !== socket) return;
      this.socket = null;
      this.onConnection(false);
      // 连接没了：在等的请求一律结束（read 回 browser_unavailable）。
      for (const [id, waiter] of this.waiters) {
        clearTimeout(waiter.timer);
        waiter.resolve(null);
        this.waiters.delete(id);
      }
    });
  }
}

/** 扩展回的错误包：H1 的 reason / host 只有 `blocked_finance_site` 带。 */
function failureOf(response: Extract<RelayResponse, { readonly ok: false }>): RelayFailure {
  if (response.error === "blocked_finance_site")
    return {
      ok: false,
      error: "blocked_finance_site",
      reason: response.reason ?? "finance",
      host: response.host ?? "",
    };
  return { ok: false, error: response.error };
}

function elementInfoOf(value: unknown): { readonly role: string; readonly name: string } | null {
  if (typeof value !== "object" || value === null) return null;
  const { role, name } = value as Record<string, unknown>;
  if (typeof role !== "string" || typeof name !== "string") return null;
  return { role, name };
}

function tabsOf(value: unknown): readonly DesktopBrowserTab[] | null {
  if (!Array.isArray(value)) return null;
  const tabs: DesktopBrowserTab[] = [];
  for (const item of value) {
    if (typeof item !== "object" || item === null) return null;
    const { tabId, url, title, active } = item as Record<string, unknown>;
    if (typeof tabId !== "string" || typeof url !== "string" || typeof title !== "string")
      return null;
    tabs.push({ tabId, url, title, active: active === true });
  }
  return tabs;
}

function screenshotOf(value: unknown): DesktopScreenshot | null {
  if (typeof value !== "object" || value === null) return null;
  const { tabId, url, title, capturedAt, mediaType, data } = value as Record<string, unknown>;
  if (typeof tabId !== "string" || typeof url !== "string" || typeof title !== "string")
    return null;
  if (typeof capturedAt !== "string") return null;
  if (mediaType !== "image/jpeg" && mediaType !== "image/png") return null;
  if (typeof data !== "string" || data === "") return null;
  return { tabId, url, title, capturedAt, mediaType, data };
}

function pageOf(value: unknown): DesktopActResult | null {
  if (typeof value !== "object" || value === null) return null;
  const { tabId, url, title } = value as Record<string, unknown>;
  if (typeof tabId !== "string" || typeof url !== "string" || typeof title !== "string")
    return null;
  return { tabId, url, title };
}
