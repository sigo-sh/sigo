import {
  OWNER_ACCESS_PATHS,
  ownerDeviceActionSchema,
  ownerPolicySchema,
  ownerTicketSchema,
  type IssuedTicket,
  type OwnerDevices,
} from "@sigo/access/contract";
import type { Access } from "@sigo/access/server";

// 本机主人管理 Access（ADR-0014）：设备列表、「是我」、撤销、解除撤销、批准与拒绝、「新设备需批准」开关，
// 以及「添加手机」的 AddDeviceTicket。本机主人已由传输层认证，不要设备证明；语义与 `sigo devices` 同一组
// Access 方法（同一事务删会话与推送登记），撤销还会立即中止本进程里该设备打开着的连接。

export interface OwnerAccessOptions {
  access: Access;
  /** 签一张 AddDeviceTicket，连同二维码要的环境身份与电脑名。 */
  issueTicket(): Promise<IssuedTicket>;
}

/** 处理结果：状态码与 JSON 回复体。 */
export interface OwnerAccessReply {
  status: number;
  body: object;
}

const ok = (body: object): OwnerAccessReply => ({ status: 200, body });
const fail = (status: number, error: string): OwnerAccessReply => ({ status, body: { error } });
const invalid = fail(400, "invalid_request");

function devicesOf(access: Access): OwnerDevices {
  return {
    policy: access.policy(),
    approvals: access.pendingApprovals(),
    devices: access.listDevices(),
    revoked: access.revokedDevices(),
  };
}

/** 对一台设备或一个请求的操作：false 表示设备或请求已不存在（或请求已过期）。 */
const DEVICE_ACTIONS: Record<
  string,
  { run(access: Access, deviceId: string): boolean; missing: string }
> = {
  [OWNER_ACCESS_PATHS.confirm]: {
    run: (access, id) => access.confirmLocalDevice(id),
    missing: "unknown_device",
  },
  [OWNER_ACCESS_PATHS.revoke]: {
    // 只撤销列表里的设备：Access 撤销不存在的标识时仍会记进撤销表（预先封禁），本机主人端点不做这件事。
    run: (access, id) =>
      access.listDevices().some((device) => device.id === id) && access.revokeLocalDevice(id),
    missing: "unknown_device",
  },
  [OWNER_ACCESS_PATHS.restore]: {
    run: (access, id) => access.restoreLocalDevice(id),
    missing: "unknown_device",
  },
  [OWNER_ACCESS_PATHS.approve]: {
    run: (access, id) => access.approveLocal(id),
    missing: "unknown_request",
  },
  [OWNER_ACCESS_PATHS.deny]: {
    run: (access, id) => access.denyLocal(id),
    missing: "unknown_request",
  },
};

/**
 * 本机主人的 `/api/access/*`；不是这组端点时返回 undefined。请求体已读成 `unknown`，在这里按 schema 收窄。
 */
export async function handleOwnerAccess(
  path: string,
  body: unknown,
  options: OwnerAccessOptions,
): Promise<OwnerAccessReply | undefined> {
  const { access } = options;
  if (path === OWNER_ACCESS_PATHS.devices) return ok(devicesOf(access));
  const action = DEVICE_ACTIONS[path];
  if (action) {
    const parsed = ownerDeviceActionSchema.safeParse(body);
    if (!parsed.success) return invalid;
    return action.run(access, parsed.data.deviceId)
      ? ok({ done: true })
      : fail(404, action.missing);
  }
  switch (path) {
    case OWNER_ACCESS_PATHS.policy: {
      const parsed = ownerPolicySchema.safeParse(body);
      if (!parsed.success) return invalid;
      access.setLocalPolicy(parsed.data.policy);
      return ok({ policy: parsed.data.policy });
    }
    case OWNER_ACCESS_PATHS.issueTicket:
      return ok(await options.issueTicket());
    case OWNER_ACCESS_PATHS.ticketStatus: {
      const parsed = ownerTicketSchema.safeParse(body);
      if (!parsed.success) return invalid;
      return ok(access.ticketStatus(parsed.data.ticket));
    }
    case OWNER_ACCESS_PATHS.cancelTicket: {
      const parsed = ownerTicketSchema.safeParse(body);
      if (!parsed.success) return invalid;
      access.cancelTicket(parsed.data.ticket);
      return ok({ done: true });
    }
    default:
      return undefined;
  }
}
