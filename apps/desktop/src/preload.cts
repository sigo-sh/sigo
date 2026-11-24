// Electron sandbox 的 preload 只支持 CommonJS 导入；`import x = require()` 不可擦除，改用类型化 require。
const electron: typeof import("electron") = require("electron");

electron.contextBridge.exposeInMainWorld("desktopWorkbench", {
  discover: (): Promise<unknown> => electron.ipcRenderer.invoke("discover-local-environment"),
  // 账号：渲染进程只拿到展示状态，会话 token 留在主进程。
  account: (): Promise<unknown> => electron.ipcRenderer.invoke("account-state"),
  signIn: (provider: string): Promise<void> =>
    electron.ipcRenderer.invoke("account-sign-in", provider),
  cancelSignIn: (): Promise<void> => electron.ipcRenderer.invoke("account-cancel-sign-in"),
  signOut: (): Promise<void> => electron.ipcRenderer.invoke("account-sign-out"),
  environments: (): Promise<unknown> => electron.ipcRenderer.invoke("account-environments"),
  // 设备：主进程转给本机 Companion 执行，渲染进程只发请求、拿结果。
  devices: (request: unknown): Promise<unknown> =>
    electron.ipcRenderer.invoke("devices-request", request),
  onDevicesChange: (listener: () => void): (() => void) => {
    const notify = () => listener();
    electron.ipcRenderer.on("devices-changed", notify);
    return () => electron.ipcRenderer.off("devices-changed", notify);
  },
  onAccountChange: (listener: () => void): (() => void) => {
    const notify = () => listener();
    electron.ipcRenderer.on("account-changed", notify);
    return () => electron.ipcRenderer.off("account-changed", notify);
  },
});
