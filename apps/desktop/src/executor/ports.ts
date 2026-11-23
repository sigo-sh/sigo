import type {
  DesktopActResult,
  DesktopBackgroundKilledReason,
  DesktopBackgroundListItem,
  DesktopBackgroundOutputChunk,
  DesktopBackgroundStatus,
  DesktopBackgroundStoppedBy,
  DesktopBrowserAction,
  DesktopBrowserTab,
  DesktopSandboxProfileInput,
  DesktopScreenshot,
} from "@sigla/execution-target/server";

import type { SandboxRun } from "../sandbox/sandboxLauncher";
import type {
  ActivitySource,
  AddApproverVerdict,
  AuditRecord,
  ConfirmRequestContent,
  ConfirmVerdict,
  LocalApprover,
} from "../shared/executorChannel";

/**
 * 执行器核心的三个端口（SIGLA-2242 接缝 C）：核心只由协议帧驱动，对外只经这三个端口——main（`MessagePort`）、
 * relay（Chrome 扩展经本机 Unix socket 连进来）、沙箱启动器（文件，SIGLA-2254；命令随后续切片）。测试里都是内存替身。
 */

/** main 那一侧：确认、收紧指令落地、托盘、本机审计日志。 */
export interface MainPort {
  /** 请 main 弹加固确认窗（main 判锁屏 / 超时）；结论只由 main 产生。 */
  confirm(
    requestId: string,
    content: ConfirmRequestContent,
    expiresAt: number,
  ): Promise<ConfirmVerdict>;
  /** 其他端先决定 / DO 取消：关掉这一个（结论回 `cancelled`）。 */
  cancelConfirm(requestId: string): void;
  /** 请 main 弹「添加审批手机」加固确认窗；只有 `added` 时 main 已写入公钥（结论只由 main 产生）。 */
  confirmAddApprover(
    requestId: string,
    approver: LocalApprover,
    expiresAt: number,
  ): Promise<AddApproverVerdict>;
  trustOff(): void;
  approverRemove(approverId: string): void;
  activity(actionId: string, source: ActivitySource | null, active: boolean): void;
  audit(record: AuditRecord): void;
  incidentsReported(ats: readonly string[]): void;
  /** 在跑的后台命令变了（托盘 / 阻止睡眠 / 崩溃回收用，SIGLA-2256）。 */
  background(running: readonly BackgroundRunning[]): void;
}

/** 扩展回来的快照（同 `@sigla/execution-target` 的 `DesktopSnapshot` wire 形状）。 */
export type BrowserSnapshot = {
  readonly tabId: string;
  readonly url: string;
  readonly title: string;
  readonly capturedAt: string;
  readonly text: string;
};

/** 扩展回来的错误：`blocked_finance_site` 带 H1 的 reason / host。 */
export type RelayFailure =
  | {
      readonly ok: false;
      readonly error: "blocked_finance_site";
      readonly reason: "finance" | "browser_internal";
      readonly host: string;
    }
  | {
      readonly ok: false;
      readonly error: "browser_unavailable" | "element_not_found" | "invalid_input" | "internal";
    };

export type RelayReadResult =
  { readonly ok: true; readonly snapshot: BrowserSnapshot } | RelayFailure;

export type RelayTabsResult =
  { readonly ok: true; readonly tabs: readonly DesktopBrowserTab[] } | RelayFailure;

export type RelayScreenshotResult =
  { readonly ok: true; readonly screenshot: DesktopScreenshot } | RelayFailure;

export type RelayActResult = { readonly ok: true; readonly page: DesktopActResult } | RelayFailure;

/** relay 那一侧：Chrome 扩展。 */
export interface RelayPort {
  /** 扩展此刻连着没有（没连 ⇒ `browser_unavailable`，不弹确认）。 */
  connected(): boolean;
  /** 已有标签的 URL（确认窗要给用户看的是哪一页）；标签不存在 ⇒ null。 */
  tabUrl(tabId: string): Promise<string | null>;
  /** 一个 ref 的角色与可读名（确认窗的参数区）；失效 ⇒ `element_not_found`。 */
  refInfo(
    tabId: string,
    ref: string,
  ): Promise<
    | { readonly ok: true; readonly role: string; readonly name: string }
    | { readonly ok: false; readonly error: "element_not_found" | "internal" }
  >;
  /** 用户 Chrome 里的标签列表。 */
  tabs(): Promise<RelayTabsResult>;
  read(request: {
    readonly tabId?: string;
    readonly url?: string;
    readonly runId: string | null;
  }): Promise<RelayReadResult>;
  screenshot(tabId: string): Promise<RelayScreenshotResult>;
  /** 在标签里做一件事；`financeSites` = KV 追加项（随包底线在两端各有一份）。 */
  act(request: {
    readonly tabId: string;
    readonly action: DesktopBrowserAction;
    readonly financeSites: readonly string[];
  }): Promise<RelayActResult>;
  /** Run 结束：关掉为它新开的标签。 */
  closeRunTabs(runId: string): Promise<void>;
}

/**
 * 沙箱启动器那一侧（命令，SIGLA-2255）：每次调用现起一个 Seatbelt 子进程跑 `/bin/zsh -lc`。执行器自己不碰模型给的
 * 命令——`signal` 一响就整组回收（SIGTERM → 5 s → SIGKILL）并做残留扫描。
 */
export type CommandRunOutcome =
  | {
      readonly kind: "ok" | "timeout" | "stopped";
      readonly exitCode: number;
      readonly output: string;
      readonly durationMs: number;
      readonly truncated: boolean;
      readonly leftoverProcesses: number;
    }
  /** 沙箱本身起不来（不是命令的业务错误）。 */
  | { readonly kind: "unavailable"; readonly reason: string };

export interface CommandsPort {
  readonly run: (
    request: {
      readonly command: string;
      /** 已 realpath 的目录（确认窗上那一份）。 */
      readonly cwd: string;
      readonly timeoutSec: number;
    },
    signal: AbortSignal,
  ) => Promise<CommandRunOutcome>;
}

/**
 * 沙箱启动器那一侧（文件三件，SIGLA-2254）：每次调用现起一个 Seatbelt 子进程跑文件 helper。执行器自己不碰模型给的路径——
 * 进程内预判也是让 helper 在沙箱里 realpath，再拿结果比对黑名单。
 */
export interface FilesPort {
  readonly run: SandboxRun;
  /** H2 黑名单（与 profile 同一份输入）：预判 `blocked_protected_path` 用。 */
  readonly protectedPaths: Pick<
    DesktopSandboxProfileInput,
    "appBundles" | "userDataDirs" | "socketDirs" | "chromeDataRoot" | "extensionIds"
  >;
  /** 本用户主目录（展开 `~`，只做字面比对）。 */
  readonly home: string;
}

/** 一条后台命令的终态回执（`command_finished` 的内容，本机缓存到 DO 回执为止）。 */
export type BackgroundFinished = DesktopBackgroundStatus & {
  readonly commandId: string;
  readonly endedAt: string;
  readonly state: "exited" | "killed";
  /** 归属与摘要：DO 镜像里没有这条（启动结果丢了）时据此补行。 */
  readonly botId: string;
  readonly summary: string;
  readonly startedAt: string;
};

/** 托盘 / main 回收要的在跑清单（main 在执行器崩溃 / 退出时按 `pgid` 与 `marker` 整组回收，ADR-0277 §4）。 */
export type BackgroundRunning = {
  readonly commandId: string;
  readonly botId: string;
  readonly summary: string;
  readonly startedAt: string;
  readonly pgid: number;
  /** 残留扫描标记文件（命令继承的 fd 3 指向它）。 */
  readonly marker: string;
};

/**
 * 沙箱启动器那一侧（后台命令，SIGLA-2256，规格 §5.4.1）：起命令后立即返回，输出落盘到 userData 下执行器目录（单条 ≤ 64 MiB 保头尾），
 * 结束后保留 24 h。归属按 `botId`：读 / 停 / 列只认本 bot 起的（不是 → null / 不列）。
 */
export interface BackgroundPort {
  start(request: {
    readonly command: string;
    /** 已 realpath 的目录（确认窗上那一份）。 */
    readonly cwd: string;
    readonly botId: string;
  }): Promise<
    | { readonly ok: true; readonly commandId: string; readonly startedAt: string }
    | { readonly ok: false; readonly error: "background_limit" }
    | { readonly ok: false; readonly error: "unavailable"; readonly reason: string }
  >;
  output(
    botId: string,
    commandId: string,
    cursor: number | null,
  ): DesktopBackgroundOutputChunk | null;
  /** 停一条并等它整组回收完，回终态；`botId` 为 null = 不看归属（托盘 / 三端电脑详情）。不存在 / 不属于本 bot → null。 */
  stop(
    commandId: string,
    by: DesktopBackgroundStoppedBy,
    botId: string | null,
  ): Promise<(DesktopBackgroundStatus & { readonly commandId: string }) | null>;
  /** 本 bot 在跑与 24 h 内结束的。 */
  list(botId: string): DesktopBackgroundListItem[];
  /** 全部回收（关开关 / 移除 / 急停 / 停用 `shell`），等全部结束。 */
  stopAll(
    reason: Exclude<DesktopBackgroundKilledReason, "stopped" | "max_duration" | "app_quit">,
  ): Promise<void>;
  running(): BackgroundRunning[];
  /** 还没收到 DO 回执的终态（上线补交）。 */
  undelivered(): BackgroundFinished[];
  markDelivered(commandId: string): void;
  /** 进入终态 / 在跑清单变了（各只有一个订阅者，后订阅的顶掉前一个；`onRunningChange` 订阅时先推一次现状）。 */
  onFinished(listener: (finished: BackgroundFinished) => void): void;
  onRunningChange(listener: (running: readonly BackgroundRunning[]) => void): void;
}
