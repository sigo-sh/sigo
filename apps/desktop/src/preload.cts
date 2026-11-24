// Electron sandbox 的 preload 只支持 CommonJS 导入；`import x = require()` 不可擦除，改用类型化 require。
const electron: typeof import("electron") = require("electron");

electron.contextBridge.exposeInMainWorld("desktopWorkbench", {
  discover: (): Promise<unknown> => electron.ipcRenderer.invoke("discover-local-environment"),
  // 账号：渲染进程只拿到展示状态，会话 token 留在主进程。
  account: (): Promise<unknown> => electron.ipcRenderer.invoke("account-state"),
  signIn: (provider: string): Promise<void> =>
    electron.ipcRenderer.invoke("account-sign-in", provider),
  cancelSignIn: (): Promise<void> => electron.ipcRenderer.invoke("account-cancel-sign-in"),
  onAccountChange: (listener: () => void): (() => void) => {
    const notify = () => listener();
    electron.ipcRenderer.on("account-changed", notify);
    return () => electron.ipcRenderer.off("account-changed", notify);
  },
});
