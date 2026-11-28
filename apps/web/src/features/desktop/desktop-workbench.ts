import {
  accessPolicySchema,
  pendingApprovalSchema,
  readAddDeviceLink,
  ticketStatusSchema,
  trustedDeviceSchema,
  type AccessPolicy,
} from "@sigo/access/contract";
import { accountProviderSchema } from "@sigo/accounts/contract";
import { coreCandidateSchema, coreReportSchema } from "@sigo/environment/contract";
import { accountEnvironmentsSchema, type DeviceKey } from "@sigo/relay/contract";
import { z } from "zod";

/** 「账号与设备」页上的本机设备操作；由主进程转给本机 Companion 执行。 */
export type DesktopDeviceAction =
  | { action: "list" }
  | { action: "confirm" | "revoke" | "approve" | "deny"; deviceId: string }
  | { action: "policy"; policy: AccessPolicy };

export interface DesktopWorkbench {
  /** 本机的环境 id（主进程经 preload 给出，未校验）；工作台按它打开本机的 `/computers/$environmentId`。 */
  environmentId: unknown;
  /** 所配的账号服务 origin（未校验，未配置时 undefined）；经中继打开其他电脑时连它（SIGO-167）。 */
  service: unknown;
  /** 这台电脑的名字（未校验）：经中继接入其他电脑时自报的设备名。 */
  deviceName: unknown;
  /** `inset`：macOS 窗口没有系统标题栏，红绿灯压在页面左上角，页面要留位置并给出拖动区。 */
  titleBar: "inset" | "native";
  /** 主进程截获的快捷键 id（未校验）；返回取消订阅。 */
  onShortcut(listener: (id: unknown) => void): () => void;
  discover(): Promise<unknown>;
  account(): Promise<unknown>;
  signIn(provider: string): Promise<void>;
  cancelSignIn(): Promise<void>;
  signOut(): Promise<void>;
  /** 「我的电脑」；未登录时为 undefined。 */
  environments(): Promise<unknown>;
  /**
   * 经中继打开账号下其他电脑要的账号材料（SIGO-167）：账号 Bearer 不出主进程。`credential` 回账号 JWT 或
   * null（未登录）；`grant` 回 `{grant}` 或 `{refused: "not_in_account"}`。
   */
  relay: {
    credential(): Promise<unknown>;
    grant(environmentId: string, key: DeviceKey): Promise<unknown>;
  };
  devices(request: DesktopDeviceAction): Promise<unknown>;
  /** 本机 Companion 的托管状态。 */
  companion: { state(): Promise<unknown> };
  /** 托管状态变化时回调；返回取消订阅。 */
  onCompanionChange(listener: () => void): () => void;
  /** core 选择：当前来源与本机候选；保存选择后主进程重新载入工作台。 */
  core: {
    state(): Promise<unknown>;
    select(socket: string): Promise<unknown>;
    /** 连接日志：工作台读本机 core 的成败记录。 */
    log(): Promise<unknown>;
  };
  /** 首次启动引导：是否还要显示；走完后记下，之后的启动直接进工作台。 */
  onboarding: { state(): Promise<unknown>; complete(): Promise<unknown> };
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

/** 读 preload 给出的桌面 bridge；只在启动入口和 router context 识别壳时调用。构建期预渲染没有 `window`。 */
export function readDesktopBridge(): DesktopWorkbench | undefined {
  return typeof window === "undefined" ? undefined : window.desktopWorkbench;
}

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

/** 桌面 core 状态：当前来源能否连上，以及本机扫描到的候选。 */
export const desktopCoreSchema = z.object({
  current: coreReportSchema,
  candidates: z.array(coreCandidateSchema),
});
export type DesktopCore = z.infer<typeof desktopCoreSchema>;
export type DesktopCoreCandidate = DesktopCore["candidates"][number];

/** 保存选择的结果：explicit 表示设了 HC_SOCKET，not_found 表示该 socket 已不在本机候选里。 */
export const coreSelectOutcomeSchema = z.enum(["selected", "explicit", "not_found"]);

/** 开机启动开关的当前值（以系统登录项为准）。 */
export const desktopLoginItemSchema = z.object({ openAtLogin: z.boolean() });

/** 连接日志：工作台读本机 core 的成败（连上、连不上、改选），按时间先后。 */
export const coreLogSchema = z.array(
  z.object({
    at: z.number().int(),
    kind: z.enum(["connected", "unreachable", "selected"]),
    detail: z.string(),
  }),
);
export type CoreLogEntry = z.infer<typeof coreLogSchema>[number];

/** 首次启动引导是否还没走完。 */
export const desktopOnboardingSchema = z.object({ pending: z.boolean() });
