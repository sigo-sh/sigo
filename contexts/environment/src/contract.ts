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
type RepositoryProjectionSchema = z.ZodObject<{
  branch: z.ZodNullable<z.ZodString>;
  head: z.ZodNullable<z.ZodString>;
  behind: z.ZodNullable<z.ZodNumber>;
  worktrees: z.ZodArray<RepositoryWorktreeSchema>;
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
 * Space 所在仓库的投影（ADR-0009）：由环境用只读 git 算出，随布局投影下发。
 * `branch` 是主工作树当前分支，分离 HEAD 时为 null，此时 `head` 是短提交号；
 * `behind` 是本地上游跟踪引用领先 HEAD 的提交数，没有上游时为 null；
 * `worktrees` 是 `git worktree list` 的全部工作树，主工作树在第一个。
 */
export const repositoryProjectionSchema: RepositoryProjectionSchema = z.object({
  branch: repositoryBranch,
  head: z.string().min(1).max(64).nullable(),
  behind: z.number().int().nonnegative().nullable(),
  worktrees: z.array(repositoryWorktreeSchema).max(256),
});
export type RepositoryProjection = z.infer<typeof repositoryProjectionSchema>;

/**
 * 本机主人在本机工作台页面里把这台电脑挂到账号（与 `sigo login` 同一实现：设备码换一次账号会话，
 * 用环境身份登记 EnvironmentLink）。`POST /api/account/link {service}` 开始一轮（替掉进行中的那轮），
 * `POST /api/account/link/status` 读当前状态。只对本机主人开放。
 */
export const ACCOUNT_LINK_PATH = "/api/account/link";
export const ACCOUNT_LINK_STATUS_PATH = "/api/account/link/status";

export const accountLinkRequestSchema: z.ZodObject<{ service: z.ZodString }> = z.object({
  service: z.string().max(2048),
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
    })
    .nullable(),
});
export type AccountLinkStatus = z.infer<typeof accountLinkStatusSchema>;
