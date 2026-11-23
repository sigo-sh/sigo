// Electron sandbox 的 preload 只支持 CommonJS 导入。
// eslint-disable-next-line @typescript-eslint/no-require-imports
import electron = require("electron");

electron.contextBridge.exposeInMainWorld("desktopWorkbench", {
  discover: (): Promise<unknown> =>
    electron.ipcRenderer.invoke("discover-local-environment"),
});
