import type { ShortcutId } from "./index.ts";
import type { TerminalFocusKey } from "./terminal-focus.ts";

type WebKey = TerminalFocusKey & { readonly code: string };

export interface WebKeyboardHost {
  readonly browser: "chromium" | "firefox" | "safari" | "other";
  readonly platform: "macos" | "linux" | "windows" | "other";
}

export function webKeyboardHost(userAgent: string): WebKeyboardHost {
  const platform = /Android|iPad|iPhone/.test(userAgent)
    ? "other"
    : /Windows/.test(userAgent)
      ? "windows"
      : /Macintosh/.test(userAgent)
        ? "macos"
        : /Linux/.test(userAgent)
          ? "linux"
          : "other";
  const browser = /Firefox\//.test(userAgent)
    ? "firefox"
    : /(?:Chrome|Chromium)\//.test(userAgent)
      ? "chromium"
      : /Safari\//.test(userAgent)
        ? "safari"
        : "other";
  return { browser, platform };
}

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
export function isWebHostKey(event: WebKey, apple: boolean, host?: WebKeyboardHost): boolean {
  const { key, code, ctrlKey, altKey, metaKey, shiftKey } = event;
  const browser = host?.browser;
  const pc = host?.platform === "windows" || host?.platform === "linux";
  if (ctrlKey && !altKey && !metaKey) {
    if (key === "Tab") return true;
    if (
      ["PageUp", "PageDown"].includes(key) &&
      (!apple || (browser === "firefox" && !shiftKey) || (browser === "chromium" && shiftKey))
    )
      return true;
    if (!shiftKey) {
      if (browser === "chromium" && key === "F5" && (pc || host?.platform === "macos")) return true;
      if (pc && (browser === "chromium" || browser === "firefox") && key === "F4") return true;
      if (browser === "chromium" && pc && code === "KeyE") return true;
      if (
        browser === "firefox" &&
        ((host?.platform === "windows" && code === "KeyE") ||
          (host?.platform === "linux" && code === "KeyJ"))
      )
        return true;
    }
  }
  if (!ctrlKey && !altKey && !metaKey && !shiftKey && ["F11", "F12"].includes(key)) return true;
  if (
    key === "F6" &&
    !ctrlKey &&
    !altKey &&
    !metaKey &&
    !shiftKey &&
    (browser === "firefox" || (browser === "chromium" && pc))
  )
    return true;
  if (!apple && altKey && !ctrlKey && !metaKey && !shiftKey) {
    if (["F4", "ArrowLeft", "ArrowRight"].includes(key)) return true;
    if (pc && (browser === "chromium" || browser === "firefox") && code === "KeyD") return true;
    if (browser === "firefox" && host?.platform === "linux" && /^Digit[1-9]$/.test(code))
      return true;
  }
  if (apple ? !metaKey || ctrlKey : !ctrlKey || metaKey) return false;
  if (apple && altKey) {
    if (shiftKey) return false;
    if (["KeyI", "KeyJ", "KeyC"].includes(code)) return true;
    if (browser === "firefox" && ["ArrowUp", "ArrowDown"].includes(code)) return true;
    return (
      (browser === "firefox" || browser === "chromium") &&
      ["ArrowLeft", "ArrowRight", "KeyF"].includes(code)
    );
  }
  if (altKey) return false;
  if (!shiftKey && (/^Digit[0-9]$/.test(code) || code === "KeyK" || code === "KeyL")) return true;
  if (browser === "safari" && apple && (shiftKey ? code === "Backslash" : code === "Backquote"))
    return true;
  if (!apple && shiftKey && ["KeyI", "KeyJ", "KeyK", "KeyC"].includes(code)) return true;
  return (
    /^(?:(?:Numpad)?(?:Add|Subtract|Equal|Minus)|Key[NPTW]|Bracket(?:Left|Right))$/.test(code) ||
    key === "+" ||
    key === "-" ||
    key === "="
  );
}
