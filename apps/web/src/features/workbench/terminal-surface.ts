import { loadTerminalEngine, type TerminalEngine } from "@sigo/terminal-view";

import { readAppearance, resolvedTheme } from "../settings/appearance.ts";
import {
  currentTerminalPalette,
  terminalFontFamily,
  terminalLook,
  terminalTheme,
} from "../settings/terminal-appearance.ts";

// 工作台终端的引擎与外观装配：终端画面、输入层都在 @sigo/terminal-view（ADR-0013），这里只取偏好。

/** 随包的 JetBrains Mono 先加载好再量字宽，否则首屏按回退字体算出网格。本机字体不需要加载。 */
async function loadMonoFont() {
  try {
    await document.fonts.load(`14px ${terminalFontFamily("jetbrains-mono")}`);
  } catch {
    // 字体加载失败时按回退等宽字体显示，不挡终端。
  }
}

async function loadEngine() {
  // wasm 走独立资源地址：桌面 CSP 不放行 data: URL，不能用 ghostty-web 内嵌的那份。
  const [{ default: wasmUrl }] = await Promise.all([
    import("ghostty-web/ghostty-vt.wasm?url"),
    loadMonoFont(),
  ]);
  return loadTerminalEngine({ wasmUrl });
}

let engine: Promise<TerminalEngine> | undefined;

/** 全页共用一个引擎；加载失败时清掉，下次重连再试。 */
export function terminalEngine(): Promise<TerminalEngine> {
  engine ??= loadEngine().catch((error: unknown) => {
    engine = undefined;
    throw error;
  });
  return engine;
}

/**
 * 终端配色取外观偏好（DeskAppearance「终端 · 配色」）落到的调色板。换配色会清空终端画面，
 * 所以配色或主题变了由 TerminalObserver 重连、按新配色重放输出；字体和字号可以就地改。
 */
export function currentTerminalLook() {
  const appearance = readAppearance();
  const theme = resolvedTheme(appearance.theme);
  return {
    look: terminalLook(appearance, theme),
    theme: terminalTheme(currentTerminalPalette(appearance, theme)),
    fontFamily: terminalFontFamily(appearance.terminalFont),
  };
}
