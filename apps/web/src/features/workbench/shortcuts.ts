import {
  desktopPageZoomAction,
  explicitlyPassesShortcut,
  isAppleKeyboard,
  isHardProtectedShortcut,
  isNavigationShortcut,
  isTerminalEditShortcut,
  isTerminalViewShortcut,
  matchEffectiveShortcut,
  matchesTerminalEntry,
  resolveDesktopShortcut,
  TERMINAL_EDIT_SHORTCUTS,
  type ShortcutId,
} from "@sigo/keymap";
import type { DesktopPageZoom } from "@sigo/keymap/desktop-contract";
import { use, useLayoutEffect, useEffectEvent, useSyncExternalStore } from "react";

import { toast } from "../../ui/index.ts";
import type { DesktopWorkbench } from "../desktop/desktop-workbench.ts";
import {
  readShortcutOverrides,
  readTerminalExit,
  subscribeKeyboardPreferences,
} from "../settings/terminal-keyboard-preferences.ts";
import { startDesktopShortcuts } from "./desktop-shortcuts.ts";
import { getKeyboardLayout, subscribeKeyboardLayout } from "./keyboard-layout.ts";
import {
  createShortcutConfiguration,
  type ShortcutConfiguration,
} from "./shortcut-configuration.ts";
import {
  confirmOptionLayoutKey,
  confirmedOptionKey,
  observeOptionSide,
  optionModeForInput,
  resetOptionLayout,
} from "./terminal-option-keys.ts";
import { WindowSceneRole } from "./window-scene.ts";

export const isApple = isAppleKeyboard(navigator.userAgent);

interface RegisteredShortcut {
  run(): void | false;
  available: boolean;
  availableNow: (() => boolean) | undefined;
  sidebarCollapsed: boolean;
  target: string | undefined;
  targetLabel?: string | undefined;
  unavailableReason?: string | undefined;
}

const handlers = new Map<ShortcutId, Set<RegisteredShortcut>>();
let layoutConfirmed: ReadonlySet<ShortcutId> = new Set();
let layout: ReadonlyMap<string, string> | undefined;
let desktopBindings = false;
const bindingListeners = new Set<() => void>();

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
const pageZoomKey = Symbol();
let nativePasteGesture: { target: EventTarget; identity: string } | undefined;
const consumedKeys = new Map<string, ShortcutId | typeof pageZoomKey | null>();
// 只给同一次 DOM 事件授权。连发和松开由已经收到按下的终端视图负责。
const forwardedHostKeys = new WeakSet<KeyboardEvent>();
const editingKeys = new WeakMap<KeyboardEvent, (typeof TERMINAL_EDIT_SHORTCUTS)[number]>();

export function isForwardedHostKey(event: KeyboardEvent): boolean {
  return forwardedHostKeys.has(event);
}

export const terminalKeyPolicy = {
  legacyEdit: (event: KeyboardEvent) => editingKeys.get(event),
  optionMode: () => optionModeForInput(desktopBindings ? "desktop" : "web"),
  optionKey: confirmedOptionKey,
  optionSideObserved: (side: "left" | "right") =>
    observeOptionSide(desktopBindings ? "desktop" : "web", side),
};

interface TerminalKeyboardState {
  isComposing(): boolean;
  hasFocus?: () => boolean;
}

const terminalCompositions = new WeakMap<EventTarget, TerminalKeyboardState>();
// 处理器挂上或卸下时通知订阅者：⌘K 里的同名动作只在有处理器时列出（例如单个终端页没有窗格区）。
const listeners = new Set<() => void>();

let actionTargets: ReadonlyMap<ShortcutId, RegisteredShortcut> = new Map();
let configuration = createShortcutConfiguration(false, [], []);
/** 生成当前绑定时用的动作集合（逗号拼接，比较用）。 */
let boundActions = "";
let bindingsQueued = false;

function computeBindings() {
  const host = desktopBindings ? "desktop" : "web";
  boundActions = actionKeys();
  configuration = createShortcutConfiguration(
    desktopBindings,
    actionTargets.keys(),
    readShortcutOverrides(host),
    layout,
    layoutConfirmed,
    readTerminalExit(host),
  );
}

function refreshBindings() {
  computeBindings();
  for (const listener of bindingListeners) listener();
}

function changed() {
  actionTargets = new Map(
    Array.from(handlers.keys()).flatMap((id) => {
      const target = shortcutTarget(id);
      return target ? [[id, target]] : [];
    }),
  );
  // 绑定只取决于「哪些动作有目标」。点击切换时工作区一批快捷键换目标（先注销再注册），动作集合中途反复变又
  // 变回来：攒到这一批提交之后的微任务里算一次（SIGO-298：逐个重算占点击任务约 2 ms）。读配置的入口先补算。
  if (!bindingsQueued && actionKeys() !== boundActions) {
    bindingsQueued = true;
    queueMicrotask(() => {
      bindingsQueued = false;
      if (actionKeys() !== boundActions) computeBindings();
      for (const listener of bindingListeners) listener();
    });
  }
  for (const listener of listeners) listener();
}

function actionKeys() {
  return Array.from(actionTargets.keys()).join(",");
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
export function registerTerminalComposition(
  viewport: HTMLElement,
  isComposing: () => boolean,
  hasFocus?: () => boolean,
) {
  terminalCompositions.set(viewport, {
    isComposing,
    ...(hasFocus && { hasFocus }),
  });
  return () => {
    terminalCompositions.delete(viewport);
  };
}

export function isComposingKey(event: KeyboardEvent): boolean {
  return event.isComposing || event.keyCode === 229;
}

export function canRunShortcut(event: KeyboardEvent): boolean {
  return (
    !event.defaultPrevented &&
    event.cancelable &&
    !isComposingKey(event) &&
    !event.composedPath().some((target) => terminalCompositions.get(target)?.isComposing()) &&
    !isHardProtectedShortcut({
      ...shortcutPress(event),
      altGraph: event.getModifierState("AltGraph"),
    })
  );
}

function keyIdentity(event: KeyboardEvent): string | undefined {
  if (event.code && event.code !== "Unidentified") return event.code;
  if (event.key === "Enter") return event.location === 3 ? "NumpadEnter" : "Enter";
  if (/^(?:Escape|Arrow(?:Up|Down|Left|Right)|F\d{1,2})$/.test(event.key)) return event.key;
  return undefined;
}

/** 保留首次按下的原生行为，例如 Enter 激活按钮，后续连发和松开仍由当前控件拥有。 */
export function retainFocusKey(event: KeyboardEvent): boolean {
  const identity = keyIdentity(event);
  if (!identity || event.repeat || !canRunShortcut(event)) return false;
  consumedKeys.set(identity, null);
  return true;
}

/** 视口焦点动作由视口匹配，按下后的归属仍随整个窗口。 */
export function consumeFocusKey(event: KeyboardEvent): boolean {
  if (!retainFocusKey(event)) return false;
  consume(event);
  return true;
}

function onKeyDown(
  event: KeyboardEvent,
  desktopMatch: ReturnType<typeof startDesktopShortcuts>["match"] | undefined,
  zoom: DesktopWorkbench["shortcuts"]["zoom"],
) {
  nativePasteGesture = undefined;
  const target = event.target;
  if (
    target instanceof HTMLElement &&
    target === document.activeElement &&
    target.isConnected &&
    target.hasAttribute("data-shortcut-diagnostic-active") &&
    target.closest("[hidden], [inert]") === null &&
    document.hasFocus() &&
    !document.hidden
  )
    return;
  const identity = keyIdentity(event);
  if (!identity) return;
  const terminal = terminalInputScope(event);
  const terminalViewport =
    terminal || (event.target instanceof Element && isTerminalOutput(event.target));
  if (event.repeat) {
    const consumed = consumedKeys.get(identity);
    if (consumed === undefined) return;
    if (consumed === pageZoomKey) {
      if (!terminalViewport && zoom && canRunShortcut(event)) dispatchPageZoom(event, zoom);
      consume(event);
      return;
    }
    // 归属在按下时决定。组字、焦点等变化只影响是否还能重复执行动作。
    const repeatAction =
      consumed !== null &&
      (isNavigationShortcut(consumed) || isTerminalViewShortcut(consumed)) &&
      canRunShortcut(event) &&
      (desktopMatch ? desktopMatch(event).action : terminal && matchWebAction(event)) === consumed;
    consume(event);
    if (repeatAction) runShortcut(consumed);
    if (desktopMatch && consumed === "paste" && nativePasteChord(event) && target)
      nativePasteGesture = { target, identity };
    return;
  }
  consumedKeys.delete(identity);
  if (!canRunShortcut(event)) return;
  if (!terminalViewport && zoom && dispatchPageZoom(event, zoom)) {
    consumedKeys.set(identity, pageZoomKey);
    consume(event);
    return;
  }
  if (event.target && terminalCompositions.has(event.target) && matchesTerminalEntry(event)) return;
  const desktop = desktopMatch?.(event);
  if (terminal) confirmOptionLayoutKey(event, layout);
  const id = desktop
    ? (desktop.action ?? (terminal && desktopSystemPaste(event) ? "paste" : undefined))
    : terminal && matchWebAction(event);
  if (terminal && id && isTerminalEditShortcut(id)) {
    editingKeys.set(event, id);
    forwardedHostKeys.add(event);
    return;
  }
  if (!id || !runShortcut(id)) {
    if (
      terminal &&
      (desktop?.forwardSidebar ||
        (configuration.environment.platform === "macos" &&
          resolveDesktopShortcut(shortcutPress(event), "macos", TERMINAL_EDIT_SHORTCUTS)) ||
        (!desktop &&
          explicitlyPassesShortcut(
            configuration.effective,
            configuration.environment,
            shortcutPress(event),
          )))
    )
      forwardedHostKeys.add(event);
    return;
  }
  consumedKeys.set(identity, id);
  if (desktop && terminal && target && id === "paste" && nativePasteChord(event))
    nativePasteGesture = { target, identity };
  consume(event);
}

/** Electron 的终端输入区直接使用原生剪贴板，其余编辑区保留系统粘贴。 */
function desktopSystemPaste(event: KeyboardEvent) {
  return (
    configuration.environment.platform === "macos" &&
    event.metaKey &&
    !event.ctrlKey &&
    !event.altKey &&
    !event.shiftKey &&
    event.key.toLowerCase() === "v"
  );
}

function nativePasteChord(event: KeyboardEvent) {
  if (desktopSystemPaste(event)) return true;
  return (
    configuration.environment.platform !== "macos" &&
    event.ctrlKey &&
    !event.altKey &&
    !event.metaKey &&
    event.key.toLowerCase() === "v"
  );
}

function shortcutPress(event: KeyboardEvent) {
  return {
    key: event.key,
    code: event.code,
    ctrlKey: event.ctrlKey,
    altKey: event.altKey,
    metaKey: event.metaKey,
    shiftKey: event.shiftKey,
  };
}

function matchWebAction(event: KeyboardEvent) {
  return matchEffectiveShortcut(
    configuration.effective,
    configuration.environment,
    "terminal",
    shortcutPress(event),
    (id) => isTerminalEditShortcut(id) || shortcutAvailableNow(id),
  );
}

function terminalInputScope(event: KeyboardEvent): boolean {
  const target = event.target;
  return (
    target instanceof HTMLElement && target === document.activeElement && isTerminalInput(target)
  );
}

function terminalKeyboardState(element: Element | null): TerminalKeyboardState | undefined {
  for (let parent = element; parent; parent = parent.parentElement) {
    const state = terminalCompositions.get(parent);
    if (state) return state;
  }
}

function isTerminalInput(element: Element | null): boolean {
  if (!element || element.closest("[inert], [hidden]")) return false;
  return (
    terminalKeyboardState(element)?.hasFocus?.() ??
    element.closest("[data-terminal-input-active]") !== null
  );
}

function isTerminalOutput(element: Element): boolean {
  return (
    element === document.activeElement &&
    terminalCompositions.get(element)?.hasFocus !== undefined &&
    element.closest("[inert], [hidden]") === null
  );
}

function dispatchPageZoom(
  event: KeyboardEvent,
  zoom: (action: DesktopPageZoom) => Promise<void>,
): boolean {
  const action = desktopPageZoomAction(event, isApple);
  if (!action) return false;
  void zoom(action).catch(() => toast.error("Could not adjust page zoom."));
  return true;
}

function onKeyUp(event: KeyboardEvent) {
  const identity = keyIdentity(event);
  if (nativePasteGesture?.identity === identity) nativePasteGesture = undefined;
  if (identity && consumedKeys.delete(identity)) consume(event);
}

/** 只消费同一原生粘贴手势在同一输入目标随后产生的一次 paste。 */
export function consumeNativePaste(event: Event): boolean {
  if (!nativePasteGesture || nativePasteGesture.target !== event.target) return false;
  nativePasteGesture = undefined;
  return true;
}

function resetConsumedKeys() {
  nativePasteGesture = undefined;
  consumedKeys.clear();
}

function executeShortcut(id: ShortcutId): "executed" | "unavailable" | "failed" {
  const target = shortcutTarget(id);
  if (!target) return "unavailable";
  try {
    if (!(target.availableNow?.() ?? target.available)) return "unavailable";
    return target.run() === false ? "unavailable" : "executed";
  } catch {
    toast.error("Could not confirm shortcut action result.");
    return "failed";
  }
}

export function shortcutAvailableNow(id: ShortcutId): boolean {
  const target = shortcutTarget(id);
  return target ? (target.availableNow?.() ?? target.available) : false;
}

/** 已进入动作即保留本次消费，失败时不再把原始按键送进终端。 */
export function runShortcut(id: ShortcutId): boolean {
  return executeShortcut(id) !== "unavailable";
}

/** 面板退场后执行的动作必须仍指向选择时的业务目标。 */
export function captureTargetedShortcut(id: ShortcutId): (() => boolean) | undefined {
  const registration = shortcutTarget(id);
  if (!registration?.available || registration.target === undefined) return;
  const target = registration.target;
  return () => shortcutTarget(id)?.target === target && runShortcut(id);
}

export function isShortcutTarget(id: ShortcutId, target: string): boolean {
  return shortcutTarget(id)?.target === target;
}

function terminalIsComposing() {
  return terminalKeyboardState(document.activeElement)?.isComposing() ?? false;
}

/** 开始收快捷键；返回停止函数（测试用）。整个页面只调一次。 */
export function startShortcuts(
  desktop: Pick<DesktopWorkbench, "shortcuts"> | undefined,
): () => void {
  desktopBindings = desktop !== undefined;
  refreshBindings();
  const stopPreferences = subscribeKeyboardPreferences(() => {
    refreshBindings();
    for (const listener of listeners) listener();
  });
  const stopWebLayout = desktop
    ? undefined
    : subscribeKeyboardLayout(() => {
        const next = getKeyboardLayout();
        if (
          next === layout ||
          (next &&
            layout?.size === next.size &&
            Array.from(next).every(([code, key]) => layout?.get(code) === key))
        )
          return;
        layout = next;
        resetOptionLayout();
        refreshBindings();
      });
  const native =
    desktop &&
    startDesktopShortcuts(desktop.shortcuts, {
      available: (id) => shortcutTarget(id)?.available ?? false,
      isTerminalInput,
      isTerminalOutput,
      match: (press, scope, palette, viewportOnly) =>
        matchEffectiveShortcut(
          configuration.effective,
          configuration.environment,
          scope,
          press,
          (id) =>
            (!viewportOnly || isTerminalViewShortcut(id)) &&
            (!palette || id === "command-palette") &&
            (isTerminalEditShortcut(id) ? scope === "terminal" : shortcutAvailableNow(id)),
        ),
      passes: (press) =>
        explicitlyPassesShortcut(configuration.effective, configuration.environment, press) ||
        // Meta 默认不交给 PTY。已识别的字号和回看组合无可执行动作时仍保留原键。
        (configuration.environment.platform === "macos" &&
          press.metaKey &&
          matchEffectiveShortcut(
            configuration.effective,
            configuration.environment,
            "terminal",
            press,
            isTerminalViewShortcut,
          ) !== undefined),
      labels: (id) => configuration.labels(id),
      run: executeShortcut,
      isComposing: terminalIsComposing,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => void listeners.delete(listener);
      },
      sidebarCollapsed: () => shortcutTarget("toggle-sidebar")?.sidebarCollapsed ?? false,
      layoutChanged: (confirmed, next) => {
        if (layout !== next) resetOptionLayout();
        layoutConfirmed = confirmed;
        layout = next;
        refreshBindings();
      },
    });
  const keydown = (event: KeyboardEvent) =>
    onKeyDown(event, native?.match, desktop?.shortcuts.zoom);
  window.addEventListener("keydown", keydown, true);
  window.addEventListener("keyup", onKeyUp, true);
  window.addEventListener("blur", resetConsumedKeys);
  return () => {
    stopWebLayout?.();
    native?.stop();
    stopPreferences();
    layoutConfirmed = new Set();
    layout = undefined;
    resetOptionLayout();
    desktopBindings = false;
    refreshBindings();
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
    availableNow,
    registered = true,
    sidebarCollapsed = false,
    target,
    targetLabel,
    unavailableReason,
  }: {
    available?: boolean;
    availableNow?: () => boolean;
    registered?: boolean;
    sidebarCollapsed?: boolean;
    target?: string;
    targetLabel?: string;
    unavailableReason?: string;
  } = {},
): void {
  const run = useEffectEvent(handler);
  const role = use(WindowSceneRole);
  const checkAvailability = useEffectEvent(() => availableNow?.() ?? available);
  const checksAvailability = availableNow !== undefined;
  useLayoutEffect(
    () =>
      registered && role === "active"
        ? register(id, {
            run: () => run(),
            available,
            availableNow: checksAvailability ? () => checkAvailability() : undefined,
            sidebarCollapsed,
            target,
            targetLabel,
            unavailableReason,
          })
        : undefined,
    [
      id,
      available,
      checksAvailability,
      registered,
      role,
      sidebarCollapsed,
      target,
      targetLabel,
      unavailableReason,
    ],
  );
}

export function useShortcutTargets() {
  return useSyncExternalStore(subscribe, () => actionTargets);
}

function subscribeBindings(listener: () => void) {
  bindingListeners.add(listener);
  return () => {
    bindingListeners.delete(listener);
  };
}

export function readShortcutConfiguration() {
  // 还没到微任务时读：先按当前动作集合补算（不通知，通知留给微任务）。
  if (bindingsQueued && actionKeys() !== boundActions) computeBindings();
  return configuration;
}

export function useShortcutConfiguration() {
  return useSyncExternalStore(subscribeBindings, readShortcutConfiguration);
}

/** 每份配置各算一次主提示：订阅提示的组件很多（每个窗格、每个分组标题），快照读取不重复过滤绑定。 */
const hints = new WeakMap<ShortcutConfiguration, Map<ShortcutId, string>>();

function readShortcutHint(id: ShortcutId): string {
  const current = readShortcutConfiguration();
  let byId = hints.get(current);
  if (!byId) {
    byId = new Map();
    hints.set(current, byId);
  }
  let hint = byId.get(id);
  if (hint === undefined) {
    hint = current.labels(id)[0] ?? "";
    byId.set(id, hint);
  }
  return hint;
}

/**
 * 菜单与工具栏用同一有效主绑定；一览同时展示别名。只订阅这一条提示的字符串（SIGO-296）：点击切 Space 时动作集合
 * 变化会重算整份配置，提示没变的组件不跟着重渲染。
 */
export function useShortcutHint(id: ShortcutId, _desktop?: boolean): string {
  return useSyncExternalStore(subscribeBindings, () => readShortcutHint(id));
}
