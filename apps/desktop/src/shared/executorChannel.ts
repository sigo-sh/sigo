import type { DesktopSandboxProfileInput } from "@sigla/execution-target/server";

/**
 * main ↔ 执行器（utilityProcess）之间 `MessagePort` 上的消息（规格 `docs/bot/desktop-node.md` §1 / §2 / §4，ADR-0265）。
 *
 * 🔒 本机授权（开关 / 信任 / 审批公钥）只在 main 的 userData 里，执行器改不了：它只能经 `confirm` 请求 main 弹加固确认窗、
 * 经 `trust_off` / `approver_remove` 转达收紧指令；放宽结论只有 main 产生（ADR-0275）。
 */

/** 节点身份（main 落 userData；私钥不在这里，在执行器自己的 Keychain 条目）。 */
export type NodeCredentials = {
  readonly nodeId: string;
  /** MAC 封过的节点引用：只用于路由，换 ticket 还要节点私钥签名。 */
  readonly nodeRef: string;
  readonly name: string;
  /** 所有者 DO 所在的 bot Worker origin。 */
  readonly botOrigin: string;
};

/**
 * 一部审批手机（规格 §4.4）：`publicKey` = 未压缩 P-256 公钥的 base64url，执行器验批准签名用；
 * `approverId` = 公钥指纹（执行器与 DO 各自从公钥算）。
 */
export type LocalApprover = {
  readonly approverId: string;
  readonly deviceName: string;
  readonly publicKey: string;
};

/** 本机授权（main 权威）。 */
export type LocalAuthorization = {
  readonly enabled: boolean;
  readonly trusted: boolean;
  readonly approvers: readonly LocalApprover[];
};

/**
 * 「添加审批手机」确认窗的结论（main 产生，规格 §4.4 第 3 步）：只有 `added` 时 main 才写入公钥。
 * `cancelled` / `stopped` / `unavailable` 同 `ConfirmVerdict`。
 */
export type AddApproverVerdict =
  "added" | "denied" | "expired" | "cancelled" | "stopped" | "unavailable";

/** 电脑上显示的二维码（`encodeDesktopApproverPairingCode` 的文本）与过期时刻。 */
export type ApproverPairingCode = { readonly code: string; readonly expiresAt: number };

/** 确认窗展示的结构化动作（同 `hardenedConfirm` 的 `ActionContent`，执行器只填展示字段）。 */
export type ConfirmRequestContent = {
  readonly botName: string;
  readonly userIntent: string;
  readonly category: "browser" | "files" | "command";
  readonly fields: readonly {
    readonly kind: "url" | "element" | "text" | "path" | "content" | "command" | "cwd";
    readonly value: string;
  }[];
  readonly tainted: boolean;
  readonly background: boolean;
};

/**
 * main 的确认结论（main 先判锁屏：锁着 → `locked`，不弹窗，执行器据此直接推手机或回 `user_away`；到期没人点 → `expired`）。
 * `allowed_and_trusted` = 允许一次并已打开信任；`unavailable` = 加固确认窗不可用（fail-closed）。
 */
export type ConfirmVerdict =
  | "allowed_once"
  | "allowed_and_trusted"
  | "denied"
  | "expired"
  | "locked"
  | "cancelled"
  | "stopped"
  | "unavailable";

/** 一条在跑的后台命令（托盘显示摘要与已运行时长；`pgid` / `marker` 给 main 回收用）。 */
export type BackgroundCommandEntry = {
  readonly commandId: string;
  readonly summary: string;
  readonly startedAt: string;
  readonly pgid: number;
  readonly marker: string;
};

/** 待上报事故（`securityIncidents.ts` 的队列项）：执行器连上 DO 后补报，报完 main 清掉。 */
/** 托盘的「谁在用」：bot 名；Routine 来源另带 Routine 名（托盘写 Routine 名，SIGLA-2266）。 */
export type ActivitySource = { readonly bot: string; readonly routine: string | null };

export type PendingIncident = { readonly signal: string; readonly at: string };

/** 本机审计日志的一条（只有 main 写，ADR-0271 §3）：不存输出、不存页面内容。 */
export type AuditRecord = {
  readonly at: string;
  /**
   * `security`：安全信号（金丝雀等）；`background`：后台命令的启动 / 结束 / 停止；`enrolled` / `trust` / `approver`：接入与
   * 授权变化（main 自记）；`connection`：连接与断开。
   */
  readonly event:
    "action" | "connection" | "security" | "background" | "enrolled" | "trust" | "approver";
  /** 后台命令的 id（启动 / 结束 / 停止三条按它串起来）。 */
  readonly commandId?: string;
  readonly category?: string;
  /** 浏览器：host + path（去掉 query 与 fragment）；文件：路径；命令：cwd。 */
  readonly target?: string;
  /** 命令：完整命令（规格 §9「命令记完整命令与 cwd」；不记输出）。 */
  readonly command?: string;
  readonly outcome: string;
  /** 放行 / 发起的一端；后台命令的停止另有 `remote`（三端电脑详情）与 `bot`（模型调 `command_stop`）。 */
  readonly side?: "desktop" | "phone" | "trusted" | "remote" | "bot" | "renderer" | "tray";
  /** 接入时的电脑名（`enrolled` 事件）。 */
  readonly name?: string;
};

export type ConnectionStatus =
  | "connecting"
  | "online"
  | "offline"
  /** 4005：这台电脑被移除 / 父会话结束。 */
  | "removed"
  /** 4006：远程关了开关。 */
  | "disabled_remotely"
  | "replaced"
  | "outdated";

/**
 * 沙箱启动器的装配（main 算好交给执行器，SIGLA-2254）：原生件路径、金丝雀目标、H2 profile 的输入。执行器拿 profile 输入
 * 生成 profile（`desktopSandboxProfile`）并做进程内预判；自己不碰文件系统。
 */
export type ExecutorSandboxConfig = {
  /** `sigla-sandbox-spawn`（posix_spawn + disclaim）。 */
  readonly spawnPath: string;
  /** 文件 helper `sigla-files`。 */
  readonly helperPath: string;
  /** 命令的残留进程扫描 / 清理（`sigla-procs`，SIGLA-2255）。 */
  readonly procsPath: string;
  /** main 本次启动写的探针文件（userData 内）。 */
  readonly probePath: string;
  /** 后台命令的目录（userData 内，0700；输出日志与 meta，SIGLA-2256）。 */
  readonly backgroundDir: string;
  /** Sigla main 可执行文件（金丝雀 exec 它，须被拒）。 */
  readonly siglaMain: string;
  readonly home: string;
  readonly profile: DesktopSandboxProfileInput;
};

export type MainToExecutor =
  | {
      readonly type: "init";
      readonly appVersion: string;
      /** 节点密钥 Keychain addon 的路径（开发期 `native/build/`，打包后 `app.asar.unpacked/native/`）。 */
      readonly keychainAddon: string;
      /** Keychain 条目的 service 名（按网络分，`<App> Node Key`）。 */
      readonly keychainService: string;
      /** relay 连进来的本用户专属 Unix socket。 */
      readonly relaySocket: string;
      readonly credentials: NodeCredentials | null;
      readonly authorization: LocalAuthorization;
      readonly pendingIncidents: readonly PendingIncident[];
      /** 文件三件的沙箱（非 macOS / 原生件缺失 = null，`files` 不可用）。 */
      readonly sandbox: ExecutorSandboxConfig | null;
    }
  | {
      readonly type: "claim";
      readonly requestId: string;
      readonly code: string;
      readonly botOrigin: string;
    }
  | { readonly type: "authorization"; readonly authorization: LocalAuthorization }
  | {
      readonly type: "confirm_result";
      readonly requestId: string;
      readonly verdict: ConfirmVerdict;
    }
  /** 渲染层请求「添加审批手机」：执行器现生成一次性 `k`，回二维码（规格 §4.4 第 1 步）。 */
  | { readonly type: "approver_pairing_start"; readonly requestId: string }
  | {
      readonly type: "approver_confirm_result";
      readonly requestId: string;
      readonly verdict: AddApproverVerdict;
    }
  /** 托盘停止：停当前调用与排队中的确认（开关不变）。 */
  | { readonly type: "stop" }
  /**
   * main 侧产生的安全信号（`confirm_input_rejected` 等）：main 没有 DO 连接，交给执行器按零内容遥测发出去（SIGLA-2260）。
   */
  | {
      readonly type: "signal";
      readonly signal: {
        readonly category: "incident" | "block" | "health";
        readonly code: string;
        readonly reason?: string;
      };
    } /** 托盘停一条后台命令（`commandId`）或全部（null），收紧、不确认（ADR-0277 §8）。 */
  | { readonly type: "background_stop"; readonly commandId: string | null }
  | { readonly type: "suspend" }
  | { readonly type: "resume" }
  /** 移除 / 登出：删节点密钥后退出。 */
  | { readonly type: "forget" };

export type ExecutorToMain =
  | {
      readonly type: "claimed";
      readonly requestId: string;
      readonly credentials: NodeCredentials;
    }
  | { readonly type: "claim_failed"; readonly requestId: string; readonly status: number }
  | {
      readonly type: "confirm";
      readonly requestId: string;
      readonly content: ConfirmRequestContent;
      readonly expiresAt: number;
    }
  | { readonly type: "confirm_cancel"; readonly requestId: string }
  /** 二维码（没连上 / 没身份 → null）。 */
  | {
      readonly type: "approver_pairing";
      readonly requestId: string;
      readonly pairing: ApproverPairingCode | null;
    }
  /**
   * 执行器验过 `mac`：请 main 弹加固确认窗「将 <deviceName> 添加为审批手机？」，硬件点击后 main 写入（ADR-0275 §5）。
   * 执行器自己不写——本机授权只有 main 能写。
   */
  | {
      readonly type: "approver_confirm";
      readonly requestId: string;
      readonly approver: LocalApprover;
      readonly expiresAt: number;
    }
  /** DO 下发的收紧指令，main 落地。 */
  | { readonly type: "trust_off" }
  | { readonly type: "approver_remove"; readonly approverId: string }
  | { readonly type: "connection"; readonly status: ConnectionStatus }
  /** 托盘：一个动作开始 / 结束（来源 = bot 名，Routine 来源另带 Routine 名）。 */
  | {
      readonly type: "activity";
      readonly actionId: string;
      readonly source: ActivitySource | null;
      readonly active: boolean;
    }
  /** Sigla 扩展经 relay 连上 / 断开执行器（接入第 2 步与「Chrome 可不可用」，SIGLA-2266）。 */
  | { readonly type: "extension"; readonly connected: boolean }
  | { readonly type: "audit"; readonly record: AuditRecord }
  /**
   * 在跑的后台命令（SIGLA-2256）：托盘列表、`powerSaveBlocker`，以及执行器崩溃 / 退出时 main 按 `pgid` 与标记文件整组回收
   *（ADR-0277 §4，不留没人管的孤儿）。
   */
  | { readonly type: "background"; readonly commands: readonly BackgroundCommandEntry[] }
  /** 这些待上报事故已上报，main 从队列里清掉。 */
  | { readonly type: "incidents_reported"; readonly ats: readonly string[] }
  | { readonly type: "forgotten" };
