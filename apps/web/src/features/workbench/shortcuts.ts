import {
  isShortcutId,
  matchShortcut,
  shortcutById,
  shortcutLabel,
  type ShortcutId,
} from "@sigo/keymap";
import { use, useEffect, useEffectEvent, useSyncExternalStore } from "react";

import type { DesktopWorkbench } from "../desktop/desktop-workbench.ts";
import { WindowSceneRole } from "./window-scene.ts";

// 统一键位层的工作台一侧：快捷键只在 @sigo/keymap 登记，这里只负责收键和分发。
// 桌面由主进程在页面之前截获并发来 id；Web 在 window 的 capture 阶段匹配，赶在终端之前拦下。
// 登记过的组合一律拦下（处理器还没接上的也一样，键位先占住）；没登记的按键不碰，照常进终端。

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

const handlers = new Map<ShortcutId, () => void>();
// 处理器挂上或卸下时通知订阅者：⌘K 里的同名动作只在有处理器时列出（例如单个终端页没有窗格区）。
const listeners = new Set<() => void>();

function changed() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function dispatch(id: ShortcutId) {
  handlers.get(id)?.();
}

function onKeyDown(event: KeyboardEvent) {
  const id = matchShortcut(event, isApple);
  if (!id) return;
  // Web 只有齿轮入口设置；⌘, 留给浏览器（Web 没有「通用」设置，桌面才接这个键）。
  // ⌘W 也留给浏览器关页面（页面拦不住，拦下也会和用户预期冲突）；Web 上关窗格、关标签走菜单和中键。
  // 只有浏览器壳才挂 keydown（桌面键位由主进程截获）。
  if (!shortcutActive(id, false)) return;
  event.preventDefault();
  event.stopPropagation();
  dispatch(id);
}

/** 不经按键直接执行一个快捷键的动作（⌘K 面板里的同名动作）；没有接上处理器时什么也不做。 */
export function runShortcut(id: ShortcutId): boolean {
  const handler = handlers.get(id);
  handler?.();
  return Boolean(handler);
}

/** 开始收快捷键；返回停止函数（测试用）。整个页面只调一次。 */
export function startShortcuts(desktop: DesktopWorkbench | undefined): () => void {
  if (desktop) {
    return desktop.onShortcut((id) => {
      if (isShortcutId(id)) dispatch(id);
    });
  }
  window.addEventListener("keydown", onKeyDown, true);
  return () => window.removeEventListener("keydown", onKeyDown, true);
}

/** 给登记过的快捷键接上处理器；同一个快捷键同时只有一个处理器，后挂上的生效。 */
export function useShortcut(id: ShortcutId, handler: () => void): void {
  const run = useEffectEvent(handler);
  const role = use(WindowSceneRole);
  useEffect(() => {
    if (role !== "active") return;
    const current = () => run();
    const had = handlers.has(id);
    handlers.set(id, current);
    if (!had) changed();
    return () => {
      if (handlers.get(id) !== current) return;
      handlers.delete(id);
      changed();
    };
  }, [id, role]);
}

/** 这个快捷键此刻有没有接上处理器；处理器挂上、卸下时重新渲染。 */
export function useShortcutHandled(id: ShortcutId): boolean {
  return useSyncExternalStore(subscribe, () => handlers.has(id));
}

/** 界面提示里的键位文字（⌘J / Ctrl+Shift+J）。 */
export function shortcutHint(id: ShortcutId): string {
  return shortcutLabel(shortcutById(id), isApple);
}
