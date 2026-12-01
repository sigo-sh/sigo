import {
  DESKTOP_MENU_ACTIONS,
  desktopLayoutCharacter,
  desktopShortcutLayoutConfirmed,
  resolveDesktopShortcut,
  type DesktopMenuAction,
  type DesktopPlatform,
  type ShortcutId,
  type ShortcutPress,
} from "@sigo/keymap";
import {
  desktopShortcutCommandSchema,
  type DesktopShortcutSnapshot,
} from "@sigo/keymap/desktop-contract";

import type { DesktopWorkbench } from "../desktop/desktop-workbench.ts";
import {
  getKeyboardLayout,
  semanticCharacter,
  subscribeKeyboardLayout,
} from "./keyboard-layout.ts";

export function desktopPlatform(userAgent: string): DesktopPlatform {
  if (/Macintosh/.test(userAgent)) return "macos";
  return /Windows/.test(userAgent) ? "windows" : "linux";
}

type Scope = DesktopShortcutSnapshot["scope"];

function focusedScope(element: Element | null, isTerminalInput: boolean): Scope {
  if (!document.hasFocus() || document.hidden) return "outside";
  if (
    element?.closest(
      "[role=dialog], [role=menu], [role=alertdialog], [data-terminal-search], [inert], [hidden]",
    )
  )
    return "local";
  if (isTerminalInput) return "terminal";
  if (
    element?.closest(
      "input, textarea, select, [contenteditable]:not([contenteditable=false]), [role=textbox]",
    )
  )
    return "local";
  return "workbench";
}

function activatesFocusedControl(event: KeyboardEvent): boolean {
  return (
    !event.ctrlKey &&
    !event.altKey &&
    !event.metaKey &&
    !event.shiftKey &&
    (event.key === "Enter" || event.key === " ") &&
    event.target instanceof Element &&
    event.target.closest(
      "button, a[href], [role=button], [role=link], [role=tab], [role=separator]",
    ) !== null
  );
}

function paletteUsesKey(event: KeyboardEvent): boolean {
  if (
    /^(?:Arrow(?:Up|Down|Left|Right)|Home|End|PageUp|PageDown|Enter|Escape|Tab|Backspace|Delete)$/.test(
      event.key,
    )
  )
    return true;
  // cmdk 默认用这些 Ctrl 组合移动搜索结果。
  if (event.ctrlKey && /^[njpk]$/.test(event.key)) return true;
  if (!(event.ctrlKey || event.metaKey)) return /^\P{C}$/u.test(event.key);
  return !event.altKey && /^[acvxyz]$/i.test(event.key);
}

interface ShortcutActions {
  available(id: ShortcutId): boolean;
  isTerminalInput(element: Element | null): boolean;
  isTerminalOutput(element: Element): boolean;
  match(
    press: ShortcutPress,
    scope: "terminal" | "workbench",
    palette: boolean,
    viewportOnly?: boolean,
  ): ShortcutId | undefined;
  passes(press: ShortcutPress): boolean;
  labels(id: DesktopMenuAction): readonly string[];
  run(id: ShortcutId): "executed" | "unavailable" | "failed";
  isComposing(): boolean;
  subscribe(listener: () => void): () => void;
  sidebarCollapsed(): boolean;
  layoutChanged(
    confirmed: ReadonlySet<ShortcutId>,
    layout: ReadonlyMap<string, string> | undefined,
  ): void;
}

export function startDesktopShortcuts(
  host: DesktopWorkbench["shortcuts"],
  actions: ShortcutActions,
) {
  const platform = desktopPlatform(navigator.userAgent);
  const documentId = crypto.randomUUID();
  let layout: ReadonlyMap<string, string> | undefined;
  let confirmed: ReadonlySet<ShortcutId> = new Set();
  let request = 0;
  let layoutSignature = "";
  let refutedSidebarLayout: string | undefined;
  let generation = 0;
  let disposed = false;
  let queued = false;
  let published = 0;
  let state: DesktopShortcutSnapshot | undefined;
  let focus: Element | null;
  let page: string;

  function readState() {
    const element = document.activeElement;
    const scope = focusedScope(element, actions.isTerminalInput(element));
    const palette = element
      ?.closest("[role=dialog], [role=menu], [role=alertdialog]")
      ?.matches("[data-command-palette]");
    const available = DESKTOP_MENU_ACTIONS.map(({ id }) => id).filter(
      (id) =>
        scope !== "outside" &&
        (scope !== "local" || (id === "command-palette" && palette)) &&
        actions.available(id) &&
        (id !== "settings" || platform === "macos" || scope !== "terminal"),
    );
    const sidebarCollapsed = actions.sidebarCollapsed();
    const path = window.location.href;
    if (
      state &&
      focus === element &&
      page === path &&
      state.scope === scope &&
      state.sidebarCollapsed === sidebarCollapsed &&
      state.available.join() === available.join()
    )
      return state;
    focus = element;
    page = path;
    const next: DesktopShortcutSnapshot = {
      document: documentId,
      generation: ++generation,
      scope,
      available,
      sidebarCollapsed,
      confirmed: DESKTOP_MENU_ACTIONS.map(({ id }) => id).filter((id) => confirmed.has(id)),
      bindings: DESKTOP_MENU_ACTIONS.map(({ id }) => ({
        action: id,
        labels: [...actions.labels(id)],
      })),
    };
    state = next;
    return next;
  }

  function publish() {
    if (queued || disposed) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      if (disposed) return;
      const next = readState();
      if (published === next.generation) return;
      published = next.generation;
      // 关闭或重新载入时，Host 会拒绝上一份文档发来的 IPC。
      void host.sync(next).catch(() => undefined);
    });
  }

  function targetsChanged() {
    state = undefined;
    publish();
  }

  function updateLayout(next: ReadonlyMap<string, string> | undefined) {
    const signature = next ? JSON.stringify([...next].sort(([a], [b]) => a.localeCompare(b))) : "";
    if (signature === layoutSignature) return;
    layoutSignature = signature;
    layout = next;
    if (next?.size && refutedSidebarLayout !== signature) refutedSidebarLayout = undefined;
    updateConfirmed();
  }

  function updateConfirmed() {
    const characters = new Set(
      Array.from(layout?.values() ?? [], desktopLayoutCharacter).filter(
        (value) => value !== undefined,
      ),
    );
    confirmed = new Set(
      DESKTOP_MENU_ACTIONS.map(({ id }) => id).filter(
        (id) =>
          (id !== "toggle-sidebar" || refutedSidebarLayout !== layoutSignature) &&
          desktopShortcutLayoutConfirmed(id, platform, characters),
      ),
    );
    actions.layoutChanged(confirmed, layout);
    targetsChanged();
  }

  const stopLayout = subscribeKeyboardLayout(() => updateLayout(getKeyboardLayout()));
  const onFocus = () => publish();

  const stopActions = actions.subscribe(targetsChanged);
  const stopCommands = host.onCommand((raw) => {
    const parsed = desktopShortcutCommandSchema.safeParse(raw);
    if (!parsed.success) return;
    const command = parsed.data;
    if (command.document !== documentId || command.request <= request) return;
    request = command.request;
    const current = readState();
    const outcome =
      command.generation !== current.generation
        ? "stale"
        : !current.available.includes(command.action) || actions.isComposing()
          ? "unavailable"
          : actions.run(command.action);
    publish();
    void host.result({ ...command, outcome }).catch(() => undefined);
  });

  // 终端视口的输入标记在 DOM 焦点事件后提交，尤其不能依赖缺失的布局事件来刷新菜单。
  const scopeChanges = new MutationObserver((records) => {
    const active = document.activeElement;
    if (active && records.some(({ target }) => target.contains(active))) publish();
  });
  scopeChanges.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-terminal-input-active", "inert", "hidden"],
    subtree: true,
  });

  document.addEventListener("focusin", publish);
  document.addEventListener("focusout", publish);
  document.addEventListener("visibilitychange", publish);
  window.addEventListener("focus", onFocus);
  window.addEventListener("blur", publish);
  publish();

  return {
    match(this: void, event: KeyboardEvent) {
      const press = {
        code: event.code,
        key: event.key,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        shiftKey: event.shiftKey,
        altKey: event.altKey,
      };
      const character = semanticCharacter(layout, event, platform);
      const mapped = desktopLayoutCharacter(layout?.get(event.code) ?? "");
      const delivered = desktopLayoutCharacter(event.key);
      const sidebarChord = resolveDesktopShortcut({ ...press, character: "b" }, platform, [
        "toggle-sidebar",
      ]);
      if (sidebarChord && mapped === "b" && delivered) {
        // 只用实际按键的证据改变确认。同一张候选表的定期读回不会改变判断。
        const refuted = delivered === "b" ? undefined : layoutSignature;
        if (refuted !== refutedSidebarLayout) {
          refutedSidebarLayout = refuted;
          updateConfirmed();
        }
      }
      const current = readState();
      const palette = current.scope === "local" && current.available.includes("command-palette");
      const scope = palette ? "workbench" : current.scope;
      const bindingPress = { ...press, character };
      const output =
        scope === "workbench" &&
        !palette &&
        event.target instanceof Element &&
        actions.isTerminalOutput(event.target);
      return {
        action:
          (scope === "terminal" || scope === "workbench") &&
          !activatesFocusedControl(event) &&
          !(palette && paletteUsesKey(event))
            ? (actions.match(bindingPress, scope, palette) ??
              (output ? actions.match(bindingPress, "terminal", false, true) : undefined))
            : undefined,
        forwardSidebar:
          actions.passes(bindingPress) ||
          (platform === "macos" &&
            current.scope === "terminal" &&
            !!sidebarChord &&
            delivered !== undefined &&
            // 候选键位与别的 Latin 字母冲突时，把实际的宿主组合留给系统。
            (delivered === "b" ||
              (mapped === "b" &&
                /^\p{Letter}$/u.test(delivered) &&
                !/^\p{Script=Latin}$/u.test(delivered)))),
      };
    },
    stop() {
      disposed = true;
      stopActions();
      stopCommands();
      scopeChanges.disconnect();
      document.removeEventListener("focusin", publish);
      document.removeEventListener("focusout", publish);
      document.removeEventListener("visibilitychange", publish);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("blur", publish);
      stopLayout();
    },
  };
}
