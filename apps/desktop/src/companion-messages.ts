import {
  accessPolicySchema,
  pendingApprovalSchema,
  ticketStatusSchema,
  trustedDeviceSchema,
} from "@sigo/access/contract";
import { z } from "zod";

// 主进程与托管 Companion（utility process）之间的消息。两端互为外部输入，都按 schema 收窄。
// 设备操作只在环境本机执行：主进程把请求转给 Companion，Companion 直接改本机 Access，不经云端。

const deviceIdSchema = z.string().regex(/^[0-9a-f]{64}$/);

/** 「账号与设备」页上的本机设备操作。 */
export const deviceActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("list") }),
  z.object({
    action: z.enum(["confirm", "revoke", "approve", "deny"]),
    deviceId: deviceIdSchema,
  }),
  z.object({ action: z.literal("policy"), policy: accessPolicySchema }),
]);
export type DeviceAction = z.infer<typeof deviceActionSchema>;

/** 环境本机的设备视图（与 Web `/api/devices` 同形，但没有「当前设备」）。 */
export const localDevicesSchema = z.object({
  policy: accessPolicySchema,
  approvals: z.array(pendingApprovalSchema),
  devices: z.array(trustedDeviceSchema),
});

const ticketSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

/** 「添加手机」：在环境本机签发、查看、作废 AddDeviceTicket。 */
export const ticketActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("issue") }),
  z.object({ action: z.enum(["status", "cancel"]), ticket: ticketSchema }),
]);
export type TicketAction = z.infer<typeof ticketActionSchema>;

/** ticket 操作的结果：issue 返回 ticket 与放进二维码的环境身份，status 返回状态，cancel 返回 done。 */
export const ticketResultSchema = z.union([
  z.object({
    ticket: ticketSchema,
    expiresAt: z.number().int(),
    environmentId: z.string(),
    fingerprint: z.string(),
  }),
  ticketStatusSchema,
  z.object({ done: z.literal(true) }),
]);
export type TicketResult = z.infer<typeof ticketResultSchema>;

/** 主进程 → Companion。 */
export const hostMessageSchema = z.union([
  z.enum(["refresh-relay", "stop"]),
  z.object({ kind: z.literal("devices"), id: z.number().int(), request: deviceActionSchema }),
  z.object({ kind: z.literal("tickets"), id: z.number().int(), request: ticketActionSchema }),
]);
export type HostMessage = z.infer<typeof hostMessageSchema>;

/** 设备操作的结果：list 返回视图，其余返回是否生效（设备或请求已不存在、已过期时为 false）。 */
export const deviceResultSchema = z.union([localDevicesSchema, z.object({ done: z.boolean() })]);
export type DeviceResult = z.infer<typeof deviceResultSchema>;

/** 已在运行的 Companion：宿主（桌面 App 或命令行）、进程号和毫秒启动时间。 */
export const companionHolderSchema = z.object({
  host: z.enum(["desktop", "cli"]),
  pid: z.number().int(),
  startedAt: z.number(),
});
export type CompanionHolder = z.infer<typeof companionHolderSchema>;

/**
 * 桌面对 Companion 的托管状态。`restarting` 包括启动中和意外退出后等待退避重启；
 * `blocked_by_cli` 表示状态目录已被另一个 Companion 持有（通常是命令行的 sigo），桌面低频重试。
 */
export const companionHostStateSchema = z.discriminatedUnion("state", [
  z.object({ state: z.enum(["running", "restarting", "stopped"]) }),
  z.object({ state: z.literal("blocked_by_cli"), holder: companionHolderSchema }),
]);
export type CompanionHostState = z.infer<typeof companionHostStateSchema>;

/** Companion → 主进程。 */
export const companionMessageSchema = z.union([
  z.enum(["ready", "devices-changed"]),
  z.object({ kind: z.literal("already-running"), holder: companionHolderSchema }),
  z.object({
    kind: z.literal("devices"),
    id: z.number().int(),
    result: deviceResultSchema.optional(),
  }),
  z.object({
    kind: z.literal("tickets"),
    id: z.number().int(),
    result: ticketResultSchema.optional(),
  }),
]);
