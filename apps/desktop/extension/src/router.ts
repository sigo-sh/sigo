import { financeSiteMatch } from "@sigla/execution-target/extension";

import type {
  RelayBrowserAction,
  RelayRequest,
  RelayResponse,
} from "../../src/shared/relayProtocol";
import { captureScreenshot, createDebuggerSessions, runAct, type DebuggerSessions } from "./act";
import type { ChromeLike, ChromeTab } from "./chromeLike";
import { snapshotPage, type SnapshotRef } from "./snapshot";

/**
 * 扩展的消息路由（规格 §5.1，SIGLA-2248 / 2250）：执行器经 relay 发来的请求 → `chrome.*` → 回包。
 *
 * - `tabs`：列标签（id / url / title / 是否当前标签）；
 * - `read { tabId }`：读用户已有的标签；`read { url }`：新开后台标签、收进「Sigla」标签组、等加载完再读，
 *   读完不关（后续动作要用），记在发起它的 Run 名下；
 * - `ref_info { tabId, ref }`：确认窗要显示的元素描述（角色 + 可读名）；
 * - `screenshot { tabId }`：可见区截图（debugger → `Page.captureScreenshot`）；
 * - `act { tabId, action, financeSites }`：H1 先判当前顶层 URL，再派发可信事件；`navigate` 允许进入资金类站点（读），
 *   落定后的 act 照拦；
 * - `close_run_tabs`：Run 结束关掉为它新开的标签（用户自己的标签永远不关）；
 * - `tab_url`：确认窗要给用户看的是哪一页。
 *
 * H1 的另一半在执行器（同一份纯函数）；扩展这一层是第二道闸，DO 伪造也绕不过随包底线。
 */

export const SIGLA_TAB_GROUP = "Sigla";
/** 先粗裁一道：DO 侧再按 16,000 字符保头截尾。 */
const SNAPSHOT_MAX_CHARS = 200_000;
const LOAD_TIMEOUT_MS = 30_000;
const LOAD_POLL_MS = 100;

export interface RouterOptions {
  readonly chrome: ChromeLike;
  readonly now?: () => Date;
  readonly sleep?: (ms: number) => Promise<void>;
  /** 调试会话的空闲脱离时长（测试可缩）。 */
  readonly debuggerIdleMs?: number;
}

type Outcome =
  | { readonly ok: true; readonly result: unknown }
  | {
      readonly ok: false;
      readonly error: "element_not_found" | "invalid_input" | "internal" | "browser_unavailable";
    }
  | {
      readonly ok: false;
      readonly error: "blocked_finance_site";
      readonly reason: "finance" | "browser_internal";
      readonly host: string;
    };

export function createRouter(options: RouterOptions) {
  const { chrome } = options;
  const now = options.now ?? (() => new Date());
  const sleep =
    options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  /** runId → 为它新开的标签。 */
  const runTabs = new Map<string, Set<number>>();
  /** tabId → 本次快照编号的元素描述；下一次快照整体替换（旧 ref 失效）。 */
  const refsByTab = new Map<
    number,
    Map<string, { readonly role: string; readonly name: string }>
  >();
  const sessions: DebuggerSessions = createDebuggerSessions(chrome.debugger, {
    ...(options.debuggerIdleMs === undefined ? {} : { idleMs: options.debuggerIdleMs }),
  });

  async function existingTab(tabId: string): Promise<ChromeTab | null> {
    const id = Number(tabId);
    if (!Number.isSafeInteger(id)) return null;
    try {
      return await chrome.tabs.get(id);
    } catch {
      return null;
    }
  }

  async function waitLoaded(tabId: number): Promise<void> {
    const deadline = Date.now() + LOAD_TIMEOUT_MS;
    for (;;) {
      const tab = await chrome.tabs.get(tabId);
      if (tab.status === "complete") return;
      if (Date.now() > deadline) return; // 慢页面：读到多少算多少
      await sleep(LOAD_POLL_MS);
    }
  }

  /** 收进本窗口的「Sigla」标签组（没有就建）。 */
  async function groupIntoSigla(tab: ChromeTab): Promise<void> {
    if (tab.id === undefined) return;
    const [existing] = await chrome.tabGroups.query({
      title: SIGLA_TAB_GROUP,
      ...(tab.windowId === undefined ? {} : { windowId: tab.windowId }),
    });
    if (existing !== undefined) {
      await chrome.tabs.group({ tabIds: [tab.id], groupId: existing.id });
      return;
    }
    const groupId = await chrome.tabs.group({ tabIds: [tab.id] });
    await chrome.tabGroups.update(groupId, { title: SIGLA_TAB_GROUP, color: "blue" });
  }

  async function read(tabId: number): Promise<Outcome> {
    const [injected] = await chrome.scripting.executeScript({
      target: { tabId },
      func: snapshotPage,
      args: [{ maxChars: SNAPSHOT_MAX_CHARS, geometry: true }],
    });
    const page = injected?.result;
    if (page === undefined) return { ok: false, error: "internal" };
    refsByTab.set(tabId, toRefMap(page.refs));
    return {
      ok: true,
      result: {
        tabId: String(tabId),
        url: page.url,
        title: page.title,
        capturedAt: now().toISOString(),
        text: page.text,
      },
    };
  }

  function toRefMap(
    refs: readonly SnapshotRef[],
  ): Map<string, { readonly role: string; readonly name: string }> {
    const map = new Map<string, { readonly role: string; readonly name: string }>();
    for (const [ref, role, name] of refs) map.set(ref, { role, name });
    return map;
  }

  async function tabs(): Promise<Outcome> {
    const open = await chrome.tabs.query({});
    return {
      ok: true,
      result: open
        .filter((tab) => tab.id !== undefined)
        .map((tab) => ({
          tabId: String(tab.id),
          url: tab.url ?? "",
          title: tab.title ?? "",
          active: tab.active === true,
        })),
    };
  }

  async function pageOf(tabId: number): Promise<Outcome> {
    const tab = await chrome.tabs.get(tabId);
    return {
      ok: true,
      result: { tabId: String(tabId), url: tab.url ?? "", title: tab.title ?? "" },
    };
  }

  async function act(
    tabId: number,
    action: RelayBrowserAction,
    financeSites: readonly string[],
  ): Promise<Outcome> {
    const tab = await chrome.tabs.get(tabId);
    const currentUrl = tab.url ?? "";
    // H1（扩展侧，第二道闸）：判目标标签当前的顶层 URL；navigate 判的是导航前这一页。
    const block = financeSiteMatch(currentUrl, financeSites);
    if (block !== null) return { ok: false, error: "blocked_finance_site", ...block };

    if (action.type === "navigate") {
      // 导航目标另判一次：浏览器内部页不进去；资金类站点允许进（读），落定后的 act 由上面那道闸拦。
      const target = financeSiteMatch(action.url, []);
      if (target?.reason === "browser_internal")
        return { ok: false, error: "blocked_finance_site", ...target };
      if (!/^https?:\/\//i.test(action.url)) return { ok: false, error: "invalid_input" };
      await chrome.tabs.update(tabId, { url: action.url });
      await waitLoaded(tabId);
      return pageOf(tabId);
    }

    if ("ref" in action) {
      const known = refsByTab.get(tabId);
      if (known === undefined || !known.has(action.ref))
        return { ok: false, error: "element_not_found" };
    }

    const outcome = await runAct({ chrome, sessions, tabId, action });
    if (!outcome.ok) return { ok: false, error: outcome.error };
    return pageOf(tabId);
  }

  async function route(request: RelayRequest): Promise<Outcome> {
    switch (request.type) {
      case "tab_url": {
        const tab = await existingTab(request.tabId);
        return tab?.url === undefined
          ? { ok: false, error: "element_not_found" }
          : { ok: true, result: tab.url };
      }
      case "tabs":
        return tabs();
      case "ref_info": {
        const tab = await existingTab(request.tabId);
        if (tab?.id === undefined) return { ok: false, error: "element_not_found" };
        const element = refsByTab.get(tab.id)?.get(request.ref);
        return element === undefined
          ? { ok: false, error: "element_not_found" }
          : { ok: true, result: element };
      }
      case "read": {
        if (request.tabId !== undefined) {
          const tab = await existingTab(request.tabId);
          if (tab?.id === undefined) return { ok: false, error: "element_not_found" };
          return read(tab.id);
        }
        if (request.url === undefined || !/^https?:\/\//i.test(request.url))
          return { ok: false, error: "invalid_input" };
        const tab = await chrome.tabs.create({ url: request.url, active: false });
        if (tab.id === undefined) return { ok: false, error: "internal" };
        if (request.runId !== null) {
          const opened = runTabs.get(request.runId) ?? new Set<number>();
          opened.add(tab.id);
          runTabs.set(request.runId, opened);
        }
        await groupIntoSigla(tab);
        await waitLoaded(tab.id);
        return read(tab.id);
      }
      case "screenshot": {
        const tab = await existingTab(request.tabId);
        if (tab?.id === undefined) return { ok: false, error: "browser_unavailable" };
        const shot = await captureScreenshot({ sessions, tabId: tab.id });
        if (!shot.ok) return { ok: false, error: shot.error };
        return {
          ok: true,
          result: {
            tabId: String(tab.id),
            url: tab.url ?? "",
            title: tab.title ?? "",
            capturedAt: now().toISOString(),
            mediaType: "image/jpeg",
            data: shot.data ?? "",
          },
        };
      }
      case "act": {
        const tab = await existingTab(request.tabId);
        if (tab?.id === undefined) return { ok: false, error: "browser_unavailable" };
        return act(tab.id, request.action, request.financeSites);
      }
      case "close_run_tabs": {
        const opened = runTabs.get(request.runId);
        runTabs.delete(request.runId);
        if (opened !== undefined && opened.size > 0)
          await chrome.tabs.remove([...opened]).catch(() => undefined);
        return { ok: true, result: null };
      }
    }
  }

  return {
    /** 一条请求 → 回包；任何异常都收成 `internal`（不让页面错误把通道打断）。 */
    async handle(message: unknown): Promise<RelayResponse | null> {
      const request = message as Partial<RelayRequest>;
      if (typeof request.id !== "number" || typeof request.type !== "string") return null;
      try {
        const outcome = await route(request as RelayRequest);
        if (outcome.ok) return { id: request.id, ok: true, result: outcome.result };
        return outcome.error === "blocked_finance_site"
          ? {
              id: request.id,
              ok: false,
              error: outcome.error,
              reason: outcome.reason,
              host: outcome.host,
            }
          : { id: request.id, ok: false, error: outcome.error };
      } catch {
        return { id: request.id, ok: false, error: "internal" };
      }
    },
    /** 测试 / 卸载时收尾：关掉调试会话与为 Run 新开的标签。 */
    detachAll(): void {
      sessions.detachAll();
    },
  };
}
