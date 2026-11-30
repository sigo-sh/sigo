import type { ShortcutId } from "./index.ts";
import type { TerminalFocusKey } from "./terminal-focus.ts";

type WebKey = TerminalFocusKey & { readonly code: string };

export function matchWebShortcut(event: WebKey, apple: boolean): ShortcutId | undefined {
  if (event.altKey || event.metaKey !== apple || event.ctrlKey === apple) return undefined;
  if (apple) {
    if (event.code === "KeyD") return event.shiftKey ? "split-down" : "split-right";
    if (event.code === "KeyJ" && !event.shiftKey) return "next-attention";
  } else if (event.shiftKey) {
    if (event.code === "KeyO") return "split-right";
    if (event.code === "KeyE") return "split-down";
  }
  return undefined;
}

/** 浏览器收到这些组合时，页面不拦截，也不把它们交给 PTY。 */
export function isWebHostKey(event: WebKey, apple: boolean): boolean {
  const { key, code, ctrlKey, altKey, metaKey, shiftKey } = event;
  if (ctrlKey && !altKey && !metaKey && ["Tab", "PageUp", "PageDown"].includes(key)) return true;
  if (!ctrlKey && !altKey && !metaKey && !shiftKey && ["F11", "F12"].includes(key)) return true;
  if (!apple && altKey && !ctrlKey && !metaKey && ["F4", "ArrowLeft", "ArrowRight"].includes(key))
    return true;
  if (apple ? !metaKey || ctrlKey : !ctrlKey || metaKey) return false;
  if (apple && altKey) return ["KeyI", "KeyJ", "KeyC", "ArrowLeft", "ArrowRight"].includes(code);
  if (altKey) return false;
  if (!apple && shiftKey && ["KeyI", "KeyJ", "KeyK", "KeyC"].includes(code)) return true;
  return (
    /^(?:Digit[0-9]|(?:Numpad)?(?:Add|Subtract|Equal|Minus)|Key[KLNPTW]|Bracket(?:Left|Right))$/.test(
      code,
    ) ||
    key === "+" ||
    key === "-" ||
    key === "="
  );
}
