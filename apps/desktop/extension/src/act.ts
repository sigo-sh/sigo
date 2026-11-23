import type { RelayBrowserAction } from "../../src/shared/relayProtocol";
import type { ChromeDebugger, ChromeLike } from "./chromeLike";

/**
 * `browser_act` 的扩展侧执行（规格 `docs/bot/desktop-node.md` §5.1，ADR-0274 §7）：元素定位走 `scripting.executeScript`
 * （读 `data-sigla-ref` 属性），输入事件与截图走 `chrome.debugger`（`Input.dispatch*` / `Page.captureScreenshot`）——
 * 只有它派发的是可信事件。
 *
 * 调试会话按标签惰性附着，**动作结束 5 s 无后续即 detach**（Chrome 的「Sigla 正在调试此浏览器」提示条随之消失）。
 * 用户在 DevTools 里开了同一个标签时附着会失败：回 `internal`，不改用别的手段硬塞事件。
 */

export const DEBUGGER_IDLE_MS = 5_000;

export interface DebuggerSessions {
  /** 确保标签已附着，并把空闲计时器重置到 `idleMs`。 */
  acquire(tabId: number): Promise<void>;
  send(tabId: number, method: string, params?: object): Promise<unknown>;
  /** 收尾（扩展卸载 / 测试 teardown）。 */
  detachAll(): void;
}

export function createDebuggerSessions(
  debuggerApi: ChromeDebugger,
  options: { idleMs?: number } = {},
): DebuggerSessions {
  const idleMs = options.idleMs ?? DEBUGGER_IDLE_MS;
  const attached = new Set<number>();
  const timers = new Map<number, ReturnType<typeof setTimeout>>();
  /** 已经忘了这个标签是不是还附着（DevTools 抢走 / 标签关了）。 */
  let forget = (_tabId: number): void => undefined;

  function clearTimer(tabId: number): void {
    const timer = timers.get(tabId);
    if (timer !== undefined) clearTimeout(timer);
    timers.delete(tabId);
  }

  function scheduleDetach(tabId: number): void {
    clearTimer(tabId);
    timers.set(
      tabId,
      setTimeout(() => {
        timers.delete(tabId);
        if (!attached.delete(tabId)) return;
        void debuggerApi.detach({ tabId }).catch(() => undefined);
      }, idleMs),
    );
  }

  forget = (tabId) => {
    attached.delete(tabId);
    clearTimer(tabId);
  };

  debuggerApi.onDetach.addListener((source) => {
    if (typeof source.tabId === "number") forget(source.tabId);
  });

  return {
    async acquire(tabId) {
      if (!attached.has(tabId)) {
        await debuggerApi.attach({ tabId }, "1.3");
        attached.add(tabId);
      }
      scheduleDetach(tabId);
    },
    async send(tabId, method, params) {
      if (!attached.has(tabId)) throw new Error("debugger not attached");
      scheduleDetach(tabId);
      return debuggerApi.sendCommand({ tabId }, method, params);
    },
    detachAll() {
      for (const tabId of [...attached]) {
        clearTimer(tabId);
        attached.delete(tabId);
        void debuggerApi.detach({ tabId }).catch(() => undefined);
      }
    },
  };
}

export type ActOutcome =
  | { readonly ok: true; readonly data?: string }
  | { readonly ok: false; readonly error: "element_not_found" | "invalid_input" | "internal" };

/** 页面里定位 `data-sigla-ref`（自包含：executeScript 序列化注入）。 */
function pageRefBox(ref: string): {
  x: number;
  y: number;
  width: number;
  height: number;
} | null {
  const element = document.querySelector(`[data-sigla-ref="${ref}"]`);
  if (element === null) return null;
  element.scrollIntoView({ block: "center", inline: "center" });
  const rect = element.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return null;
  return {
    x: rect.left + rect.width / 2,
    y: rect.top + rect.height / 2,
    width: rect.width,
    height: rect.height,
  };
}

/** 聚焦并（可选）全选：让 `Input.insertText` 替换字段内容。 */
function pageFocusRef(input: { ref: string; select: boolean }): boolean {
  const element = document.querySelector(`[data-sigla-ref="${input.ref}"]`);
  if (element === null) return false;
  const target = element as HTMLElement;
  target.focus();
  if (!input.select) return true;
  const selectable = element as HTMLElement & { select?: () => void };
  if (typeof selectable.select === "function") {
    selectable.select();
    return true;
  }
  if (target.isContentEditable) {
    const range = document.createRange();
    range.selectNodeContents(target);
    const selection = document.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
  }
  return true;
}

/** 选择框设值（CDP 没有 select 命令：走 DOM + input/change 事件）。 */
function pageSelectValue(input: { ref: string; value: string }): "ok" | "missing" | "no_option" {
  const element = document.querySelector(`[data-sigla-ref="${input.ref}"]`);
  if (element === null || element.tagName !== "SELECT") return "missing";
  const select = element as HTMLSelectElement;
  const option = Array.from(select.options).find((item) => item.value === input.value);
  if (option === undefined) return "no_option";
  select.value = option.value;
  select.dispatchEvent(new Event("input", { bubbles: true }));
  select.dispatchEvent(new Event("change", { bubbles: true }));
  return "ok";
}

/** 视口中心（滚动事件的落点）。 */
function pageViewportCenter(): { x: number; y: number } {
  return {
    x: Math.max(1, Math.floor(window.innerWidth / 2)),
    y: Math.max(1, Math.floor(window.innerHeight / 2)),
  };
}

type KeyStroke = {
  readonly key: string;
  readonly code: string;
  readonly virtualKeyCode: number;
  readonly text?: string;
};

const KEYS: Readonly<Record<string, KeyStroke>> = {
  Enter: { key: "Enter", code: "Enter", virtualKeyCode: 13, text: "\r" },
  Tab: { key: "Tab", code: "Tab", virtualKeyCode: 9 },
  Escape: { key: "Escape", code: "Escape", virtualKeyCode: 27 },
  Backspace: { key: "Backspace", code: "Backspace", virtualKeyCode: 8 },
  Delete: { key: "Delete", code: "Delete", virtualKeyCode: 46 },
  ArrowUp: { key: "ArrowUp", code: "ArrowUp", virtualKeyCode: 38 },
  ArrowDown: { key: "ArrowDown", code: "ArrowDown", virtualKeyCode: 40 },
  ArrowLeft: { key: "ArrowLeft", code: "ArrowLeft", virtualKeyCode: 37 },
  ArrowRight: { key: "ArrowRight", code: "ArrowRight", virtualKeyCode: 39 },
  Home: { key: "Home", code: "Home", virtualKeyCode: 36 },
  End: { key: "End", code: "End", virtualKeyCode: 35 },
  PageUp: { key: "PageUp", code: "PageUp", virtualKeyCode: 33 },
  PageDown: { key: "PageDown", code: "PageDown", virtualKeyCode: 34 },
  Space: { key: " ", code: "Space", virtualKeyCode: 32, text: " " },
};

/** 在页面里跑一段自包含函数并取回结果；页面注入失败（CSP / 已关标签）= `element_not_found`。 */
async function inject<Args extends unknown[], Result>(
  chrome: ChromeLike,
  tabId: number,
  func: (...args: Args) => Result,
  args: Args,
): Promise<Result | null> {
  try {
    const [injected] = await chrome.scripting.executeScript({ target: { tabId }, func, args });
    return injected?.result ?? null;
  } catch {
    return null;
  }
}

/** 除 `navigate` 之外的五种动作（`navigate` 在路由里直接 `tabs.update`）。 */
export async function runAct(input: {
  readonly chrome: ChromeLike;
  readonly sessions: DebuggerSessions;
  readonly tabId: number;
  readonly action: Exclude<RelayBrowserAction, { readonly type: "navigate" }>;
}): Promise<ActOutcome> {
  const { chrome, sessions, tabId, action } = input;
  if (action.type === "scroll") {
    const center = await inject(chrome, tabId, pageViewportCenter, []);
    if (center === null) return { ok: false, error: "element_not_found" };
    try {
      await sessions.acquire(tabId);
      await sessions.send(tabId, "Input.dispatchMouseEvent", {
        type: "mouseWheel",
        x: center.x,
        y: center.y,
        deltaX: 0,
        deltaY: action.dy,
      });
      return { ok: true };
    } catch {
      return { ok: false, error: "internal" };
    }
  }

  if (action.type === "press") {
    const stroke = KEYS[action.key];
    if (stroke === undefined) return { ok: false, error: "invalid_input" };
    try {
      await sessions.acquire(tabId);
      const base = {
        key: stroke.key,
        code: stroke.code,
        windowsVirtualKeyCode: stroke.virtualKeyCode,
        nativeVirtualKeyCode: stroke.virtualKeyCode,
      };
      await sessions.send(tabId, "Input.dispatchKeyEvent", {
        type: stroke.text === undefined ? "rawKeyDown" : "keyDown",
        ...base,
        ...(stroke.text === undefined ? {} : { text: stroke.text }),
      });
      await sessions.send(tabId, "Input.dispatchKeyEvent", { type: "keyUp", ...base });
      return { ok: true };
    } catch {
      return { ok: false, error: "internal" };
    }
  }

  if (action.type === "select") {
    const outcome = await inject(chrome, tabId, pageSelectValue, [
      { ref: action.ref, value: action.value },
    ]);
    if (outcome === null || outcome === "missing") return { ok: false, error: "element_not_found" };
    if (outcome === "no_option") return { ok: false, error: "invalid_input" };
    return { ok: true };
  }

  // click / type：先按 ref 找到元素（失效即 element_not_found），再派发可信事件。
  const box = await inject(chrome, tabId, pageRefBox, [action.ref]);
  if (box === null) return { ok: false, error: "element_not_found" };

  if (action.type === "type") {
    const focused = await inject(chrome, tabId, pageFocusRef, [{ ref: action.ref, select: true }]);
    if (focused !== true) return { ok: false, error: "element_not_found" };
    try {
      await sessions.acquire(tabId);
      await sessions.send(tabId, "Input.insertText", { text: action.text });
      return { ok: true };
    } catch {
      return { ok: false, error: "internal" };
    }
  }

  try {
    await sessions.acquire(tabId);
    const point = { x: Math.round(box.x), y: Math.round(box.y) };
    await sessions.send(tabId, "Input.dispatchMouseEvent", {
      type: "mouseMoved",
      ...point,
      button: "none",
    });
    await sessions.send(tabId, "Input.dispatchMouseEvent", {
      type: "mousePressed",
      ...point,
      button: "left",
      clickCount: 1,
    });
    await sessions.send(tabId, "Input.dispatchMouseEvent", {
      type: "mouseReleased",
      ...point,
      button: "left",
      clickCount: 1,
    });
    return { ok: true };
  } catch {
    return { ok: false, error: "internal" };
  }
}

/** 可见区截图（jpeg，质量 70：体积小、够看清版面）。 */
export async function captureScreenshot(input: {
  readonly sessions: DebuggerSessions;
  readonly tabId: number;
}): Promise<ActOutcome> {
  try {
    await input.sessions.acquire(input.tabId);
    const result = (await input.sessions.send(input.tabId, "Page.captureScreenshot", {
      format: "jpeg",
      quality: 70,
      captureBeyondViewport: false,
    })) as { data?: unknown } | null;
    const data = result?.data;
    return typeof data === "string" && data !== ""
      ? { ok: true, data }
      : { ok: false, error: "internal" };
  } catch {
    return { ok: false, error: "internal" };
  }
}
