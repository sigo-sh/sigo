// 扩展消息路由（SIGLA-2248 / 2250 接缝 D）：伪造 `chrome.*`，断言对外可见的效果——回包、标签是否新开 / 收进「Sigla」组 /
// Run 结束被关、用户自己的标签不被碰、动作走 debugger 派发、H1 在扩展侧拦截。
import { describe, expect, it, vi } from "vitest";

import type { ChromeDebugger, ChromeLike, ChromeTab, ChromeTabGroup } from "./chromeLike";
import { createRouter, SIGLA_TAB_GROUP } from "./router";

class FakeChrome {
  readonly tabs = new Map<number, ChromeTab>();
  readonly groups: (ChromeTabGroup & { color?: string })[] = [];
  readonly removed: number[] = [];
  readonly injected: number[] = [];
  readonly commands: { tabId: number; method: string; params: unknown }[] = [];
  readonly attached: number[] = [];
  readonly detached: number[] = [];
  /** 页面里存在哪些 ref（`pageRefBox` 据此判 element_not_found）。 */
  pageRefs = new Set<string>(["1", "2"]);
  selectOutcome: "ok" | "no_option" = "ok";
  private nextTab = 100;
  private nextGroup = 1;
  private readonly detachListeners: ((source: { tabId?: number }) => void)[] = [];
  /** 新开的标签先是 loading，读几次后才 complete。 */
  loadingPolls = 2;

  constructor() {
    this.tabs.set(7, {
      id: 7,
      url: "https://mine.test/inbox",
      title: "Mine",
      status: "complete",
      windowId: 1,
      active: true,
    });
  }

  debuggerApi(): ChromeDebugger {
    return {
      attach: async ({ tabId }) => {
        if (this.attached.includes(tabId)) throw new Error("Already attached");
        this.attached.push(tabId);
      },
      detach: async ({ tabId }) => {
        this.detached.push(tabId);
        this.attached.splice(this.attached.indexOf(tabId), 1);
      },
      sendCommand: async (target, method, params) => {
        this.commands.push({ tabId: target.tabId, method, params });
        if (method === "Page.captureScreenshot") return { data: "BASE64JPEG" };
        if (method === "Runtime.evaluate") return { result: { value: null } };
        return {};
      },
      onDetach: { addListener: (listener) => this.detachListeners.push(listener) },
    };
  }

  api(): ChromeLike {
    const polls = new Map<number, number>();
    return {
      tabs: {
        get: async (tabId) => {
          const tab = this.tabs.get(tabId);
          if (tab === undefined) throw new Error("No tab with id");
          const count = (polls.get(tabId) ?? 0) + 1;
          polls.set(tabId, count);
          if (tab.status === "loading" && count > this.loadingPolls) {
            const loaded = { ...tab, status: "complete" as const };
            this.tabs.set(tabId, loaded);
            return loaded;
          }
          return tab;
        },
        query: async () => [...this.tabs.values()],
        create: async ({ url }) => {
          const tab: ChromeTab = {
            id: ++this.nextTab,
            url,
            title: "",
            status: "loading",
            windowId: 1,
          };
          this.tabs.set(tab.id ?? 0, tab);
          return tab;
        },
        update: async (tabId, { url }) => {
          const tab = this.tabs.get(tabId);
          if (tab === undefined) throw new Error("No tab with id");
          const updated = { ...tab, url, title: "Updated" };
          this.tabs.set(tabId, updated);
          return updated;
        },
        remove: async (tabIds) => {
          for (const id of tabIds) {
            this.removed.push(id);
            this.tabs.delete(id);
          }
        },
        group: async ({ tabIds, groupId }) => {
          const id = groupId ?? this.nextGroup++;
          if (groupId === undefined) this.groups.push({ id, windowId: 1 });
          for (const tabId of tabIds) {
            const tab = this.tabs.get(tabId);
            if (tab !== undefined) this.tabs.set(tabId, { ...tab, groupId: id });
          }
          return id;
        },
      },
      tabGroups: {
        query: async ({ title }) => this.groups.filter((group) => group.title === title),
        update: async (groupId, properties) => {
          const group = this.groups.find((item) => item.id === groupId);
          if (group !== undefined) Object.assign(group, properties);
        },
      },
      scripting: {
        executeScript: async ({ target, func }) => {
          this.injected.push(target.tabId);
          // 页面注入按函数名分派：单测不跑真 DOM，只验路由与 debugger 的配合。
          if (func.name === "pageRefBox") {
            return [{ result: { x: 50, y: 60, width: 80, height: 20 } as never }];
          }
          if (func.name === "pageFocusRef") return [{ result: true as never }];
          if (func.name === "pageSelectValue") return [{ result: this.selectOutcome as never }];
          if (func.name === "pageViewportCenter") return [{ result: { x: 400, y: 300 } as never }];
          const tab = this.tabs.get(target.tabId);
          return [
            {
              result: {
                url: tab?.url ?? "",
                title: "Page",
                text: 'Body text\n⟦1⟧ button "Send"',
                refs: [
                  ["1", "button", "Send"],
                  ["2", "textbox", "Email"],
                ],
              } as never,
            },
          ];
        },
      },
      debugger: this.debuggerApi(),
      runtime: {
        connectNative: () => {
          throw new Error("not in tests");
        },
      },
      alarms: { create: () => undefined, onAlarm: { addListener: () => undefined } },
    };
  }
}

const NOW = new Date("2026-11-11T00:00:00.000Z");

function setup(options: { debuggerIdleMs?: number } = {}) {
  const fake = new FakeChrome();
  const router = createRouter({
    chrome: fake.api(),
    now: () => NOW,
    sleep: async () => undefined,
    ...(options.debuggerIdleMs === undefined ? {} : { debuggerIdleMs: options.debuggerIdleMs }),
  });
  return { fake, router };
}

describe("扩展路由（SIGLA-2248）", () => {
  it("read { tabId }：读用户已有的标签，不新开、不分组", async () => {
    const { fake, router } = setup();
    expect(await router.handle({ id: 1, type: "read", tabId: "7", runId: "r1" })).toEqual({
      id: 1,
      ok: true,
      result: {
        tabId: "7",
        url: "https://mine.test/inbox",
        title: "Page",
        capturedAt: NOW.toISOString(),
        text: 'Body text\n⟦1⟧ button "Send"',
      },
    });
    expect(fake.injected).toEqual([7]);
    expect(fake.groups).toEqual([]);
  });

  it("read { url }：后台新开、收进「Sigla」组、等加载完才读；第二个标签进同一组", async () => {
    const { fake, router } = setup();
    const first = await router.handle({ id: 1, type: "read", url: "https://a.test/", runId: "r1" });
    expect(first).toMatchObject({ ok: true, result: { tabId: "101", url: "https://a.test/" } });
    expect(fake.tabs.get(101)).toMatchObject({ status: "complete", groupId: 1 });
    expect(fake.groups).toEqual([{ id: 1, windowId: 1, title: SIGLA_TAB_GROUP, color: "blue" }]);
    await router.handle({ id: 2, type: "read", url: "https://b.test/", runId: "r1" });
    expect(fake.tabs.get(102)?.groupId).toBe(1);
    expect(fake.groups).toHaveLength(1);
  });

  it("Run 结束只关它新开的标签：别的 Run 的、用户自己的都不碰", async () => {
    const { fake, router } = setup();
    await router.handle({ id: 1, type: "read", url: "https://a.test/", runId: "r1" });
    await router.handle({ id: 2, type: "read", url: "https://b.test/", runId: "r2" });
    await router.handle({ id: 3, type: "read", tabId: "7", runId: "r1" });
    expect(await router.handle({ id: 4, type: "close_run_tabs", runId: "r1" })).toEqual({
      id: 4,
      ok: true,
      result: null,
    });
    expect(fake.removed).toEqual([101]);
    expect(fake.tabs.has(7)).toBe(true);
    expect(fake.tabs.has(102)).toBe(true);
  });

  it("错误码：标签不存在 → element_not_found；非 http(s) URL → invalid_input；注入抛错 → internal", async () => {
    const { fake, router } = setup();
    expect(await router.handle({ id: 1, type: "read", tabId: "999", runId: null })).toEqual({
      id: 1,
      ok: false,
      error: "element_not_found",
    });
    expect(
      await router.handle({ id: 2, type: "read", url: "file:///etc/hosts", runId: null }),
    ).toEqual({
      id: 2,
      ok: false,
      error: "invalid_input",
    });
    const api = fake.api();
    const broken = createRouter({
      chrome: {
        ...api,
        scripting: { executeScript: () => Promise.reject(new Error("Cannot access chrome://")) },
      },
      sleep: async () => undefined,
    });
    expect(await broken.handle({ id: 3, type: "read", tabId: "7", runId: null })).toEqual({
      id: 3,
      ok: false,
      error: "internal",
    });
  });

  it("tab_url 给确认窗看；不认识的消息不回", async () => {
    const { router } = setup();
    expect(await router.handle({ id: 1, type: "tab_url", tabId: "7" })).toEqual({
      id: 1,
      ok: true,
      result: "https://mine.test/inbox",
    });
    expect(await router.handle({ type: "read" })).toBeNull();
    expect(await router.handle("garbage")).toBeNull();
  });
});

describe("扩展路由：浏览器四件（SIGLA-2250）", () => {
  it("tabs：列标签（tabId / url / title / active），标签不存在不影响", async () => {
    const { router } = setup();
    const response = await router.handle({ id: 1, type: "tabs" });
    expect(response).toEqual({
      id: 1,
      ok: true,
      result: [{ tabId: "7", url: "https://mine.test/inbox", title: "Mine", active: true }],
    });
  });

  it("ref_info：快照后才能问元素描述；没读过的 ref → element_not_found", async () => {
    const { router } = setup();
    expect(await router.handle({ id: 1, type: "ref_info", tabId: "7", ref: "1" })).toEqual({
      id: 1,
      ok: false,
      error: "element_not_found",
    });
    await router.handle({ id: 2, type: "read", tabId: "7", runId: null });
    expect(await router.handle({ id: 3, type: "ref_info", tabId: "7", ref: "1" })).toEqual({
      id: 3,
      ok: true,
      result: { role: "button", name: "Send" },
    });
    expect(await router.handle({ id: 4, type: "ref_info", tabId: "7", ref: "99" })).toEqual({
      id: 4,
      ok: false,
      error: "element_not_found",
    });
  });

  it("click：按 ref 定位后经 debugger 派发可信鼠标事件（pressed + released）", async () => {
    const { fake, router } = setup();
    await router.handle({ id: 1, type: "read", tabId: "7", runId: null });
    const response = await router.handle({
      id: 2,
      type: "act",
      tabId: "7",
      action: { type: "click", ref: "1" },
      financeSites: [],
    });
    expect(response).toMatchObject({
      ok: true,
      result: { tabId: "7", url: "https://mine.test/inbox" },
    });
    expect(fake.attached).toEqual([7]);
    expect(fake.commands.map((command) => command.method)).toEqual([
      "Input.dispatchMouseEvent",
      "Input.dispatchMouseEvent",
      "Input.dispatchMouseEvent",
    ]);
    expect(fake.commands.at(-1)?.params).toMatchObject({
      type: "mouseReleased",
      x: 50,
      y: 60,
      button: "left",
    });
  });

  it("ref 失效（不在本次快照里）：element_not_found，不附着 debugger", async () => {
    const { fake, router } = setup();
    await router.handle({ id: 1, type: "read", tabId: "7", runId: null });
    expect(
      await router.handle({
        id: 2,
        type: "act",
        tabId: "7",
        action: { type: "click", ref: "99" },
        financeSites: [],
      }),
    ).toEqual({ id: 2, ok: false, error: "element_not_found" });
    expect(fake.attached).toEqual([]);
  });

  it("type / press / scroll / select 四种动作", async () => {
    const { fake, router } = setup();
    await router.handle({ id: 1, type: "read", tabId: "7", runId: null });
    await router.handle({
      id: 2,
      type: "act",
      tabId: "7",
      action: { type: "type", ref: "2", text: "hi@example.com" },
      financeSites: [],
    });
    await router.handle({
      id: 3,
      type: "act",
      tabId: "7",
      action: { type: "press", key: "Enter" },
      financeSites: [],
    });
    await router.handle({
      id: 4,
      type: "act",
      tabId: "7",
      action: { type: "scroll", dy: 400 },
      financeSites: [],
    });
    await router.handle({
      id: 5,
      type: "act",
      tabId: "7",
      action: { type: "select", ref: "2", value: "ca" },
      financeSites: [],
    });
    expect(fake.commands.map((command) => command.method)).toEqual([
      "Input.insertText",
      "Input.dispatchKeyEvent",
      "Input.dispatchKeyEvent",
      "Input.dispatchMouseEvent",
    ]);
    expect(fake.commands[0]?.params).toEqual({ text: "hi@example.com" });
    expect(fake.commands[2]?.params).toMatchObject({ type: "keyUp", key: "Enter" });
    expect(fake.commands[3]?.params).toMatchObject({ type: "mouseWheel", deltaY: 400 });

    fake.selectOutcome = "no_option";
    expect(
      await router.handle({
        id: 6,
        type: "act",
        tabId: "7",
        action: { type: "select", ref: "2", value: "zz" },
        financeSites: [],
      }),
    ).toEqual({ id: 6, ok: false, error: "invalid_input" });
  });

  it("navigate：tabs.update 到目标页；浏览器内部页与 file: 拦住", async () => {
    const { fake, router } = setup();
    const response = await router.handle({
      id: 1,
      type: "act",
      tabId: "7",
      action: { type: "navigate", url: "https://elsewhere.test/page" },
      financeSites: [],
    });
    expect(response).toMatchObject({ ok: true, result: { url: "https://elsewhere.test/page" } });
    expect(fake.tabs.get(7)?.url).toBe("https://elsewhere.test/page");
    expect(
      await router.handle({
        id: 2,
        type: "act",
        tabId: "7",
        action: { type: "navigate", url: "chrome://settings" },
        financeSites: [],
      }),
    ).toEqual({
      id: 2,
      ok: false,
      error: "blocked_finance_site",
      reason: "browser_internal",
      host: "chrome://",
    });
    expect(
      await router.handle({
        id: 3,
        type: "act",
        tabId: "7",
        action: { type: "navigate", url: "file:///etc/hosts" },
        financeSites: [],
      }),
    ).toEqual({ id: 3, ok: false, error: "invalid_input" });
  });

  it("截图：debugger → Page.captureScreenshot（jpeg）", async () => {
    const { fake, router } = setup();
    const response = await router.handle({ id: 1, type: "screenshot", tabId: "7" });
    expect(response).toMatchObject({
      ok: true,
      result: {
        tabId: "7",
        mediaType: "image/jpeg",
        data: "BASE64JPEG",
        capturedAt: NOW.toISOString(),
      },
    });
    expect(fake.commands[0]).toMatchObject({
      method: "Page.captureScreenshot",
      params: { format: "jpeg", quality: 70 },
    });
  });

  it("H1 在扩展侧再判一次：当前 URL 命中资金类名单（含 KV 追加）/ 浏览器内部页 → 不派发", async () => {
    const { fake, router } = setup();
    fake.tabs.set(8, {
      id: 8,
      url: "https://app.hyperliquid.xyz/trade",
      title: "HL",
      status: "complete",
    });
    expect(
      await router.handle({
        id: 1,
        type: "act",
        tabId: "8",
        action: { type: "click", ref: "1" },
        financeSites: [],
      }),
    ).toEqual({
      id: 1,
      ok: false,
      error: "blocked_finance_site",
      reason: "finance",
      host: "hyperliquid.xyz",
    });
    fake.tabs.set(9, {
      id: 9,
      url: "https://trade.my-exchange.test/",
      title: "KV site",
      status: "complete",
    });
    expect(
      await router.handle({
        id: 2,
        type: "act",
        tabId: "9",
        action: { type: "scroll", dy: 100 },
        financeSites: ["my-exchange.test"],
      }),
    ).toEqual({
      id: 2,
      ok: false,
      error: "blocked_finance_site",
      reason: "finance",
      host: "my-exchange.test",
    });
    fake.tabs.set(10, {
      id: 10,
      url: "chrome-extension://wallet/popup.html",
      title: "Wallet",
      status: "complete",
    });
    expect(
      await router.handle({
        id: 3,
        type: "act",
        tabId: "10",
        action: { type: "press", key: "Enter" },
        financeSites: [],
      }),
    ).toMatchObject({ ok: false, error: "blocked_finance_site", reason: "browser_internal" });
    // 三道都拦在派发之前
    expect(fake.attached).toEqual([]);
    expect(fake.commands).toEqual([]);
  });

  it("debugger 空闲 5 s 自动 detach；后续动作重新附着", async () => {
    vi.useFakeTimers();
    try {
      const { fake, router } = setup({ debuggerIdleMs: 5_000 });
      await router.handle({ id: 1, type: "read", tabId: "7", runId: null });
      await router.handle({
        id: 2,
        type: "act",
        tabId: "7",
        action: { type: "click", ref: "1" },
        financeSites: [],
      });
      expect(fake.attached).toEqual([7]);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(fake.detached).toEqual([7]);
      expect(fake.attached).toEqual([]);
      const again = await router.handle({
        id: 3,
        type: "act",
        tabId: "7",
        action: { type: "click", ref: "1" },
        financeSites: [],
      });
      expect(again).toMatchObject({ ok: true });
      // 重新附着后照常派发（命令从 3 条变成 6 条）
      expect(fake.attached).toEqual([7]);
      expect(fake.commands).toHaveLength(6);
    } finally {
      vi.useRealTimers();
    }
  });
});
