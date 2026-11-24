// Electron sandbox 的 preload 只支持 CommonJS 导入；`import x = require()` 不可擦除，改用类型化 require。
// eslint-disable-next-line @typescript-eslint/no-require-imports
const electron: typeof import("electron") = require("electron");

electron.contextBridge.exposeInMainWorld("desktopWorkbench", {
  discover: (): Promise<unknown> => electron.ipcRenderer.invoke("discover-local-environment"),
});
