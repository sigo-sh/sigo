import {
  accessPolicySchema,
  pendingApprovalSchema,
  ticketStatusSchema,
  trustedDeviceSchema,
} from "@sigo/access/contract";
import { companionHolderSchema } from "@sigo/environment/contract";
import { z } from "zod";

// 主进程与托管 Companion（utility process）之间的宿主消息（ADR-0014）。两端互为外部输入，都按 schema 收窄。
// 只剩生命周期（ready / stop / already-running）、中继与 core 切换，以及设备与「添加手机」的本机操作
// （SIGO-166 移进 API 后删除）。接管、查看、焦点、在场都由窗口作为 Companion 的普通客户端经 API 完成。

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
  // switch-core：换了 core 选择，Companion 中止连向旧 core 的流，下次连接重新取来源。
  z.enum(["refresh-relay", "switch-core", "stop"]),
  z.object({ kind: z.literal("devices"), id: z.number().int(), request: deviceActionSchema }),
  z.object({ kind: z.literal("tickets"), id: z.number().int(), request: ticketActionSchema }),
]);
export type HostMessage = z.infer<typeof hostMessageSchema>;

/** 设备操作的结果：list 返回视图，其余返回是否生效（设备或请求已不存在、已过期时为 false）。 */
export const deviceResultSchema = z.union([localDevicesSchema, z.object({ done: z.boolean() })]);
export type DeviceResult = z.infer<typeof deviceResultSchema>;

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
