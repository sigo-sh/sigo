import { createRequire } from "node:module";
import { join } from "node:path";

import { app } from "electron";

import { parseAddonEvent, type AddonEvent, type HardenedConfirmAddon } from "./addonContract";

/** `native/hardened-confirm/addon.mm` 导出的三个函数。 */
type NativeModule = {
  init(onEvent: (json: string) => void): void;
  present(viewJson: string): void;
  close(): void;
};

/**
 * 加载原生 addon。打包后在 `app.asar.unpacked/native/`（electron-builder 自动解包 `.node`，Electron 的 asar 补丁把
 * `app.asar/...` 路径转到解包目录）；开发期在 `native/build/`（`pnpm -F desktop build` / `dev` 先编）。
 * 非 macOS 或加载失败 ⇒ `null`，调用方 fail-closed。
 */
export function loadHardenedConfirmAddon(): {
  addon: HardenedConfirmAddon;
  subscribe: (handler: (event: AddonEvent) => void) => void;
} | null {
  if (process.platform !== "darwin") return null;
  const file = app.isPackaged
    ? join(app.getAppPath(), "native", "hardened-confirm.node")
    : join(app.getAppPath(), "native", "build", "hardened-confirm.node");
  let native: NativeModule;
  try {
    native = createRequire(import.meta.url)(file) as NativeModule;
  } catch (error) {
    console.error("[desktop] 加固确认窗 addon 加载失败，放宽类确认一律不放行", error);
    return null;
  }
  return {
    addon: {
      present: (view) => native.present(JSON.stringify(view)),
      close: () => native.close(),
    },
    subscribe(handler) {
      native.init((json) => {
        const event = parseAddonEvent(json);
        if (!event) return;
        // 这里经 threadsafe function 回到 JS：抛出去就是 main 的未捕获异常（如写 security.log 时磁盘满），兜住只记日志。
        try {
          handler(event);
        } catch (error) {
          console.error("[desktop] 加固确认窗事件处理失败", error);
        }
      });
    },
  };
}
