// @sigla/desktop-bridge —— Electron preload 暴露给渲染层的 API 的**类型契约 + 常量**（ADR-0210 §2）。
//
// 实现方：`apps/desktop` 的 preload（经 `contextBridge.exposeInMainWorld` 挂到 `window[DESKTOP_BRIDGE_KEY]`）。
// 调用方：`apps/web` 的桌面平台适配器（`platform/` 下，仅 `VITE_SIGLA_SHELL=desktop` 构建）。
// 两个 app 不能互相 import，故契约单开一包；🔒 本包只放类型与常量，不放实现、零运行时依赖。
//
// 加一项能力 = 这里加字段 + preload 实现（preload 以 `satisfies DesktopBridge` 收口，漏实现 tsc 报红）。

/** 渲染层自定义协议：`app://sigla/` 从安装包内读 web 产物（ADR-0210 §3，不用 `file://`）。 */
export const DESKTOP_APP_SCHEME = "app";
export const DESKTOP_APP_HOST = "sigla";
/**
 * 桌面渲染层的 origin。Worker CORS 白名单（`@sigla/cors-policy`）、CSP、`will-navigate` 放行名单都认这一个值
 * （ADR-0210 §4）。
 */
export const DESKTOP_APP_ORIGIN = `${DESKTOP_APP_SCHEME}://${DESKTOP_APP_HOST}`;

/** preload 挂 bridge 的 `window` 键。只有组合根里的桌面适配器读它，其余代码不探测壳（ADR-0210 §2）。 */
export const DESKTOP_BRIDGE_KEY = "siglaDesktop";

/** 桌面壳支持的 OS（ADR-0210 §1：macOS + Windows，暂不做 Linux）。 */
export type DesktopPlatform = "darwin" | "win32";

/**
 * agent 私钥金库：main 进程用 `safeStorage`（macOS Keychain / Windows DPAPI）加密后落盘 userData（ADR-0210 §4）。
 *
 * - `slot` = account context 的持久键（`sigla.deviceAgent.<network>.<sessionId>` / `sigla.agentKey.<network>.<master>`），
 *   按网络与会话 / 地址分键；main 只认这两种形状，其余拒。
 * - `privateKey` = 32 字节私钥的 `0x` hex。
 * - `safeStorage` 不可用时 `set` / `get` 拒绝（Promise reject），🔒 绝不回落明文落盘。
 */
export type DesktopAgentKeyVault = {
  readonly get: (slot: string) => Promise<string | null>;
  readonly set: (slot: string, privateKey: string) => Promise<void>;
  readonly delete: (slot: string) => Promise<void>;
};

/** `DesktopAgentKeyVault` 的 IPC channel（preload `ipcRenderer.invoke` ↔ main `ipcMain.handle`）。 */
export const DESKTOP_AGENT_KEY_CHANNELS = {
  get: "sigla:agent-key:get",
  set: "sigla:agent-key:set",
  delete: "sigla:agent-key:delete",
} as const;

/**
 * 标题栏几何（ADR-0210 §6）：侧栏顶部 44px 行即窗口标题栏，main 按它摆窗口控制按钮。
 * 🔴 改高度要同步 `apps/web` Sidebar 顶部行的 `h-11`。
 *
 * - macOS `hiddenInset`：红绿灯 x = 10（ADR-0199 §1：64px 图标栏刚好放下 10–62px 的三点），
 *   y 取「在标题栏内垂直居中」——红绿灯约 14px 高，(44 − 14) / 2 = 15。
 * - Windows `titleBarOverlay`：控制按钮区高度 = 标题栏高度。
 */
export const DESKTOP_TITLE_BAR_HEIGHT = 44;
export const DESKTOP_TRAFFIC_LIGHT_POSITION = { x: 10, y: 15 } as const;

/**
 * 安全通知（ADR-0277 §10 防换钥）：main 发现 Sigla 的 Safe Storage key（macOS Keychain 条目）被删 / 被换，或解密失败。
 *
 * - `agent_key_reset`：已在启动前停用旧 agent key（account 会走重新授权）。
 * - `restart_required`：本次运行中发现（或启动检查没能完成），金库已锁；重启 Sigla 后复位 / 重新检查，再重新授权。
 *
 * 文案（含「Sigla 永远不会让你输入钥匙串密码」）由渲染层按 App locale 渲染。
 */
export type DesktopSecurityNotice = "agent_key_reset" | "restart_required";

export type DesktopSecurityNotices = {
  /** 订阅即补投当前待确认的通知（启动前就有的不丢）；返回值 = 退订。 */
  readonly onNotice: (listener: (notice: DesktopSecurityNotice) => void) => () => void;
  /** 用户看过：清掉待确认通知，下次启动不再提示。 */
  readonly acknowledge: () => void;
  /** 退出并重新拉起 Sigla（`restart_required` 的「重启」按钮）。 */
  readonly restart: () => void;
};

/**
 * `DesktopSecurityNotices` 的 IPC channel：`current` 渲染层 → main（invoke，取待确认通知或 null）、
 * `notice` main → 渲染层、`acknowledge` / `restart` 渲染层 → main（单向 send）。
 */
export const DESKTOP_SECURITY_NOTICE_CHANNELS = {
  current: "sigla:security-notice:current",
  notice: "sigla:security-notice:notice",
  acknowledge: "sigla:security-notice:acknowledge",
  restart: "sigla:security-notice:restart",
} as const;

/** 渲染层当前的明暗主题；main 据此给 Windows 窗口控制按钮配色。 */
export type DesktopColorScheme = "dark" | "light";

/** 窗口外框：窗口控制按钮跟随渲染层主题（macOS 红绿灯系统自绘，main 侧 no-op）。 */
export type DesktopWindowChrome = {
  readonly setColorScheme: (scheme: DesktopColorScheme) => void;
};

/** `DesktopWindowChrome` 的 IPC channel（preload `ipcRenderer.send` ↔ main `ipcMain.on`，单向无回包）。 */
export const DESKTOP_WINDOW_CHROME_CHANNELS = {
  setColorScheme: "sigla:window-chrome:set-color-scheme",
} as const;

/**
 * 系统通知（ADR-0210 §6）：成交 / 强平 / bot / 私信。文案由渲染层按 App locale 渲染好再交过来，main 不做 i18n。
 *
 * - `route` = 点击通知后渲染层要去的 App 内路由（不含 locale 段，如 `/trade/ETH`）；main 只做形状校验后原样回传。
 * - `id`（可选）= 同 id 只留一条（新的替换旧的），且可经 `dismiss(id)` 撤销；私信用会话 ID（SIGLA-2143）。
 * - `silent`（可选，默认 true）：成交 / 强平有自己的提示音通道；私信传 false 用系统提示音。
 * - 🔒 main 只在窗口**失焦**时弹（聚焦时用户正看着 App，静默丢弃）；调用方不必自己判断焦点。
 */
export type DesktopNotificationRequest = {
  readonly title: string;
  readonly body: string;
  readonly route: string;
  readonly id?: string;
  readonly silent?: boolean;
};

export type DesktopNotifications = {
  readonly show: (request: DesktopNotificationRequest) => void;
  /** 用户点了某条通知：main 已把窗口叫到前台，回调拿到该通知的 `route`。返回值 = 退订。 */
  readonly onActivate: (listener: (route: string) => void) => () => void;
  /** 撤掉 `show` 时带这个 `id` 的通知（含已进通知中心的，macOS）；私信在任一设备读过后调（SIGLA-2143）。 */
  readonly dismiss: (id: string) => void;
  /** App 图标角标（macOS Dock / Linux Unity；0 = 清掉）。 */
  readonly setBadgeCount: (count: number) => void;
};

/**
 * `DesktopNotifications` 的 IPC channel：`show` / `dismiss` / `badge` 渲染层 → main（单向 send），
 * `activate` main → 渲染层。
 */
export const DESKTOP_NOTIFICATION_CHANNELS = {
  show: "sigla:notification:show",
  activate: "sigla:notification:activate",
  dismiss: "sigla:notification:dismiss",
  badge: "sigla:notification:badge",
} as const;

/**
 * 深链（ADR-0210 §6）：`sigla://`（mainnet App）/ `sigla-testnet://`（testnet App）。main 校验白名单后
 * 只把 App 内路由（不含 locale 段，如 `/trade/BTC`）交给渲染层导航（不 reload）。
 *
 * 冷启动的链接 main 直接拼进首次加载的 URL；之后到的链接经 `onOpen` 送达。渲染层订阅之前到的那条
 * 由 main 暂存，订阅时补投（只留最新一条）。
 */
export type DesktopDeepLinks = {
  /** 返回值 = 退订。 */
  readonly onOpen: (listener: (route: string) => void) => () => void;
  /**
   * 连接授权的回跳（ADR-0295 §5 / ADR-0302，SIGLA-2393）：`<scheme>://connections/done` 到达即投，`code` = 链接里的完成码（形状已由
   * main 校验，没有为 null）。不导航、不进白名单；渲染层没在听就丢（发起端靠窗口聚焦再查草稿兜底）。返回值 = 退订。
   */
  readonly onConnectReturn: (listener: (code: string | null) => void) => () => void;
};

/**
 * `DesktopDeepLinks` 的 IPC channel：`ready` / `unready` 渲染层 → main（有 / 没了监听，可以投 / 先暂存），
 * `open` main → 渲染层。
 */
export const DESKTOP_DEEP_LINK_CHANNELS = {
  ready: "sigla:deep-link:ready",
  unready: "sigla:deep-link:unready",
  open: "sigla:deep-link:open",
  connectReturn: "sigla:deep-link:connect-return",
} as const;

/**
 * 自动更新（ADR-0210 §7）：main 启动检查一次、之后每 4 小时一次，后台下载；下载完由渲染层提示重启，不强制。
 * 用户不点重启，main 在下次退出时自动安装。
 *
 * - `onReady` 订阅即补投当前已下载好的版本（订阅前就下完的不丢），之后每下好一个新版本再投一次。
 * - `restart` 只在有已下载的更新时生效（退出并安装后重启），否则 main 静默忽略。
 */
export type DesktopAppUpdates = {
  /** `version` = 已下载、待安装的版本号。返回值 = 退订。 */
  readonly onReady: (listener: (version: string) => void) => () => void;
  readonly restart: () => void;
  /**
   * 立即跑一轮「检查 + 后台下载」（不等 4 小时节奏）：最低客户端版本闸拒了本版本时（ADR-0319 §6）由渲染层触发，下好照常经 `onReady` 送达。
   * 上一轮还没跑完时忽略；未打包（开发期）无更新源，main 静默忽略。
   */
  readonly checkNow: () => void;
};

/**
 * `DesktopAppUpdates` 的 IPC channel：`readyVersion` 渲染层 → main（invoke，取当前已下载的版本或 null）、
 * `ready` main → 渲染层、`restart` / `checkNow` 渲染层 → main（单向 send）。
 */
export const DESKTOP_APP_UPDATE_CHANNELS = {
  readyVersion: "sigla:app-update:ready-version",
  ready: "sigla:app-update:ready",
  restart: "sigla:app-update:restart",
  checkNow: "sigla:app-update:check-now",
} as const;

/**
 * 这台电脑作为 Bot 的桌面节点（规格 `docs/bot/desktop-node.md` §2 / §10，ADR-0262）。本机授权在 main（userData），渲染层只能：
 * 看状态、把接入码交给 main（执行器认领）、开关「允许 Bot 使用这台电脑」。
 *
 * - 🔒 放宽类（允许一次 / 信任这台电脑 / 添加审批手机）不在这里——只由 main 的加固确认窗收尾（ADR-0275）。
 *   `requestTrust` 只请求弹窗，结论不回给渲染层；关信任是收紧方向，任何来源直接生效。
 * - `connection`：`idle` = 没在连（未接入或开关关着）；`removed` = 这台电脑已被移除（要重新接入）；
 *   `disabled_remotely` = 别的端关了开关（本机可重新打开）；`outdated` = 版本过低。
 */
export type DesktopNodeConnection =
  | "idle"
  | "connecting"
  | "online"
  | "offline"
  | "removed"
  | "disabled_remotely"
  | "replaced"
  | "outdated";

export type DesktopNodeStatus = {
  /** 已接入时的电脑名（DO 去重后的）。 */
  readonly name: string | null;
  /** macOS 电脑名：接入时作默认节点名。 */
  readonly computerName: string;
  readonly enabled: boolean;
  readonly trusted: boolean;
  readonly connection: DesktopNodeConnection;
  /** 钉在这台电脑上的审批手机（本机权威；只给名字与 id，公钥不出 main）。 */
  readonly approvers: readonly { readonly approverId: string; readonly deviceName: string }[];
  /** 接入第 2 步与浏览器能力的前提：本机有没有 Google Chrome、Sigla 扩展此刻连没连上执行器。 */
  readonly chrome: DesktopChromeState;
  /**
   * 手机扫过「添加审批手机」二维码、本机加固确认窗正等你点 Add 时的手机名（二维码弹窗的「已扫码」态）；没有 = null。
   * 只是展示：结论仍只由加固确认窗产生，列表经 `approvers` 更新。
   */
  readonly approverConfirming: string | null;
};

/**
 * `unavailable` = 本机没装 Google Chrome；`extension_missing` = 有 Chrome、Sigla 扩展没连上执行器（没装 / 没开 Chrome /
 * 执行器没在跑）；`extension_connected` = 扩展此刻连着。
 */
export type DesktopChromeState = "unavailable" | "extension_missing" | "extension_connected";

/**
 * 「添加审批手机」的二维码（规格 §4.4 第 1 步）：`code` 是要画成二维码的文本（含一次性 `k`，只走屏幕与摄像头），
 * `expiresAt` 为 epoch ms（2 分钟）。没连上 / 没接入 → `ok: false`。
 */
export type DesktopApproverPairingResult =
  { readonly ok: true; readonly code: string; readonly expiresAt: number } | { readonly ok: false };

export type DesktopNodeClaimResult =
  | { readonly ok: true }
  /** `status` = 认领端点的 HTTP 状态（401 接入码过期 / 已用；0 = 网络或执行器没起来）。 */
  | { readonly ok: false; readonly status: number };

export type DesktopNodeHost = {
  readonly status: () => Promise<DesktopNodeStatus>;
  /** 返回值 = 退订。 */
  readonly onStatus: (listener: (status: DesktopNodeStatus) => void) => () => void;
  /** 接入第 3 步：渲染层用 `client = desktop` 会话拿到接入码（60 s、一次性），交给 main 转执行器认领。 */
  readonly claim: (input: {
    readonly code: string;
    readonly botOrigin: string;
  }) => Promise<DesktopNodeClaimResult>;
  readonly setEnabled: (enabled: boolean) => void;
  /** 本机打开信任：只请求 main 弹加固确认窗，结论不回给渲染层（ADR-0275 §5）。 */
  readonly requestTrust: () => void;
  /** 关闭信任（收紧方向，任何来源都接受）；立即生效。 */
  readonly closeTrust: () => void;
  /**
   * 开始「添加审批手机」：执行器现生成 `k` 并回二维码。手机扫码后由 main 弹加固确认窗收尾，
   * 结论不回给渲染层（列表经 `onStatus` 更新）。
   */
  readonly startApproverPairing: () => Promise<DesktopApproverPairingResult>;
  /** 删一部审批手机（收紧方向，任何来源都接受）；立即生效。 */
  readonly removeApprover: (approverId: string) => void;
  /** 接入第 2 步「Get the extension」：main 用 Google Chrome（不是默认浏览器）打开 Sigla 扩展的商店页。 */
  readonly openExtensionInstall: () => void;
  /**
   * 本机审计日志（规格 §9，ADR-0271 §3）：只有这台电脑上的用户能看；不上传。`list` 返回最近的行（新的在前，最多 500 条），
   * `exportJsonLines` 返回保留期内的全量 JSON Lines（给「导出」），`clear` 清空（移除 / 登出都不会自动清）。
   */
  readonly auditLog: DesktopAuditLogHost;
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
  /** 放行 / 发起的一端。 */
  readonly side?: string;
  readonly commandId?: string;
};

export type DesktopAuditLogHost = {
  readonly list: () => Promise<readonly DesktopAuditEntry[]>;
  readonly exportJsonLines: () => Promise<string>;
  readonly clear: () => Promise<void>;
};

/**
 * `DesktopNodeHost` 的 IPC channel：`status` / `claim` 渲染层 → main（invoke）、`setEnabled` / `requestTrust` /
 * `closeTrust` 渲染层 → main（send）、`changed` main → 渲染层。
 */
export const DESKTOP_NODE_CHANNELS = {
  status: "sigla:desktop-node:status",
  changed: "sigla:desktop-node:changed",
  claim: "sigla:desktop-node:claim",
  setEnabled: "sigla:desktop-node:set-enabled",
  requestTrust: "sigla:desktop-node:request-trust",
  closeTrust: "sigla:desktop-node:close-trust",
  startApproverPairing: "sigla:desktop-node:start-approver-pairing",
  removeApprover: "sigla:desktop-node:remove-approver",
  openExtensionInstall: "sigla:desktop-node:open-extension-install",
  auditLogList: "sigla:desktop-node:audit-log-list",
  auditLogExport: "sigla:desktop-node:audit-log-export",
  auditLogClear: "sigla:desktop-node:audit-log-clear",
} as const;

/** preload 经 `contextBridge` 暴露的白名单 API。 */
export type DesktopBridge = {
  readonly platform: DesktopPlatform;
  /** 桌面 App 的版本号（= electron-builder 打进包的 `package.json` version）。 */
  readonly appVersion: string;
  readonly agentKeys: DesktopAgentKeyVault;
  readonly windowChrome: DesktopWindowChrome;
  readonly notifications: DesktopNotifications;
  readonly deepLinks: DesktopDeepLinks;
  readonly appUpdates: DesktopAppUpdates;
  readonly securityNotices: DesktopSecurityNotices;
  readonly desktopNode: DesktopNodeHost;
};
