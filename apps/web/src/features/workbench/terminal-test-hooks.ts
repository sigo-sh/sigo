import { readTerminalRendererText } from "@sigo/terminal-renderer/client";

// 验收埋点 `window.sigoTerminalScreen.screenText`：读某块画布上渲染器为某个窗格画的文字（画面在渲染器里，验收
// 没法再拦 fillText）。只在开发服务器与测试构建（`VITE_SIGO_TEST_HOOKS=1`，`pnpm build:test`）里有，正式构建
// 里整段折叠掉，页面上的脚本读不到终端画面文字。

let exposed = false;

/** 第一次挂终端时调；重复调不重复挂。 */
export function exposeTerminalScreenHooks(): void {
  if (exposed) return;
  exposed = true;
  if (!import.meta.env.DEV && import.meta.env.VITE_SIGO_TEST_HOOKS !== "1") return;
  Object.defineProperty(window, "sigoTerminalScreen", {
    value: { screenText: readTerminalRendererText },
    configurable: true,
  });
}
