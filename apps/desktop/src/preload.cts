// Electron sandbox 的 preload 只支持 CommonJS 导入；`import x = require()` 不可擦除，改用类型化 require。
const electron: typeof import("electron") = require("electron");

// 本机环境 id 由主进程经 additionalArguments 传入：工作台用它打开本机的 `/computers/$environmentId`，
// 和账号下其他电脑用同一种地址结构（ADR-0011）。渲染端仍按外部输入校验。
const ENVIRONMENT_ARGUMENT = "--sigo-environment=";
function readArgument(prefix: string) {
  return process.argv.find((argument) => argument.startsWith(prefix))?.slice(prefix.length);
}
const environmentId = readArgument(ENVIRONMENT_ARGUMENT) ?? "";

electron.contextBridge.exposeInMainWorld("desktopWorkbench", {
  environmentId,
  // 账号服务 origin（未配置时缺省）与这台电脑的名字：渲染进程经中继打开账号下其他电脑时用（SIGO-167）。
  service: readArgument("--sigo-service=") ?? null,
  deviceName: readArgument("--sigo-device-name=") ?? null,
  // macOS 窗口没有系统标题栏（hiddenInset），工作台自己留出红绿灯和拖动区。
  titleBar: process.platform === "darwin" ? "inset" : "native",
  // 统一键位层：主进程截获登记过的快捷键（含菜单点选）后发来 id，渲染进程按登记表校验再分发。
  onShortcut: (listener: (id: unknown) => void): (() => void) => {
    const notify = (_event: unknown, id: unknown) => listener(id);
    electron.ipcRenderer.on("workbench-shortcut", notify);
    return () => electron.ipcRenderer.off("workbench-shortcut", notify);
  },
  discover: (): Promise<unknown> => electron.ipcRenderer.invoke("discover-local-environment"),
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
  // Companion 托管状态：running / restarting / external（由命令行运行，带持有者）/ stopped。
  companion: {
    state: (): Promise<unknown> => electron.ipcRenderer.invoke("companion-state"),
  },
  onCompanionChange: (listener: () => void): (() => void) => {
    const notify = () => listener();
    electron.ipcRenderer.on("companion-changed", notify);
    return () => electron.ipcRenderer.off("companion-changed", notify);
  },
  // core 选择：列出本机候选并保存选择；主进程校验后让工作台和 Companion 一起切换。
  core: {
    state: (): Promise<unknown> => electron.ipcRenderer.invoke("core-state"),
    select: (socket: string): Promise<unknown> =>
      electron.ipcRenderer.invoke("core-select", socket),
    log: (): Promise<unknown> => electron.ipcRenderer.invoke("core-log"),
  },
  // 首次启动引导：是否还要显示，以及走完后记下。
  onboarding: {
    state: (): Promise<unknown> => electron.ipcRenderer.invoke("onboarding-state"),
    complete: (): Promise<unknown> => electron.ipcRenderer.invoke("onboarding-complete"),
  },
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
