import {
  desktopDefaultChords,
  desktopShortcutHint,
  desktopShortcutLabel,
  matchWebShortcut,
  type ShortcutId,
} from "@sigo/keymap";
import { useLayoutEffect, useEffectEvent, useSyncExternalStore } from "react";

import { toast } from "../../ui/index.ts";
import type { DesktopWorkbench } from "../desktop/desktop-workbench.ts";
import { desktopPlatform, startDesktopShortcuts } from "./desktop-shortcuts.ts";

export const isApple: boolean = /Mac|iPhone|iPad/.test(navigator.userAgent);

/** 这个快捷键在当前端是否生效（Web 上浏览器保留的键不生效，菜单里也不写键位）；`desktop` 为是否在桌面壳。 */
export function shortcutActive(id: ShortcutId, desktop: boolean): boolean {
  return desktop
    ? desktopDefaultChords(id, desktopPlatform(navigator.userAgent)).length > 0
    : id === "split-right" || id === "split-down" || (isApple && id === "next-attention");
}

interface RegisteredShortcut {
  run(): void | false;
  available: boolean;
  sidebarCollapsed: boolean;
  target: string | undefined;
}

const handlers = new Map<ShortcutId, Set<RegisteredShortcut>>();
let layoutConfirmed: ReadonlySet<ShortcutId> = new Set();
const layoutListeners = new Set<() => void>();

function register(id: ShortcutId, handler: RegisteredShortcut) {
  const targets = handlers.get(id) ?? new Set<RegisteredShortcut>();
  handlers.set(id, targets);
  targets.add(handler);
  changed();
  return () => {
    targets.delete(handler);
    if (targets.size === 0) handlers.delete(id);
    changed();
  };
}

function shortcutTarget(id: ShortcutId) {
  const targets = handlers.get(id);
  if (targets?.size === 1) return targets.values().next().value;
}
const consumedKeys = new Map<string, ShortcutId | null>();
// 只给同一次 DOM 事件授权。连发和松开由已经收到按下的终端视图负责。
const forwardedHostKeys = new WeakSet<KeyboardEvent>();

export function isForwardedHostKey(event: KeyboardEvent): boolean {
  return forwardedHostKeys.has(event);
}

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

function onKeyDown(
  event: KeyboardEvent,
  desktopMatch?: ReturnType<typeof startDesktopShortcuts>["match"],
) {
  const identity = keyIdentity(event);
  if (!identity) return;
  if (event.repeat) {
    const consumed = consumedKeys.get(identity);
    if (consumed === undefined) return;
    // 归属在按下时决定。组字、焦点等变化只影响是否还能重复执行动作。
    const repeatAction =
      consumed === "next-attention" &&
      canRunShortcut(event) &&
      (desktopMatch
        ? desktopMatch(event).action
        : terminalInputScope(event) && matchWebShortcut(event, isApple)) === consumed;
    consume(event);
    if (repeatAction) runShortcut(consumed);
    return;
  }
  consumedKeys.delete(identity);
  if (!canRunShortcut(event)) return;
  const desktop = desktopMatch?.(event);
  const terminal = terminalInputScope(event);
  const id = desktop ? desktop.action : terminal && matchWebShortcut(event, isApple);
  if (!id || !runShortcut(id)) {
    if (desktop?.forwardSidebar && terminal) forwardedHostKeys.add(event);
    return;
  }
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

function executeShortcut(id: ShortcutId): "executed" | "unavailable" | "failed" {
  const target = shortcutTarget(id);
  if (!target?.available) return "unavailable";
  try {
    return target.run() === false ? "unavailable" : "executed";
  } catch {
    toast.error("无法确认快捷键操作结果。");
    return "failed";
  }
}

/** 已进入动作即保留本次消费，失败时不再把原始按键送进终端。 */
export function runShortcut(id: ShortcutId): boolean {
  return executeShortcut(id) !== "unavailable";
}

function terminalIsComposing() {
  const active = document.activeElement?.closest("[data-terminal-input-active]");
  return active !== null && active !== undefined && (terminalCompositions.get(active)?.() ?? false);
}

/** 开始收快捷键；返回停止函数（测试用）。整个页面只调一次。 */
export function startShortcuts(
  desktop: Pick<DesktopWorkbench, "shortcuts"> | undefined,
): () => void {
  const native =
    desktop &&
    startDesktopShortcuts(desktop.shortcuts, {
      available: (id) => shortcutTarget(id)?.available ?? false,
      run: executeShortcut,
      isComposing: terminalIsComposing,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => void listeners.delete(listener);
      },
      sidebarCollapsed: () => shortcutTarget("toggle-sidebar")?.sidebarCollapsed ?? false,
      layoutChanged: (confirmed) => {
        layoutConfirmed = confirmed;
        for (const listener of layoutListeners) listener();
      },
    });
  const keydown = (event: KeyboardEvent) => onKeyDown(event, native?.match);
  window.addEventListener("keydown", keydown, true);
  window.addEventListener("keyup", onKeyUp, true);
  window.addEventListener("blur", resetConsumedKeys);
  return () => {
    native?.stop();
    window.removeEventListener("keydown", keydown, true);
    window.removeEventListener("keyup", onKeyUp, true);
    window.removeEventListener("blur", resetConsumedKeys);
    resetConsumedKeys();
  };
}

/** 只有当前唯一可用的目标执行动作。 */
export function useShortcut(
  id: ShortcutId,
  handler: () => void | false,
  {
    available = true,
    sidebarCollapsed = false,
    target,
  }: {
    available?: boolean;
    sidebarCollapsed?: boolean;
    target?: string;
  } = {},
): void {
  const run = useEffectEvent(handler);
  useLayoutEffect(
    () => register(id, { run: () => run(), available, sidebarCollapsed, target }),
    [id, available, sidebarCollapsed, target],
  );
}

/** 这个快捷键此刻有没有可用目标。 */
export function useShortcutHandled(id: ShortcutId): boolean {
  return useSyncExternalStore(subscribe, () => shortcutTarget(id)?.available ?? false);
}

function subscribeLayout(listener: () => void) {
  layoutListeners.add(listener);
  return () => {
    layoutListeners.delete(listener);
  };
}

export function useDesktopShortcutHint(id: ShortcutId): string {
  const confirmed = useSyncExternalStore(subscribeLayout, () => layoutConfirmed.has(id));
  return desktopShortcutHint(id, desktopPlatform(navigator.userAgent), confirmed);
}

/** 界面提示里的平台默认。侧栏使用实时布局提示。 */
export function shortcutHint(id: ShortcutId, desktop = true): string {
  if (!desktop && !shortcutActive(id, false)) return "";
  return desktopShortcutLabel(id, desktopPlatform(navigator.userAgent));
}
