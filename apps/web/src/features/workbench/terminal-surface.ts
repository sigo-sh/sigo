import { loadTerminalEngine, type TerminalEngine } from "@sigo/terminal-view";

import { terminalFontFamily } from "../settings/terminal-appearance.ts";

// 工作台终端的引擎装配：引擎由 @sigo/terminal-view 加载并全页缓存（ADR-0013），这里只补字体预加载。

/** 随包的 JetBrains Mono 先加载好再量字宽，否则首屏按回退字体算出网格。本机字体不需要加载。 */
async function loadMonoFont() {
  try {
    await document.fonts.load(`14px ${terminalFontFamily("jetbrains-mono")}`);
  } catch {
    // 字体加载失败时按回退等宽字体显示，不挡终端。
  }
}

/** 引擎与随包字体都就绪后再挂终端视图。 */
export async function terminalEngine(): Promise<TerminalEngine> {
  const [engine] = await Promise.all([loadTerminalEngine(), loadMonoFont()]);
  return engine;
}
