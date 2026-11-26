import type { ElectronApplication } from "@playwright/test";

export type Modifier = "meta" | "control" | "shift" | "alt";

/**
 * 按真实键盘的路径送一次按键：经主进程 before-input-event（统一键位层在这里截获），再到页面。
 * Playwright 的 page.keyboard 走 CDP，直接进渲染进程，测不到主进程截获。
 * 发键前先把窗口拉到前台并取得焦点：别的窗口（另一个用例、另一个程序）抢走系统焦点时，
 * sendInputEvent 仍会送达，但渲染进程里的焦点和失焦处理会走另一条路径。
 */
export async function nativeKey(
  app: ElectronApplication,
  keyCode: string,
  modifiers: Modifier[] = [],
) {
  await app.evaluate(
    ({ BrowserWindow }, [code, mods]) => {
      const win = BrowserWindow.getAllWindows()[0]!;
      win.show();
      win.focus();
      const contents = win.webContents;
      contents.focus();
      contents.sendInputEvent({ type: "keyDown", keyCode: code, modifiers: mods });
      contents.sendInputEvent({ type: "keyUp", keyCode: code, modifiers: mods });
    },
    [keyCode, modifiers] as const,
  );
}
