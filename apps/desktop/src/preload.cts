// Electron sandbox 的 preload 只支持 CommonJS 导入；`import x = require()` 不可擦除，改用类型化 require。
const electron: typeof import("electron") = require("electron");

// Host 接口（ADR-0014）：只有原生壳能力，以及留在主进程的桌面账号会话。环境能力（本机环境 id、终端、设备、
// core 选择等）一律经同源 `/api` 由 Companion 提供，不在这里。主进程经 additionalArguments 传入的值渲染端仍按外部输入校验。
function readArgument(prefix: string) {
  return process.argv.find((argument) => argument.startsWith(prefix))?.slice(prefix.length);
}

// 终端 Host 端口（ADR-0017）：contextBridge 传不了 MessagePort，主进程发来的端口经 window.postMessage 转进页面
// （同一个窗口，Electron 文档里隔离上下文的做法）。页面按 `sigo` 标记认领。
// preload 的类型环境没有 DOM，这里只声明用到的 window.postMessage。
const page = globalThis as typeof globalThis & {
  postMessage(message: unknown, targetOrigin: string, transfer: readonly unknown[]): void;
};
electron.ipcRenderer.on("terminal-host-port", (event) => {
  page.postMessage({ sigo: "terminal-host-port" }, "*", [...event.ports]);
});

electron.contextBridge.exposeInMainWorld("desktopWorkbench", {
  // 账号服务 origin（未配置时缺省）与这台电脑的名字：渲染进程经中继打开账号下其他电脑时用（SIGO-167）。
  service: readArgument("--sigo-service=") ?? null,
  deviceName: readArgument("--sigo-device-name=") ?? null,
  // macOS 窗口没有系统标题栏（hiddenInset），工作台自己留出红绿灯和拖动区。
  titleBar: process.platform === "darwin" ? "inset" : "native",
  // 应用按键由页面处理，原生菜单经 Host 桥同步有效状态并请求动作。
  shortcuts: {
    sync: (snapshot: unknown): Promise<void> =>
      electron.ipcRenderer.invoke("workbench-shortcut-snapshot", snapshot),
    result: (result: unknown): Promise<void> =>
      electron.ipcRenderer.invoke("workbench-shortcut-result", result),
    zoom: (action: unknown): Promise<void> =>
      electron.ipcRenderer.invoke("workbench-page-zoom", action),
    onCommand: (listener: (command: unknown) => void): (() => void) => {
      const notify = (_event: unknown, command: unknown) => listener(command);
      electron.ipcRenderer.on("workbench-shortcut-command", notify);
      return () => electron.ipcRenderer.off("workbench-shortcut-command", notify);
    },
  },
  clipboard: {
    read: (): Promise<unknown> => electron.ipcRenderer.invoke("workbench-clipboard-read"),
    readText: (): Promise<unknown> => electron.ipcRenderer.invoke("workbench-clipboard-read-text"),
    writeText: (text: string): Promise<void> =>
      electron.ipcRenderer.invoke("workbench-clipboard-write-text", text),
  },
  // 终端 Host：向主进程要一条端口，端口随后以 `{sigo: "terminal-host-port"}` 消息投到 window（见上）；
  // 进程运行/重启/停止状态经 `terminal-host-status` 推送。
  terminalHost: {
    connect: (): void => electron.ipcRenderer.send("terminal-host-connect"),
    onStatusChange: (listener: (status: unknown) => void): (() => void) => {
      const notify = (_event: unknown, status: unknown) => listener(status);
      electron.ipcRenderer.on("terminal-host-status", notify);
      return () => electron.ipcRenderer.off("terminal-host-status", notify);
    },
  },
  // 账号：渲染进程只拿到展示状态，会话 token 留在主进程。
  account: (): Promise<unknown> => electron.ipcRenderer.invoke("account-state"),
  signIn: (provider: string): Promise<void> =>
    electron.ipcRenderer.invoke("account-sign-in", provider),
  cancelSignIn: (): Promise<void> => electron.ipcRenderer.invoke("account-cancel-sign-in"),
  signOut: (): Promise<void> => electron.ipcRenderer.invoke("account-sign-out"),
  environments: (): Promise<unknown> => electron.ipcRenderer.invoke("account-environments"),
  // 经中继打开账号下其他电脑：主进程只给中继放行用的账号 JWT 和为本设备公钥代签的一次性 grant。
  relay: {
    credential: (): Promise<unknown> => electron.ipcRenderer.invoke("relay-credential"),
    grant: (environmentId: string, key: unknown): Promise<unknown> =>
      electron.ipcRenderer.invoke("relay-grant", environmentId, key),
  },
  // 「添加手机」的一次性登录交接凭据：账号会话在主进程，渲染进程只拿到放进二维码的凭据。
  addDeviceLogin: {
    issue: (): Promise<unknown> => electron.ipcRenderer.invoke("account-issue-add-device-login"),
    cancel: (token: string): Promise<void> =>
      electron.ipcRenderer.invoke("account-cancel-add-device-login", token),
  },
  // Companion 生命周期（宿主托管）：在服务与否变化时推来 serving；状态本身经本机 API `/api/companion` 读。
  onCompanionChange: (listener: (serving: unknown) => void): (() => void) => {
    const notify = (_event: unknown, serving: unknown) => listener(serving);
    electron.ipcRenderer.on("companion-changed", notify);
    return () => electron.ipcRenderer.off("companion-changed", notify);
  },
  // Companion 与终端 Host 子进程的脱敏诊断日志（与 `/api/core/log` 在连接日志对话框中合并展示）。
  processLog: (): Promise<unknown> => electron.ipcRenderer.invoke("desktop-process-log"),
  // 开机启动开关：主进程读写系统登录项。
  loginItem: {
    state: (): Promise<unknown> => electron.ipcRenderer.invoke("login-item-state"),
    set: (openAtLogin: boolean): Promise<unknown> =>
      electron.ipcRenderer.invoke("login-item-set", openAtLogin),
  },
  onLoginItemChange: (listener: () => void): (() => void) => {
    const notify = () => listener();
    electron.ipcRenderer.on("login-item-changed", notify);
    return () => electron.ipcRenderer.off("login-item-changed", notify);
  },
  onAccountChange: (listener: () => void): (() => void) => {
    const notify = () => listener();
    electron.ipcRenderer.on("account-changed", notify);
    return () => electron.ipcRenderer.off("account-changed", notify);
  },
});
