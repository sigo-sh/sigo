import { terminalFontFamily } from "../settings/terminal-appearance.ts";

// 工作台终端挂视图前的准备：随包字体先加载好（视图按字体量格子）。

/** 随包的 JetBrains Mono 先加载好再量字宽，否则首屏按回退字体算出网格。本机字体不需要加载。 */
export async function terminalFontReady(): Promise<void> {
  try {
    await document.fonts.load(`14px ${terminalFontFamily("jetbrains-mono")}`);
  } catch {
    // 字体加载失败时按回退等宽字体显示，不挡终端。
  }
}
