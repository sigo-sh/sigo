import {
  DESKTOP_MENU_ACTIONS,
  desktopLayoutCharacter,
  desktopShortcutLayoutConfirmed,
  resolveDesktopShortcut,
  type DesktopMenuAction,
  type DesktopPlatform,
  type ShortcutId,
} from "@sigo/keymap";
import {
  desktopShortcutCommandSchema,
  type DesktopShortcutSnapshot,
} from "@sigo/keymap/desktop-contract";

import type { DesktopWorkbench } from "../desktop/desktop-workbench.ts";

export function desktopPlatform(userAgent: string): DesktopPlatform {
  if (/Macintosh/.test(userAgent)) return "macos";
  return /Windows/.test(userAgent) ? "windows" : "linux";
}

function keyboardLayoutSource() {
  const keyboard: unknown = Reflect.get(navigator, "keyboard");
  if (
    !keyboard ||
    typeof keyboard !== "object" ||
    !("getLayoutMap" in keyboard) ||
    typeof keyboard.getLayoutMap !== "function"
  )
    return undefined;
  const read = keyboard.getLayoutMap;
  return {
    changes: keyboard instanceof EventTarget ? keyboard : undefined,
    async read(): Promise<ReadonlyMap<string, string> | undefined> {
      const map: unknown = await Reflect.apply(read, keyboard, []);
      if (
        !map ||
        typeof map !== "object" ||
        !("entries" in map) ||
        typeof map.entries !== "function"
      )
        return;
      const entries: unknown = Array.from(Reflect.apply(map.entries, map, []));
      if (!Array.isArray(entries) || entries.length > 256) return;
      const layout = new Map<string, string>();
      for (const entry of entries) {
        if (!Array.isArray(entry) || typeof entry[0] !== "string" || typeof entry[1] !== "string")
          return;
        layout.set(entry[0], entry[1]);
      }
      return layout;
    },
  };
}

type Scope = DesktopShortcutSnapshot["scope"];

function focusedScope(element: Element | null): Scope {
  if (!document.hasFocus() || document.hidden) return "outside";
  if (element?.closest("[role=dialog], [role=menu], [role=alertdialog], [inert], [hidden]"))
    return "local";
  if (element?.closest("[data-terminal-input-active]")) return "terminal";
  if (
    element?.closest(
      "input, textarea, select, [contenteditable]:not([contenteditable=false]), [role=textbox]",
    )
  )
    return "local";
  return "workbench";
}

function semanticCharacter(layout: ReadonlyMap<string, string> | undefined, event: KeyboardEvent) {
  const mapped = layout?.get(event.code);
  const base = mapped === undefined ? undefined : desktopLayoutCharacter(mapped);
  const delivered = desktopLayoutCharacter(event.key);
  // Chromium 的候选映射可能来自另一个 Latin 输入源，字母必须同时得到本次事件确认。
  if (base === undefined || delivered === undefined) return undefined;
  if (/^\p{Letter}$/u.test(base) || /^\p{Letter}$/u.test(delivered))
    return base === delivered ? base : undefined;
  return event.shiftKey ? delivered : base === delivered ? base : undefined;
}

interface ShortcutActions {
  available(id: DesktopMenuAction): boolean;
  run(id: ShortcutId): "executed" | "unavailable" | "failed";
  isComposing(): boolean;
  subscribe(listener: () => void): () => void;
  sidebarCollapsed(): boolean;
  layoutChanged(confirmed: ReadonlySet<ShortcutId>): void;
}

export function startDesktopShortcuts(
  host: DesktopWorkbench["shortcuts"],
  actions: ShortcutActions,
) {
  const platform = desktopPlatform(navigator.userAgent);
  const source = keyboardLayoutSource();
  const documentId = crypto.randomUUID();
  let layout: ReadonlyMap<string, string> | undefined;
  let confirmed: ReadonlySet<ShortcutId> = new Set();
  let request = 0;
  let layoutRequest = 0;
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
    const scope = focusedScope(element);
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
    const next = {
      document: documentId,
      generation: ++generation,
      scope,
      available,
      sidebarCollapsed,
      confirmed: DESKTOP_MENU_ACTIONS.map(({ id }) => id).filter((id) => confirmed.has(id)),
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
    actions.layoutChanged(confirmed);
    targetsChanged();
  }

  function refreshLayout(invalidate: boolean) {
    const reading = ++layoutRequest;
    if (invalidate) updateLayout(undefined);
    void source?.read().then(
      (next) => {
        if (!disposed && reading === layoutRequest) updateLayout(next);
      },
      () => {
        // API 拒绝时，字符键放行，按钮与菜单继续可用。
        if (!disposed && reading === layoutRequest) updateLayout(undefined);
      },
    );
  }

  const layoutChanged = () => refreshLayout(true);
  const onFocus = () => {
    publish();
    layoutChanged();
  };
  // Keyboard 支持监听事件也可能不发 layoutchange，仅在工作台位于前台时定期读回。
  const pollLayout = source
    ? window.setInterval(() => {
        if (document.hasFocus() && !document.hidden) refreshLayout(false);
      }, 1000)
    : undefined;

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
  source?.changes?.addEventListener("layoutchange", layoutChanged);
  layoutChanged();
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
      const character = semanticCharacter(layout, event);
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
      const available = current.available.filter(
        (id) =>
          (id !== "toggle-sidebar" || refutedSidebarLayout !== layoutSignature) &&
          // macOS 编辑菜单由系统交付 copy/paste；其他平台的终端组合只在输入区触发。
          ((id !== "copy" && id !== "paste") ||
            (platform !== "macos" && current.scope === "terminal")),
      );
      return {
        action: resolveDesktopShortcut({ ...press, character }, platform, available),
        forwardSidebar:
          platform === "macos" &&
          current.scope === "terminal" &&
          !!sidebarChord &&
          delivered !== undefined &&
          // 候选键位与别的 Latin 字母冲突时，把实际的宿主组合留给系统。
          (delivered === "b" ||
            (mapped === "b" &&
              /^\p{Letter}$/u.test(delivered) &&
              !/^\p{Script=Latin}$/u.test(delivered))),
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
      source?.changes?.removeEventListener("layoutchange", layoutChanged);
      window.clearInterval(pollLayout);
    },
  };
}
