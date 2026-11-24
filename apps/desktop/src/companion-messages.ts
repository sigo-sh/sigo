import {
  accessPolicySchema,
  pendingApprovalSchema,
  trustedDeviceSchema,
} from "@herdbeat/access/contract";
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

/** 主进程 → Companion。 */
export const hostMessageSchema = z.union([
  z.enum(["refresh-relay", "stop"]),
  z.object({ kind: z.literal("devices"), id: z.number().int(), request: deviceActionSchema }),
]);
export type HostMessage = z.infer<typeof hostMessageSchema>;

/** 设备操作的结果：list 返回视图，其余返回是否生效（设备或请求已不存在、已过期时为 false）。 */
export const deviceResultSchema = z.union([localDevicesSchema, z.object({ done: z.boolean() })]);
export type DeviceResult = z.infer<typeof deviceResultSchema>;

/** Companion → 主进程。 */
export const companionMessageSchema = z.union([
  z.enum(["ready", "devices-changed"]),
  z.object({
    kind: z.literal("devices"),
    id: z.number().int(),
    result: deviceResultSchema.optional(),
  }),
]);
