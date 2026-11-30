import {
  isShortcutId,
  matchShortcut,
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

/** Web 上不接、照常交给浏览器的快捷键。 */
const BROWSER_RESERVED: ReadonlySet<ShortcutId> = new Set([
  "settings",
  "close-pane",
  // ⌘T 是浏览器「新标签页」，页面拦不住；Web 上新建终端走标签栏 `+` 和 ⌘K。
  "new-terminal",
]);

/** 这个快捷键在当前端是否生效（Web 上浏览器保留的键不生效，菜单里也不写键位）；`desktop` 为是否在桌面壳。 */
export function shortcutActive(id: ShortcutId, desktop: boolean): boolean {
  return desktop || !BROWSER_RESERVED.has(id);
}

const handlers = new Map<ShortcutId, () => void | false>();
const consumedKeys = new Map<string, ShortcutId>();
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

function onKeyDown(event: KeyboardEvent) {
  if (!event.repeat) consumedKeys.delete(event.code);
  if (event.defaultPrevented || !event.cancelable) return;
  const protectedInput =
    event.isComposing ||
    event.keyCode === 229 ||
    event.getModifierState("AltGraph") ||
    (event.ctrlKey && event.altKey && Array.from(event.key).length === 1);
  if (protectedInput) return;

  const id = matchShortcut(event, isApple);
  if (event.repeat) {
    const consumed = consumedKeys.get(event.code);
    if (!consumed) return;
    // 保留同一次按键的归属。只有导航在原组合仍有效时可以重复执行。
    consume(event);
    if (id === "next-attention" && consumed === id) runShortcut(id);
    return;
  }
  if (!id || !shortcutActive(id, false) || !runShortcut(id)) return;
  consumedKeys.set(event.code, id);
  consume(event);
}

function onKeyUp(event: KeyboardEvent) {
  if (consumedKeys.delete(event.code)) consume(event);
}

/** 从按键或面板执行动作；无处理器或目标不可用时返回 false。 */
export function runShortcut(id: ShortcutId): boolean {
  const handler = handlers.get(id);
  return handler !== undefined && handler() !== false;
}

/** 开始收快捷键；返回停止函数（测试用）。整个页面只调一次。 */
export function startShortcuts(desktop: DesktopWorkbench | undefined): () => void {
  if (desktop) {
    return desktop.onShortcut((id) => {
      if (isShortcutId(id)) runShortcut(id);
    });
  }
  window.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("keyup", onKeyUp, true);
  return () => {
    window.removeEventListener("keydown", onKeyDown, true);
    window.removeEventListener("keyup", onKeyUp, true);
    consumedKeys.clear();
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
export function shortcutHint(id: ShortcutId): string {
  return shortcutLabel(shortcutById(id), isApple);
}
