import { app, dialog, powerMonitor, type BrowserWindow } from "electron";

// 退出 App 的统一关口：托盘「退出 Sigo」、macOS 应用菜单、Dock 的「退出」和 Cmd+Q 都会走到 before-quit。
// 在线时先确认（退出会停掉 Companion，手机就连不上这台电脑），确认后停掉 Companion 再放行。
// 系统关机、重启或注销时不弹确认，免得挡住系统；只停 Companion。

/** 在线时退出前确认。返回是否继续退出。 */
async function confirmQuit(): Promise<boolean> {
  const { response } = await dialog.showMessageBox({
    type: "warning",
    message: "Quit Sigo?",
    detail: "Your phone will not be able to connect to this computer after quitting.",
    buttons: ["Quit", "Cancel"],
    defaultId: 0,
    cancelId: 1,
  });
  return response === 0;
}

export interface QuitGuardOptions {
  /** 此刻退出是否要确认（Companion 在线时）。 */
  needsConfirmation(): boolean;
  /** 放行前的收尾：优雅停止 Companion。 */
  beforeExit(): Promise<void>;
}

export class QuitGuard {
  readonly #options: QuitGuardOptions;
  /** 收尾完成，下一次 before-quit 直接放行。 */
  #ready = false;
  /** 确认框开着或正在收尾：重复的退出请求不叠第二个确认框。 */
  #pending = false;
  /** 系统正在关机、重启或注销。 */
  #systemEnding = false;

  constructor(options: QuitGuardOptions) {
    this.#options = options;
    app.on("before-quit", (event) => {
      if (this.#ready) return;
      event.preventDefault();
      void this.#quit();
    });
    // macOS 的 shutdown 对应 NSWorkspaceWillPowerOff（含注销），Linux 对应 logind 的关机通知。
    powerMonitor.on("shutdown", () => {
      this.#systemEnding = true;
    });
  }

  /** Windows 的关机、重启、注销经窗口的 session-end 通知；每个新窗口都要登记。 */
  watch(window: BrowserWindow): void {
    window.on("session-end", () => {
      this.#systemEnding = true;
    });
  }

  async #quit() {
    if (this.#pending) return;
    this.#pending = true;
    try {
      if (!this.#systemEnding && this.#options.needsConfirmation() && !(await confirmQuit()))
        return;
      // 收尾失败也照样退出：Companion 停不下来时 CompanionHost 已在超时后强制结束它。
      await this.#options.beforeExit().catch((error: unknown) => console.error(error));
      this.#ready = true;
      app.quit();
    } finally {
      this.#pending = false;
    }
  }
}
