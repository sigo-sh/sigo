import {
  accessPolicySchema,
  pendingApprovalSchema,
  ticketStatusSchema,
  trustedDeviceSchema,
} from "@sigo/access/contract";
import { companionHolderSchema } from "@sigo/environment/contract";
import {
  controlHolderSchema,
  MAX_VIEWERS,
  terminalReferenceSchema,
} from "@sigo/terminals/contract";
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

/** 工作台直连 core 接管或放下的终端（core + 地址）。 */
export const computerControlSchema = terminalReferenceSchema
  .pick({ coreId: true, address: true })
  .extend({ held: z.boolean() });
export type ComputerControl = z.infer<typeof computerControlSchema>;

/** 某台设备经 Companion 接管（holder）或放下（null）的终端：工作台的控制胶囊据此写出设备名。 */
export const deviceControlSchema = terminalReferenceSchema
  .pick({ coreId: true, address: true })
  .extend({ holder: controlHolderSchema.nullable() });
export type DeviceControl = z.infer<typeof deviceControlSchema>;

const timestampSchema = z.number().int().nonnegative();

/**
 * 在场投影的一段：某个终端此刻经这一方（工作台或 Companion）查看的各方，空数组是没人在看了。
 * 两边互相转告，合起来就是这台环境上的在场投影。
 */
export const terminalViewersSchema = terminalReferenceSchema
  .pick({ coreId: true, address: true })
  .extend({ viewers: z.array(controlHolderSchema).max(MAX_VIEWERS) });
export type TerminalViewers = z.infer<typeof terminalViewersSchema>;

/** 工作台最后聚焦的终端（core + 地址；没有为 null）与聚焦起点：接力用。 */
export const desktopFocusSchema = z.object({
  terminal: terminalReferenceSchema.pick({ coreId: true, address: true }).nullable(),
  since: timestampSchema,
});
export type DesktopFocus = z.infer<typeof desktopFocusSchema>;

/** 电脑锁屏 / 空闲（away）或用户回来，与发生时间：接力用。 */
export const desktopPresenceSchema = z.object({ away: z.boolean(), at: timestampSchema });
export type DesktopPresence = z.infer<typeof desktopPresenceSchema>;

/** 主进程 → Companion。 */
export const hostMessageSchema = z.union([
  // switch-core：换了 core 选择，Companion 中止连向旧 core 的流，下次连接重新取来源。
  z.enum(["refresh-relay", "switch-core", "stop"]),
  z.object({ kind: z.literal("devices"), id: z.number().int(), request: deviceActionSchema }),
  z.object({ kind: z.literal("tickets"), id: z.number().int(), request: ticketActionSchema }),
  // 工作台接管终端时告诉 Companion，经中继查看的设备显示「这台电脑」在操作。
  computerControlSchema.extend({ kind: z.literal("computer-control") }),
  // 工作台正在查看的终端：经中继查看的设备在标签栏看到「这台电脑正在查看」。
  terminalViewersSchema.extend({ kind: z.literal("computer-viewers") }),
  // 接力：工作台焦点与电脑离开状态，Companion 据此在 Inbox 流里带上接力条目。
  desktopFocusSchema.extend({ kind: z.literal("desktop-focus") }),
  desktopPresenceSchema.extend({ kind: z.literal("desktop-presence") }),
]);
export type HostMessage = z.infer<typeof hostMessageSchema>;

/** 设备操作的结果：list 返回视图，其余返回是否生效（设备或请求已不存在、已过期时为 false）。 */
export const deviceResultSchema = z.union([localDevicesSchema, z.object({ done: z.boolean() })]);
export type DeviceResult = z.infer<typeof deviceResultSchema>;

/** Companion → 主进程。 */
export const companionMessageSchema = z.union([
  z.enum(["ready", "devices-changed"]),
  z.object({ kind: z.literal("already-running"), holder: companionHolderSchema }),
  deviceControlSchema.extend({ kind: z.literal("device-control") }),
  // 设备经 Companion 查看的终端：工作台标签栏据此写「iPhone 正在查看」。
  terminalViewersSchema.extend({ kind: z.literal("device-viewers") }),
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
