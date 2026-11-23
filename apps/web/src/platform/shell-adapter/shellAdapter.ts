// 壳平台适配器（ADR-0210 §2）：web 与桌面两个构建目标的差异全收在这一个接口里。
//
// 由组合根（`boot/`）按构建期常量 `VITE_SIGLA_SHELL` 挑一份实现、在 client 入口模块顶层装入；
// 组合根以下只经 `shellAdapter()` 取用——不判断自己跑在哪个壳、不探测 `window.siglaDesktop`。
// 加一项壳能力 = 这里加字段 + web / desktop 两份实现各补一份（漏了 tsc 报红）。

import type { RemovableAgentKeyStorage } from "@sigla/account";
import type { ClientAppVersion } from "@sigla/client-version";
import type { ConnectAuthPort } from "@sigla/connectors";

/**
 * 页头兼任窗口标题栏时的壳参数（ADR-0210 §6）。web = `null`：浏览器自带外框，页头 DOM 一字不变。
 */
export type TitleBar = {
  /** 窗口控制按钮跟随明暗主题配色。 */
  readonly syncColorScheme: (scheme: "dark" | "light") => void;
};

/**
 * OS 系统通知（ADR-0210 §6）。web = `null`：浏览器不弹系统通知，成交仍走 toast / 提示音。
 * 壳负责「窗口聚焦时不弹」，调用方只管把本地化好的文案和点击后要去的 App 内路由交过去。
 */
export type SystemNotifications = {
  /**
   * `route` = 不含 locale 段的 App 内路由（`/trade/ETH`），点击后经 `onActivate` 原样交回。
   * `id`（可选）同 id 只留一条、可经 `dismiss` 撤销；`silent` 默认 true（私信传 false 出系统提示音，SIGLA-2143）。
   */
  readonly show: (notification: {
    title: string;
    body: string;
    route: string;
    id?: string;
    silent?: boolean;
  }) => void;
  /** 用户点了某条通知（窗口已被壳叫回前台）。返回值 = 退订。 */
  readonly onActivate: (listener: (route: string) => void) => () => void;
  /** 撤掉 `show` 时带这个 `id` 的通知。 */
  readonly dismiss: (id: string) => void;
  /** App 图标角标（0 = 清掉）。 */
  readonly setBadgeCount: (count: number) => void;
};

/**
 * 壳的深链（ADR-0210 §6）。web = `null`：浏览器里链接就是 URL 本身。
 * 壳负责 scheme / 白名单校验与「渲染层订阅前到的链接补投」，调用方只管导航。
 */
export type DeepLinks = {
  /** `route` = 不含 locale 段的 App 内路由（`/trade/BTC`）。返回值 = 退订。 */
  readonly onOpen: (listener: (route: string) => void) => () => void;
};

/**
 * 壳的自动更新（ADR-0210 §7）。web = `null`：浏览器刷新即最新。
 * 壳负责检查与后台下载；下好后经 `onReady` 交来版本号，调用方提示用户重启，不强制。
 */
export type AppUpdates = {
  /** 订阅即补投已下载好的版本；同一版本可能重复送达，调用方按版本幂等。返回值 = 退订。 */
  readonly onReady: (listener: (version: string) => void) => () => void;
  /** 退出并安装已下载的更新，装完重启。 */
  readonly restart: () => void;
  /** 立即检查并后台下载（最低客户端版本闸拒了本版本时，ADR-0319 §6）；下好照常经 `onReady` 送达。 */
  readonly checkNow: () => void;
};

/**
 * 壳的安全通知（ADR-0277 §10 防换钥）。web = `null`。桌面 main 发现 Keychain 里 Sigla 的 Safe Storage 条目被删 /
 * 被换或解密失败时交来：`agent_key_reset` = 旧 agent key 已停用，走重新授权；`restart_required` = 本次运行已锁住
 * 金库，重启后复位。
 */
export type SecurityNotices = {
  /** 订阅即补投待确认的通知；同一条可能重复送达，调用方按通知幂等。返回值 = 退订。 */
  readonly onNotice: (
    listener: (notice: "agent_key_reset" | "restart_required") => void,
  ) => () => void;
  /** 用户看过：下次启动不再提示。 */
  readonly acknowledge: () => void;
  /** 退出并重新拉起 App。 */
  readonly restart: () => void;
};

/**
 * 这台电脑作为 Bot 的桌面节点（规格 `docs/bot/desktop-node.md` §2 / §10）。web = `null`。
 * 本机授权在桌面 main：这里只能看状态、交接入码、开关「允许 Bot 使用这台电脑」；放宽（允许一次 / 信任）不在渲染层。
 * 打开信任只能 `requestTrust` 请求 main 弹加固确认窗；关信任是收紧，`closeTrust` 直接生效。
 */
export type DesktopNodeShellStatus = {
  readonly name: string | null;
  readonly computerName: string;
  readonly enabled: boolean;
  readonly trusted: boolean;
  readonly connection:
    | "idle"
    | "connecting"
    | "online"
    | "offline"
    | "removed"
    | "disabled_remotely"
    | "replaced"
    | "outdated";
  /** 钉在这台电脑上的审批手机（本机权威）。 */
  readonly approvers: readonly { readonly approverId: string; readonly deviceName: string }[];
  /** 本机有没有 Google Chrome、Sigla 扩展此刻连没连上执行器（接入第 2 步）。 */
  readonly chrome: "unavailable" | "extension_missing" | "extension_connected";
  /** 手机扫过「添加审批手机」二维码、本机加固确认窗正等你点 Add 时的手机名；没有 = null。只是展示。 */
  readonly approverConfirming: string | null;
};

export type DesktopNodeShell = {
  readonly status: () => Promise<DesktopNodeShellStatus>;
  /** 返回值 = 退订。 */
  readonly onStatus: (listener: (status: DesktopNodeShellStatus) => void) => () => void;
  readonly claim: (input: {
    readonly code: string;
    readonly botOrigin: string;
  }) => Promise<{ readonly ok: true } | { readonly ok: false; readonly status: number }>;
  readonly setEnabled: (enabled: boolean) => void;
  /** 打开信任：只请求 main 弹加固确认窗，结论不回给渲染层。 */
  readonly requestTrust: () => void;
  /** 关闭信任：收紧方向，立即生效。 */
  readonly closeTrust: () => void;
  /**
   * 「添加审批手机」第 1 步：拿二维码文本（含一次性 `k`）与过期时刻。钉不钉由手机扫码 + 本机加固确认窗决定，
   * 结论不回渲染层（列表经 `onStatus` 更新）。
   */
  readonly startApproverPairing: () => Promise<
    | { readonly ok: true; readonly code: string; readonly expiresAt: number }
    | { readonly ok: false }
  >;
  /** 删一部审批手机：收紧方向，立即生效。 */
  readonly removeApprover: (approverId: string) => void;
  /** 接入第 2 步「Get the extension」：main 用 Google Chrome 打开 Sigla 扩展的商店页。 */
  readonly openExtensionInstall: () => void;
  /** 本机审计日志（规格 §9）：只有这台电脑上的用户能看；不上传。 */
  readonly auditLog: DesktopAuditLogShell;
};

/** 一条本机审计记录（零内容：不存输出、不存页面内容）。 */
export type DesktopAuditEntry = {
  readonly at: string;
  readonly event: string;
  readonly category?: string;
  /** 浏览器 host + path（去掉 query / fragment）、文件路径、命令的 cwd、或后台命令的结束原因。 */
  readonly target?: string;
  /** 命令的完整命令（不记输出）。 */
  readonly command?: string;
  readonly outcome: string;
  readonly side?: string;
  readonly commandId?: string;
};

export type DesktopAuditLogShell = {
  readonly list: () => Promise<readonly DesktopAuditEntry[]>;
  /** 保留期内的全量 JSON Lines（给「导出」）。 */
  readonly exportJsonLines: () => Promise<string>;
  readonly clear: () => Promise<void>;
};

export type ShellAdapter = {
  /**
   * 报给自家 Worker 的客户端版本（ADR-0319 §6 `X-Sigla-App-Version`）：web = 发布序号（本地构建 `dev`），desktop = App 版本。
   * 是函数：desktop 要读 preload bridge，模块求值期不碰 `window`。
   */
  readonly clientAppVersion: () => ClientAppVersion;
  /** 扫码配对时报给 server 的客户端标识；server 据此定设备会话 `client` 与设备名（ADR-0207 §3）。 */
  readonly pairingClient: "web" | "desktop";
  /** 设备 agent 私钥的持久层：web = IndexedDB AES-GCM 包裹；desktop = main 进程 `safeStorage` 加密落盘（ADR-0210 §4）。 */
  readonly agentKeyStorage: RemovableAgentKeyStorage;
  readonly titleBar: TitleBar | null;
  readonly systemNotifications: SystemNotifications | null;
  readonly deepLinks: DeepLinks | null;
  readonly appUpdates: AppUpdates | null;
  readonly securityNotices: SecurityNotices | null;
  readonly desktopNode: DesktopNodeShell | null;
  /** 连接的 OAuth 授权交接（ADR-0295 §5）：web = 弹窗；desktop = 系统默认浏览器。 */
  readonly connectAuth: ConnectAuthPort;
};

let installed: ShellAdapter | null = null;

export function configureShellAdapter(adapter: ShellAdapter): void {
  installed = adapter;
}

export function shellAdapter(): ShellAdapter {
  // 没装就取 = 组合根漏接线；静默回落 web 会让桌面会话被记成浏览器，故响亮失败。
  if (!installed)
    throw new Error("ShellAdapter not installed: call configureShellAdapter in boot/ first");
  return installed;
}
