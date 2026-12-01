import { desktopLayoutCharacter, type DesktopPlatform } from "@sigo/keymap";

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

type Layout = ReadonlyMap<string, string> | undefined;
let current: Layout;
let pending = false;
let stopWatching: (() => void) | undefined;
const listeners = new Set<() => void>();

export function getKeyboardLayout(): Layout {
  return current;
}

export function isKeyboardLayoutPending(): boolean {
  return pending;
}

/** 页面只保有一份布局监听；最后一个订阅者离开时清理。 */
export function subscribeKeyboardLayout(listener: () => void): () => void {
  listeners.add(listener);
  if (!stopWatching) {
    const source = keyboardLayoutSource();
    let disposed = false;
    let request = 0;
    const publish = (next: Layout) => {
      current = next;
      for (const callback of listeners) callback();
    };
    const refresh = (invalidate: boolean) => {
      const generation = ++request;
      pending = source !== undefined;
      if (invalidate) publish(undefined);
      void source?.read().then(
        (next) => {
          if (!disposed && request === generation) {
            pending = false;
            publish(next);
          }
        },
        () => {
          if (!disposed && request === generation) {
            pending = false;
            publish(undefined);
          }
        },
      );
    };
    const changed = () => refresh(true);
    const timer = source
      ? window.setInterval(() => {
          if (document.hasFocus() && !document.hidden) refresh(false);
        }, 1000)
      : undefined;
    source?.changes?.addEventListener("layoutchange", changed);
    window.addEventListener("focus", changed);
    refresh(true);
    stopWatching = () => {
      disposed = true;
      window.clearInterval(timer);
      source?.changes?.removeEventListener("layoutchange", changed);
      window.removeEventListener("focus", changed);
      current = undefined;
      pending = false;
    };
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      stopWatching?.();
      stopWatching = undefined;
    }
  };
}

/** 用实际交付字符与当前布局确认桌面默认字符键。 */
export function semanticCharacter(
  layout: Layout,
  event: KeyboardEvent,
  platform?: DesktopPlatform,
) {
  const mapped = layout?.get(event.code);
  const base = mapped === undefined ? undefined : desktopLayoutCharacter(mapped);
  const delivered = desktopLayoutCharacter(event.key);
  if (base === undefined || delivered === undefined) return undefined;
  if (/^\p{Letter}$/u.test(base) || /^\p{Letter}$/u.test(delivered))
    return base === delivered ? base : undefined;
  if (event.shiftKey && !event.altKey) {
    if (
      platform === "macos" &&
      event.metaKey &&
      !event.ctrlKey &&
      ((base === "[" && delivered === "{") || (base === "]" && delivered === "}"))
    )
      return base;
  }
  return event.shiftKey ? delivered : base === delivered ? base : undefined;
}
