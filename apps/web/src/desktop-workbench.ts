import {
  accessPolicySchema,
  pendingApprovalSchema,
  readAddDeviceLink,
  ticketStatusSchema,
  trustedDeviceSchema,
  type AccessPolicy,
} from "@sigo/access/contract";
import { accountProviderSchema } from "@sigo/accounts/contract";
import { accountEnvironmentsSchema } from "@sigo/relay/contract";
import { z } from "zod";

/** 「账号与设备」页上的本机设备操作；由主进程转给本机 Companion 执行。 */
export type DesktopDeviceAction =
  | { action: "list" }
  | { action: "confirm" | "revoke" | "approve" | "deny"; deviceId: string }
  | { action: "policy"; policy: AccessPolicy };

interface DesktopWorkbench {
  discover(): Promise<unknown>;
  account(): Promise<unknown>;
  signIn(provider: string): Promise<void>;
  cancelSignIn(): Promise<void>;
  signOut(): Promise<void>;
  /** 「我的电脑」；未登录时为 undefined。 */
  environments(): Promise<unknown>;
  devices(request: DesktopDeviceAction): Promise<unknown>;
  /** 本机 Companion 的托管状态。 */
  companion: { state(): Promise<unknown> };
  /** 托管状态变化时回调；返回取消订阅。 */
  onCompanionChange(listener: () => void): () => void;
  /** core 选择：当前来源与本机候选；保存选择后主进程重新载入工作台。 */
  core: { state(): Promise<unknown>; select(socket: string): Promise<unknown> };
  /** 「添加手机」：签一张新码（作废上一张）、查看当前码、关掉时作废。 */
  addPhone: { start(): Promise<unknown>; status(): Promise<unknown>; stop(): Promise<void> };
  /** 「开机时在后台启动 Sigo」：读写系统登录项。 */
  loginItem: { state(): Promise<unknown>; set(openAtLogin: boolean): Promise<unknown> };
  /** 开机启动开关随账号自动改变时回调；返回取消订阅。 */
  onLoginItemChange(listener: () => void): () => void;
  /** 主进程账号状态变化时回调；返回取消订阅。 */
  onAccountChange(listener: () => void): () => void;
  /** 有新设备、新请求或设备操作完成时回调；返回取消订阅。 */
  onDevicesChange(listener: () => void): () => void;
}

declare global {
  interface Window {
    desktopWorkbench?: DesktopWorkbench;
  }
}

export const desktopWorkbench = window.desktopWorkbench;

/** 桌面主进程经 IPC 给出的账号状态（不含凭据）；渲染端仍按外部输入校验。 */
export const desktopAccountSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("unavailable") }),
  z.object({
    kind: z.literal("signed_out"),
    providers: z.array(accountProviderSchema),
    failed: z.enum(["sign_in_failed", "service_unreachable"]).optional(),
    /** 这台电脑已挂到账号（如 `sigo login`），但桌面没有账号会话。 */
    linked: z.object({ server: z.string() }).optional(),
  }),
  z.object({ kind: z.literal("signing_in"), provider: accountProviderSchema }),
  z.object({
    kind: z.literal("signed_in"),
    account: z.object({ name: z.string(), email: z.string() }),
    provider: accountProviderSchema.optional(),
    server: z.string(),
    link: z.enum(["linked", "quota_reached", "environment_taken", "failed"]),
    quota: z.number().int().positive().optional(),
  }),
]);
export type DesktopAccountState = z.infer<typeof desktopAccountSchema>;

/** 「我的电脑」：账号下的电脑与配额，`self` 是这台电脑。 */
export const desktopEnvironmentsSchema = accountEnvironmentsSchema
  .extend({
    environments: z.array(
      accountEnvironmentsSchema.shape.environments.element.extend({ self: z.boolean() }),
    ),
  })
  .optional();
export type DesktopEnvironments = NonNullable<z.infer<typeof desktopEnvironmentsSchema>>;

/** 环境本机的设备视图：开关、等待批准的请求与能访问这台电脑的设备。 */
export const localDevicesSchema = z.object({
  policy: accessPolicySchema,
  approvals: z.array(pendingApprovalSchema),
  devices: z.array(trustedDeviceSchema),
});
export type LocalDevices = z.infer<typeof localDevicesSchema>;

/** 设备操作的结果：设备或请求已不存在、已过期时 done 为 false。 */
export const deviceActionResultSchema = z.object({ done: z.boolean() });

/** 「添加手机」二维码：要画出来的链接（必须是合法的添加设备链接）与毫秒到期时间；未登录时不可用。 */
export const addPhoneCodeSchema = z.union([
  z.object({
    link: z.string().refine((link) => readAddDeviceLink(link) !== undefined),
    expiresAt: z.number().int(),
  }),
  z.object({ unavailable: z.literal("signed_out") }),
]);
export type AddPhoneCode = z.infer<typeof addPhoneCodeSchema>;

/** 当前二维码的状态；主进程没有码时为 undefined。 */
export const addPhoneStatusSchema = ticketStatusSchema.optional();

const coreSourceSchema = z.object({
  /** explicit：HC_SOCKET；selected：保存的选择；scanned：本机扫描。 */
  kind: z.enum(["explicit", "selected", "scanned"]),
  sockets: z.array(z.string()),
});

/** 桌面 core 状态：当前来源能否连上，以及本机扫描到的候选。 */
export const desktopCoreSchema = z.object({
  current: z.discriminatedUnion("state", [
    z.object({
      source: coreSourceSchema,
      state: z.literal("reachable"),
      coreIds: z.array(z.string()),
    }),
    z.object({ source: coreSourceSchema, state: z.literal("unreachable") }),
  ]),
  candidates: z.array(
    z.discriminatedUnion("state", [
      z.object({
        socket: z.string(),
        state: z.literal("reachable"),
        coreId: z.string(),
        terminals: z.number().int().nonnegative(),
      }),
      z.object({ socket: z.string(), state: z.literal("unreachable") }),
    ]),
  ),
});
export type DesktopCore = z.infer<typeof desktopCoreSchema>;
export type DesktopCoreCandidate = DesktopCore["candidates"][number];

/** 保存选择的结果：explicit 表示设了 HC_SOCKET，not_found 表示该 socket 已不在本机候选里。 */
export const coreSelectOutcomeSchema = z.enum(["selected", "explicit", "not_found"]);

/** 开机启动开关的当前值（以系统登录项为准）。 */
export const desktopLoginItemSchema = z.object({ openAtLogin: z.boolean() });

/** 已在运行的 Companion：宿主、进程号与毫秒启动时间。 */
const companionHolderSchema = z.object({
  host: z.enum(["desktop", "cli"]),
  pid: z.number().int(),
  startedAt: z.number(),
});

/** 桌面对 Companion 的托管状态；blocked_by_cli 时带上已在运行的那个 Companion。 */
export const desktopCompanionSchema = z.discriminatedUnion("state", [
  z.object({ state: z.enum(["running", "restarting", "stopped"]) }),
  z.object({ state: z.literal("blocked_by_cli"), holder: companionHolderSchema }),
]);
export type DesktopCompanionState = z.infer<typeof desktopCompanionSchema>;
