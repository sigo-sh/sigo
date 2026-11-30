import {
  isShortcutId,
  matchWebShortcut,
  shortcutById,
  shortcutLabel,
  type ShortcutId,
} from "@sigo/keymap";
import { useEffect, useEffectEvent, useSyncExternalStore } from "react";

import type { DesktopWorkbench } from "../desktop/desktop-workbench.ts";

// 统一键位层的工作台一侧：快捷键只在 @sigo/keymap 登记，这里只负责收键和分发。
// 桌面由主进程在页面之前截获并发来 id；Web 在 window 的 capture 阶段匹配，赶在终端之前拦下。
// 浏览器只在当前处理器执行动作时消费按键。

export const isApple: boolean = /Mac|iPhone|iPad/.test(navigator.userAgent);

/** 这个快捷键在当前端是否生效（Web 上浏览器保留的键不生效，菜单里也不写键位）；`desktop` 为是否在桌面壳。 */
export function shortcutActive(id: ShortcutId, desktop: boolean): boolean {
  return (
    desktop || id === "split-right" || id === "split-down" || (isApple && id === "next-attention")
  );
}

const handlers = new Map<ShortcutId, () => void | false>();
const consumedKeys = new Map<string, ShortcutId | null>();
const terminalCompositions = new WeakMap<EventTarget, () => boolean>();
// 处理器挂上或卸下时通知订阅者：⌘K 里的同名动作只在有处理器时列出（例如单个终端页没有窗格区）。
const listeners = new Set<() => void>();

function changed() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function consume(event: KeyboardEvent) {
  event.preventDefault();
  event.stopPropagation();
}

/** 全局捕获层与终端焦点动作共用对应视口的真实组字态。 */
export function registerTerminalComposition(viewport: HTMLElement, isComposing: () => boolean) {
  terminalCompositions.set(viewport, isComposing);
  return () => {
    terminalCompositions.delete(viewport);
  };
}

export function canRunShortcut(event: KeyboardEvent): boolean {
  return (
    !event.defaultPrevented &&
    event.cancelable &&
    !event.isComposing &&
    event.keyCode !== 229 &&
    !event.composedPath().some((target) => terminalCompositions.get(target)?.()) &&
    !event.getModifierState("AltGraph") &&
    !(event.ctrlKey && event.altKey && Array.from(event.key).length === 1)
  );
}

function keyIdentity(event: KeyboardEvent): string | undefined {
  if (event.code && event.code !== "Unidentified") return event.code;
  if (event.key === "Enter") return event.location === 3 ? "NumpadEnter" : "Enter";
  if (/^(?:Escape|F\d{1,2})$/.test(event.key)) return event.key;
  return undefined;
}

/** 视口焦点动作由视口匹配，按下后的归属仍随整个窗口。 */
export function consumeFocusKey(event: KeyboardEvent): boolean {
  const identity = keyIdentity(event);
  if (!identity || event.repeat || !canRunShortcut(event)) return false;
  consumedKeys.set(identity, null);
  consume(event);
  return true;
}

function onKeyDown(event: KeyboardEvent, web: boolean) {
  const identity = keyIdentity(event);
  if (!identity) return;
  if (event.repeat) {
    const consumed = consumedKeys.get(identity);
    if (consumed === undefined) return;
    // 归属在按下时决定。组字、焦点等变化只影响是否还能重复执行动作。
    const repeatAction =
      consumed === "next-attention" &&
      terminalInputScope(event) &&
      canRunShortcut(event) &&
      matchWebShortcut(event, isApple) === consumed;
    consume(event);
    if (repeatAction) runShortcut(consumed);
    return;
  }
  consumedKeys.delete(identity);
  if (!web || !terminalInputScope(event) || !canRunShortcut(event)) return;
  const id = matchWebShortcut(event, isApple);
  if (!id || !runShortcut(id)) return;
  consumedKeys.set(identity, id);
  consume(event);
}

function terminalInputScope(event: KeyboardEvent): boolean {
  const target = event.target;
  return (
    target instanceof HTMLElement &&
    target === document.activeElement &&
    target.closest("[data-terminal-input-active]") !== null &&
    target.closest("[inert], [hidden]") === null
  );
}

function onKeyUp(event: KeyboardEvent) {
  const identity = keyIdentity(event);
  if (identity && consumedKeys.delete(identity)) consume(event);
}

function resetConsumedKeys() {
  consumedKeys.clear();
}

/** 从按键或面板执行动作；无处理器或目标不可用时返回 false。 */
export function runShortcut(id: ShortcutId): boolean {
  const handler = handlers.get(id);
  return handler !== undefined && handler() !== false;
}

/** 开始收快捷键；返回停止函数（测试用）。整个页面只调一次。 */
export function startShortcuts(desktop: DesktopWorkbench | undefined): () => void {
  const stopNative = desktop?.onShortcut((id) => {
    if (isShortcutId(id)) runShortcut(id);
  });
  const keydown = (event: KeyboardEvent) => onKeyDown(event, !desktop);
  window.addEventListener("keydown", keydown, true);
  window.addEventListener("keyup", onKeyUp, true);
  window.addEventListener("blur", resetConsumedKeys);
  return () => {
    stopNative?.();
    window.removeEventListener("keydown", keydown, true);
    window.removeEventListener("keyup", onKeyUp, true);
    window.removeEventListener("blur", resetConsumedKeys);
    resetConsumedKeys();
  };
}

/** 处理器仅在动作未执行时返回 false。 */
export function useShortcut(id: ShortcutId, handler: () => void | false): void {
  const run = useEffectEvent(handler);
  useEffect(() => {
    const current = () => run();
    const had = handlers.has(id);
    handlers.set(id, current);
    if (!had) changed();
    return () => {
      if (handlers.get(id) !== current) return;
      handlers.delete(id);
      changed();
    };
  }, [id]);
}

/** 这个快捷键此刻有没有接上处理器；处理器挂上、卸下时重新渲染。 */
export function useShortcutHandled(id: ShortcutId): boolean {
  return useSyncExternalStore(subscribe, () => handlers.has(id));
}

/** 界面提示里的键位文字（⌘J / Ctrl+Shift+J）。 */
export function shortcutHint(id: ShortcutId, desktop = true): string {
  if (!desktop && !isApple) {
    if (id === "split-right") return "Ctrl+Shift+O";
    if (id === "split-down") return "Ctrl+Shift+E";
  }
  return shortcutLabel(shortcutById(id), isApple);
}
