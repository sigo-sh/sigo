import { z } from "zod";

// Environment 的跨进程结构：Companion 单实例锁的持有者、桌面对 Companion 的托管状态，以及 core 来源与候选。
// Companion、桌面主进程与 Web 渲染进程都从这里推导类型，各端仍按外部输入 safeParse。

/** 谁在托管 Companion；Companion 只记录，不按它改变行为。 */
export const companionHostKindSchema: z.ZodEnum<{ desktop: "desktop"; cli: "cli" }> = z.enum([
  "desktop",
  "cli",
]);
export type CompanionHostKind = z.infer<typeof companionHostKindSchema>;

/** 已在运行的 Companion（单实例锁的持有者）：宿主、进程号和毫秒启动时间。 */
export const companionHolderSchema: z.ZodObject<{
  host: typeof companionHostKindSchema;
  pid: z.ZodNumber;
  startedAt: z.ZodNumber;
}> = z.object({
  host: companionHostKindSchema,
  pid: z.number().int().positive(),
  startedAt: z.number().int().nonnegative(),
});
export type CompanionHolder = z.infer<typeof companionHolderSchema>;

/**
 * 桌面对 Companion 的托管状态。`restarting` 包括启动中和意外退出后等待退避重启；
 * `external` 表示状态目录上已有另一个 Companion 在服务（通常是命令行的 sigo）：桌面作为客户端经本机凭据连它，
 * 不负责它的生命周期，它退出后桌面接手托管。
 */
export const companionHostStateSchema: z.ZodDiscriminatedUnion<
  [
    z.ZodObject<{
      state: z.ZodEnum<{ running: "running"; restarting: "restarting"; stopped: "stopped" }>;
    }>,
    z.ZodObject<{ state: z.ZodLiteral<"external">; holder: typeof companionHolderSchema }>,
  ],
  "state"
> = z.discriminatedUnion("state", [
  z.object({ state: z.enum(["running", "restarting", "stopped"]) }),
  z.object({ state: z.literal("external"), holder: companionHolderSchema }),
]);
export type CompanionHostState = z.infer<typeof companionHostStateSchema>;

/**
 * 持有者的展示文案：`headline` 是一行状态（托盘、设置页标题），`detail` 是带进程号与启动时间的描述
 * （`sigo status`、启动被拒、设置页说明）。
 */
export function describeCompanionHolder({ host, pid, startedAt }: CompanionHolder): {
  headline: string;
  detail: string;
} {
  const place = host === "desktop" ? "桌面 App" : "命令行";
  const since = new Date(startedAt).toLocaleString("zh-CN", { hour12: false });
  return {
    headline: `Companion 由${place}运行`,
    detail: `${place}（进程 ${pid}，${since} 起）`,
  };
}

/** core socket 路径的长度上限；绝对路径的判断在 `/server`（依赖 Node 的路径规则）。 */
export const MAX_CORE_SOCKET_PATH = 4096;

const coreSocketSchema = z.string().min(1).max(MAX_CORE_SOCKET_PATH);

/** core socket 从哪来：explicit 是 HC_SOCKET（或调用方固定的列表），selected 是保存的选择，scanned 是本机扫描。 */
export const coreSourceSchema: z.ZodObject<{
  kind: z.ZodEnum<{ explicit: "explicit"; selected: "selected"; scanned: "scanned" }>;
  sockets: z.ZodArray<z.ZodString>;
}> = z.object({
  kind: z.enum(["explicit", "selected", "scanned"]),
  sockets: z.array(coreSocketSchema),
});
export type CoreSource = z.infer<typeof coreSourceSchema>;

/** 一次可达性检查：reachable 时给出各 core 的 coreId。 */
export const coreReportSchema: z.ZodDiscriminatedUnion<
  [
    z.ZodObject<{
      source: typeof coreSourceSchema;
      state: z.ZodLiteral<"reachable">;
      coreIds: z.ZodArray<z.ZodString>;
    }>,
    z.ZodObject<{ source: typeof coreSourceSchema; state: z.ZodLiteral<"unreachable"> }>,
  ],
  "state"
> = z.discriminatedUnion("state", [
  z.object({
    source: coreSourceSchema,
    state: z.literal("reachable"),
    coreIds: z.array(z.string()),
  }),
  z.object({ source: coreSourceSchema, state: z.literal("unreachable") }),
]);
export type CoreReport = z.infer<typeof coreReportSchema>;

/**
 * 一个已添加的 `hc machine` 目标（SIGO-200）：本机 core 经 ssh 连到另一台机器上的 core。
 * `id` 是远端 core 的永久身份，与 `name`（本机 core 对它的称呼、地址前缀）一起用于路由和归并重复入口。
 * `state` 沿用 core 的 `connecting` / `connected` / `needs_login` / `unreachable`；断线时 `since_ms` 是断开时刻。
 */
export const coreMachineSchema: z.ZodObject<{
  id: z.ZodString;
  name: z.ZodString;
  state: z.ZodString;
  since_ms: z.ZodDefault<z.ZodNullable<z.ZodNumber>>;
  why: z.ZodDefault<z.ZodNullable<z.ZodString>>;
  host: z.ZodDefault<z.ZodNullable<z.ZodString>>;
  version: z.ZodDefault<z.ZodNullable<z.ZodString>>;
}> = z.object({
  id: z.string().min(1).max(256),
  name: z.string().min(1).max(256),
  state: z.string().min(1).max(32),
  since_ms: z.number().int().nonnegative().nullable().default(null),
  why: z.string().max(4096).nullable().default(null),
  host: z.string().max(256).nullable().default(null),
  version: z.string().max(64).nullable().default(null),
});
export type CoreMachine = z.infer<typeof coreMachineSchema>;

/** 目标是否在线：只有 `connected` 能读写布局、起终端和读目录。 */
export function machineConnected(machine: Pick<CoreMachine, "state">): boolean {
  return machine.state === "connected";
}

/** 本机扫描到的一个 core：连得上时带 coreId 和终端数。 */
export const coreCandidateSchema: z.ZodDiscriminatedUnion<
  [
    z.ZodObject<{
      socket: z.ZodString;
      state: z.ZodLiteral<"reachable">;
      coreId: z.ZodString;
      terminals: z.ZodNumber;
    }>,
    z.ZodObject<{ socket: z.ZodString; state: z.ZodLiteral<"unreachable"> }>,
  ],
  "state"
> = z.discriminatedUnion("state", [
  z.object({
    socket: coreSocketSchema,
    state: z.literal("reachable"),
    coreId: z.string(),
    terminals: z.number().int().nonnegative(),
  }),
  z.object({ socket: coreSocketSchema, state: z.literal("unreachable") }),
]);
export type CoreCandidate = z.infer<typeof coreCandidateSchema>;

/**
 * core 的展示名，取 socket 文件名：`default.sock` 显示为「默认 core」。一台电脑上有多个 core 时
 * 用它区分同名 Space 和候选；界面不显示 coreId。
 */
export function coreDisplayName(socket: string): string {
  const name =
    socket
      .split("/")
      .at(-1)
      ?.replace(/\.sock$/, "") || socket;
  return name === "default" ? "默认 core" : name;
}

const repositoryPath = z.string().min(1).max(MAX_CORE_SOCKET_PATH);
const repositoryBranch = z.string().min(1).max(256).nullable();

type RepositoryWorktreeSchema = z.ZodObject<{
  path: z.ZodString;
  branch: z.ZodNullable<z.ZodString>;
  head: z.ZodDefault<z.ZodNullable<z.ZodString>>;
}>;
type RepositoryCheckoutSchema = z.ZodObject<{
  path: z.ZodString;
  branch: z.ZodNullable<z.ZodString>;
  head: z.ZodDefault<z.ZodNullable<z.ZodString>>;
  behind: z.ZodNullable<z.ZodNumber>;
  linked: z.ZodBoolean;
}>;
type RepositoryProjectionSchema = z.ZodObject<{
  commonDir: z.ZodString;
  branch: z.ZodNullable<z.ZodString>;
  head: z.ZodNullable<z.ZodString>;
  behind: z.ZodNullable<z.ZodNumber>;
  worktrees: z.ZodArray<RepositoryWorktreeSchema>;
  checkout: RepositoryCheckoutSchema;
}>;

/**
 * 仓库的一个工作树：检出目录、当前分支（分离 HEAD 或裸仓库时为 null）和 HEAD 的 7 位短提交号。
 * 分离 HEAD 时界面用 `head` 代替分支名。
 */
export const repositoryWorktreeSchema: RepositoryWorktreeSchema = z.object({
  path: repositoryPath,
  branch: repositoryBranch,
  head: repositoryBranch.default(null),
});
export type RepositoryWorktree = z.infer<typeof repositoryWorktreeSchema>;

/**
 * Space 所在的检出（SIGO-198）：首个终端的当前目录落在哪个工作树里（目录不可用时取 Space 的 folder）。
 * `path` 是这个工作树的根目录；`linked` 为真表示它是关联工作树，仓库另有主检出；`branch`/`head`/`behind`
 * 都是这个检出自己的，不是主工作树的。仓库身份按 `commonDir`（Git 公共目录）和所属目标区分。
 */
export const repositoryCheckoutSchema: RepositoryCheckoutSchema = z.object({
  path: repositoryPath,
  branch: repositoryBranch,
  head: repositoryBranch.default(null),
  behind: z.number().int().nonnegative().nullable(),
  linked: z.boolean(),
});
export type RepositoryCheckout = z.infer<typeof repositoryCheckoutSchema>;

/**
 * Space 所在仓库的投影（ADR-0009）：由环境用只读 git 算出，随布局投影下发。
 * `commonDir` 是仓库身份（Git 公共目录）；`branch`、`head`、`behind` 是主工作树的；
 * `checkout` 是该 Space 实际所在检出的分支、短提交号和落后数（SIGO-198）；
 * `worktrees` 是 `git worktree list` 的全部工作树，主工作树在第一个。
 */
export const repositoryProjectionSchema: RepositoryProjectionSchema = z.object({
  commonDir: repositoryPath,
  branch: repositoryBranch,
  head: z.string().min(1).max(64).nullable(),
  behind: z.number().int().nonnegative().nullable(),
  worktrees: z.array(repositoryWorktreeSchema).max(256),
  checkout: repositoryCheckoutSchema,
});
export type RepositoryProjection = z.infer<typeof repositoryProjectionSchema>;

/**
 * 本机主人把这台电脑挂到账号（与 `sigo login` 同一实现：拿到账号会话后用环境身份登记 EnvironmentLink，挂上即重连中继）。
 * `POST /api/account/link {service}` 开始一轮设备码登录（本机页面；替掉进行中的那轮）；带 `bearer` 时直接用调用方已有的
 * 账号会话登记（桌面主进程：PKCE 登录换来的会话），回复时这一轮已结束。`POST /api/account/link/status` 读当前状态。
 * 只对本机主人开放。
 */
export const ACCOUNT_LINK_PATH = "/api/account/link";
export const ACCOUNT_LINK_STATUS_PATH = "/api/account/link/status";

export const accountLinkRequestSchema: z.ZodObject<{
  service: z.ZodString;
  bearer: z.ZodOptional<z.ZodString>;
}> = z.object({
  service: z.string().max(2048),
  /** 调用方已有的账号会话 token：Companion 只用它登记这一次，不落盘、不注销（会话仍归调用方）。 */
  bearer: z.string().min(1).max(4096).optional(),
});

/** 一轮挂账号的进展：等待确认、已挂上，或以某个原因结束。 */
export const accountLinkLoginStateSchema: z.ZodEnum<{
  pending: "pending";
  linked: "linked";
  denied: "denied";
  expired: "expired";
  quota_reached: "quota_reached";
  environment_taken: "environment_taken";
  failed: "failed";
}> = z.enum([
  "pending",
  "linked",
  "denied",
  "expired",
  "quota_reached",
  "environment_taken",
  "failed",
]);
export type AccountLinkLoginState = z.infer<typeof accountLinkLoginStateSchema>;

export const accountLinkStatusSchema: z.ZodObject<{
  linked: z.ZodNullable<z.ZodObject<{ service: z.ZodString; accountId: z.ZodString }>>;
  login: z.ZodNullable<
    z.ZodObject<{
      state: typeof accountLinkLoginStateSchema;
      service: z.ZodString;
      userCode: z.ZodNullable<z.ZodString>;
      verificationUri: z.ZodNullable<z.ZodString>;
      expiresAt: z.ZodNullable<z.ZodNumber>;
      quota: z.ZodOptional<z.ZodNumber>;
    }>
  >;
}> = z.object({
  /** 这台电脑此刻挂着的服务与账号；没挂或已解除时为 null。 */
  linked: z.object({ service: z.string(), accountId: z.string() }).nullable(),
  /** 本次运行里最近一轮页面发起的挂账号；没有时为 null。短码等只在 `pending` 时有值。 */
  login: z
    .object({
      state: accountLinkLoginStateSchema,
      service: z.string(),
      userCode: z.string().nullable(),
      verificationUri: z.string().nullable(),
      expiresAt: z.number().int().nullable(),
      /** `quota_reached` 时账号的电脑配额。 */
      quota: z.number().int().nonnegative().optional(),
    })
    .nullable(),
});
export type AccountLinkStatus = z.infer<typeof accountLinkStatusSchema>;

/**
 * `POST /api/environment`：这台电脑的环境 id 与名字（「我的电脑」里显示的主机名）。只对本机主人开放：
 * 桌面主进程据此给工作台页面写本机环境标记、在「我的电脑」里标出自己，不自己读环境状态目录（ADR-0014）。
 */
export const LOCAL_ENVIRONMENT_PATH = "/api/environment";

export const localEnvironmentSchema: z.ZodObject<{ id: z.ZodString; name: z.ZodString }> = z.object(
  {
    id: z.string().min(1).max(128),
    name: z.string().max(256),
  },
);
export type LocalEnvironment = z.infer<typeof localEnvironmentSchema>;

/**
 * 本机环境的运行状态接口（SIGO-165，ADR-0014）：core 选择、连接日志、Companion 状态与首次启动引导。
 * 都是 `POST`、只对本机主人开放（桌面窗口、本机浏览器）；受信设备经隧道调 → 403 `owner_only`。
 */
export const CORE_STATE_PATH = "/api/core";
export const CORE_SELECT_PATH = "/api/core/select";
export const CORE_LOG_PATH = "/api/core/log";
export const CORE_POWER_PATH = "/api/core/power";
export const COMPANION_STATUS_PATH = "/api/companion";
export const ONBOARDING_PATH = "/api/onboarding";
export const ONBOARDING_COMPLETE_PATH = "/api/onboarding/complete";

/** 桌面主进程上报给 Companion 的系统睡眠/唤醒事件（SIGO-257）。 */
export const corePowerEventKindSchema: z.ZodEnum<{ suspend: "suspend"; resume: "resume" }> = z.enum(
  ["suspend", "resume"],
);
export type CorePowerEventKind = z.infer<typeof corePowerEventKindSchema>;

export const corePowerEventSchema: z.ZodObject<{
  event: typeof corePowerEventKindSchema;
  at: z.ZodNumber;
}> = z.object({
  event: corePowerEventKindSchema,
  at: z.number().int().nonnegative(),
});
export type CorePowerEvent = z.infer<typeof corePowerEventSchema>;

export const corePowerReplySchema: z.ZodObject<{
  ok: z.ZodLiteral<true>;
  state: z.ZodEnum<{ suspended: "suspended"; probing: "probing"; idle: "idle" }>;
}> = z.object({
  ok: z.literal(true),
  state: z.enum(["suspended", "probing", "idle"]),
});
export type CorePowerReply = z.infer<typeof corePowerReplySchema>;

/** `POST /api/core`：当前来源能否连上，以及本机扫描到的候选。 */
export const coreStateSchema: z.ZodObject<{
  current: typeof coreReportSchema;
  candidates: z.ZodArray<typeof coreCandidateSchema>;
}> = z.object({
  current: coreReportSchema,
  candidates: z.array(coreCandidateSchema),
});
export type CoreState = z.infer<typeof coreStateSchema>;

/** `POST /api/core/select {socket}`：socket 必须是本机候选之一。 */
export const coreSelectRequestSchema: z.ZodObject<{ socket: z.ZodString }> = z.object({
  socket: coreSocketSchema,
});

/**
 * 保存选择的结果：`selected` 已保存并切过去（连向旧 core 的流随之结束），`explicit` 表示 core 由 HC_SOCKET
 * 或启动参数固定、不能改选，`not_found` 表示该 socket 已不在本机候选里。
 */
export const coreSelectOutcomeSchema: z.ZodEnum<{
  selected: "selected";
  explicit: "explicit";
  not_found: "not_found";
}> = z.enum(["selected", "explicit", "not_found"]);
export type CoreSelectOutcome = z.infer<typeof coreSelectOutcomeSchema>;

export const coreSelectReplySchema: z.ZodObject<{ outcome: typeof coreSelectOutcomeSchema }> =
  z.object({ outcome: coreSelectOutcomeSchema });

/** 连接日志的故障范围：区分本机 core、Companion、终端 Host、机器目标与单窗格。 */
export const coreLogScopeSchema: z.ZodEnum<{
  local_core: "local_core";
  companion: "companion";
  terminal_host: "terminal_host";
  machine_target: "machine_target";
  pane: "pane";
}> = z.enum(["local_core", "companion", "terminal_host", "machine_target", "pane"]);
export type CoreLogScope = z.infer<typeof coreLogScopeSchema>;

/** 连接日志的阶段：区分建连、握手、单次 RPC、心跳探测、连接关闭、身份核对与改选。 */
export const coreLogStageSchema: z.ZodEnum<{
  connect: "connect";
  handshake: "handshake";
  rpc: "rpc";
  heartbeat: "heartbeat";
  close: "close";
  identity: "identity";
  select: "select";
}> = z.enum(["connect", "handshake", "rpc", "heartbeat", "close", "identity", "select"]);
export type CoreLogStage = z.infer<typeof coreLogStageSchema>;

/** 连接日志条目类型。 */
export const coreLogKindSchema: z.ZodEnum<{
  connected: "connected";
  unreachable: "unreachable";
  selected: "selected";
  reconnecting: "reconnecting";
  degraded: "degraded";
}> = z.enum(["connected", "unreachable", "selected", "reconnecting", "degraded"]);
export type CoreLogKind = z.infer<typeof coreLogKindSchema>;

/** 连接日志的恢复/诊断结果。 */
export const coreLogOutcomeSchema: z.ZodEnum<{
  ok: "ok";
  recovered: "recovered";
  failed: "failed";
  reconnecting: "reconnecting";
  stale: "stale";
  suspended: "suspended";
  probing: "probing";
  identity_changed: "identity_changed";
  selected: "selected";
}> = z.enum([
  "ok",
  "recovered",
  "failed",
  "reconnecting",
  "stale",
  "suspended",
  "probing",
  "identity_changed",
  "selected",
]);
export type CoreLogOutcome = z.infer<typeof coreLogOutcomeSchema>;

/** 连接日志的一条：结构化记录范围、阶段、稳定错误码、耗时、重连次数与恢复结果，排除凭据/终端内容/输入。 */
export const coreLogEntrySchema: z.ZodObject<{
  at: z.ZodNumber;
  kind: typeof coreLogKindSchema;
  detail: z.ZodString;
  scope: z.ZodOptional<typeof coreLogScopeSchema>;
  stage: z.ZodOptional<typeof coreLogStageSchema>;
  code: z.ZodOptional<z.ZodString>;
  durationMs: z.ZodOptional<z.ZodNumber>;
  attempt: z.ZodOptional<z.ZodNumber>;
  generation: z.ZodOptional<z.ZodNumber>;
  outcome: z.ZodOptional<typeof coreLogOutcomeSchema>;
}> = z.object({
  at: z.number().int(),
  kind: coreLogKindSchema,
  detail: z.string().max(512),
  scope: coreLogScopeSchema.optional(),
  stage: coreLogStageSchema.optional(),
  code: z.string().max(64).optional(),
  durationMs: z.number().int().nonnegative().optional(),
  attempt: z.number().int().nonnegative().optional(),
  generation: z.number().int().nonnegative().optional(),
  outcome: coreLogOutcomeSchema.optional(),
});
export type CoreLogEntry = z.infer<typeof coreLogEntrySchema>;

/** `POST /api/core/log`：Companion 这次启动以来的连接记录，按时间先后。 */
export const coreLogSchema: z.ZodObject<{ entries: z.ZodArray<typeof coreLogEntrySchema> }> =
  z.object({ entries: z.array(coreLogEntrySchema) });

/** `POST /api/companion`：正在服务的这个 Companion 由谁运行（桌面托管或命令行）、进程号与启动时间。 */
export const companionStatusSchema: typeof companionHolderSchema = companionHolderSchema;
export type CompanionStatus = CompanionHolder;

/** `POST /api/onboarding`（与 `/complete`）：首次启动引导是否还没走完；完成标记在环境状态目录，各客户端共用。 */
export const onboardingStateSchema: z.ZodObject<{ pending: z.ZodBoolean }> = z.object({
  pending: z.boolean(),
});
export type OnboardingState = z.infer<typeof onboardingStateSchema>;

/** 本机 core 共享控制会话的连接状态（由 Companion 统一判定，供各端消费）。 */
export const localCoreConnectionStateSchema: z.ZodEnum<{
  connecting: "connecting";
  connected: "connected";
  reconnecting: "reconnecting";
  unreachable: "unreachable";
}> = z.enum(["connecting", "connected", "reconnecting", "unreachable"]);
export type LocalCoreConnectionState = z.infer<typeof localCoreConnectionStateSchema>;

/** 目录投影的数据新鲜度：`stale` / `syncing` 表示保留上次快照但本机 core 会话仍活或正在校正。 */
export const directoryFreshnessSchema: z.ZodEnum<{
  fresh: "fresh";
  stale: "stale";
  syncing: "syncing";
}> = z.enum(["fresh", "stale", "syncing"]);
export type DirectoryFreshness = z.infer<typeof directoryFreshnessSchema>;

/** core 会话失败阶段（与 `@sigo/hc-rpc` 对齐，供连接状态和后续诊断日志共用）。 */
export const coreSessionStageSchema: z.ZodEnum<{
  connect: "connect";
  handshake: "handshake";
  rpc: "rpc";
  heartbeat: "heartbeat";
  stream: "stream";
  identity: "identity";
}> = z.enum(["connect", "handshake", "rpc", "heartbeat", "stream", "identity"]);
export type CoreSessionStage = z.infer<typeof coreSessionStageSchema>;

/** 本机 core 会话连接状态与目录新鲜度摘要（供目录响应与后续环境投影流共用）。 */
export const localCoreStatusSchema: z.ZodObject<{
  state: typeof localCoreConnectionStateSchema;
  generation: z.ZodNumber;
  freshness: typeof directoryFreshnessSchema;
  lastSyncedAt: z.ZodNullable<z.ZodNumber>;
  lastErrorStage: z.ZodOptional<z.ZodNullable<typeof coreSessionStageSchema>>;
  lastErrorCode: z.ZodOptional<z.ZodNullable<z.ZodString>>;
  attempt: z.ZodOptional<z.ZodNumber>;
  nextRetryAt: z.ZodOptional<z.ZodNullable<z.ZodNumber>>;
  suspended: z.ZodOptional<z.ZodBoolean>;
  lastRecoveredAt: z.ZodOptional<z.ZodNullable<z.ZodNumber>>;
}> = z.object({
  state: localCoreConnectionStateSchema,
  generation: z.number().int().nonnegative(),
  freshness: directoryFreshnessSchema,
  lastSyncedAt: z.number().int().nonnegative().nullable(),
  lastErrorStage: coreSessionStageSchema.nullable().optional(),
  lastErrorCode: z.string().max(64).nullable().optional(),
  attempt: z.number().int().nonnegative().optional(),
  nextRetryAt: z.number().int().nonnegative().nullable().optional(),
  suspended: z.boolean().optional(),
  lastRecoveredAt: z.number().int().nonnegative().nullable().optional(),
});
export type LocalCoreStatus = z.infer<typeof localCoreStatusSchema>;
