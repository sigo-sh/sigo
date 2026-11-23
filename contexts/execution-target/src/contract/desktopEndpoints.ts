import { z } from "zod";

import { defineEndpoint } from "@sigla/contract-kit";

import { API_BASE } from "./base";

/**
 * 桌面节点（SIGLA-2245，ADR-0262）与手机审批（SIGLA-2253），挂在 `/v1`：
 * - `enroll` / 列表 / 收紧 / 改名 / 移除走所有者会话；`enroll` 只给 `client = desktop`（403 `DESKTOP_REQUIRED`），扫码钉住与批准卡只给
 *   手机（403 `PHONE_REQUIRED`）。
 * - `claim` / `ticket` 是桌面执行器调的（碰不到设备会话 token）：凭据是 MAC 封过的 `<user_id>.<原文>.<mac>`，在请求体里；接入码、
 *   节点 ticket 原文只在 DO 里存 SHA-256、一次性，换 ticket 还要节点私钥签名。
 * 响应视图由 TS 编译器从领域类型生成（`contractConformance.test.ts` 双向守）。签名 / 公钥的密码学校验在 DO 与电脑上，这里只描述形状。
 */

const NODE_ID = "7e8f9a0b-1c2d-4e3f-8a4b-5c6d7e8f9a0b";

const T = "2026-11-20T00:00:00.000Z";

const nodeId = z.string();

const nodePath = `${API_BASE}/desktop-nodes/:id` as const;

/** 202 已转达（结论另经轮询 / WS 得知）：回空对象。 */
const accepted = z.object({});

export const desktopNodesViewSchema = z.object({
  nodes: z.array(
    z.object({
      nodeId: z.string(),
      name: z.string(),
      online: z.boolean(),
      lastSeenAt: z.string().nullable(),
      enabled: z.boolean(),
      disabledRemotely: z.boolean(),
      trusted: z.boolean(),
      approvers: z.array(z.object({ approverId: z.string(), deviceName: z.string() })),
      commands: z.array(
        z.object({
          commandId: z.string(),
          botId: z.string(),
          summary: z.string(),
          startedAt: z.string(),
          state: z.enum(["running", "exited", "killed"]),
          exitCode: z.number().nullable(),
          killedReason: z
            .enum([
              "stopped",
              "max_duration",
              "app_quit",
              "disabled",
              "removed",
              "desktop_unavailable",
              "capability_disabled",
            ])
            .nullable(),
          endedAt: z.string().nullable(),
        }),
      ),
      activity: z.array(
        z.object({
          stage: z.enum([
            "desktop_node_enrolled",
            "desktop_node_removed",
            "desktop_node_disabled",
            "desktop_trust_changed",
            "desktop_approver_changed",
            "desktop_security_incident",
          ]),
          at: z.string(),
          on: z.boolean().nullable(),
          by: z.string().nullable(),
          reason: z.string().nullable(),
          action: z.string().nullable(),
          deviceName: z.string().nullable(),
          code: z.string().nullable(),
        }),
      ),
    }),
  ),
});

export const desktopApproverPairingStatusSchema = z.enum([
  "pending",
  "added",
  "denied",
  "invalid",
  "expired",
  "unavailable",
]);

export const desktopApprovalRequestViewSchema = z.object({
  requestId: z.string(),
  nodeId: z.string(),
  nodeName: z.string(),
  actionHash: z.string(),
  content: z.object({
    botName: z.string(),
    userIntent: z.string().nullable(),
    category: z.enum(["browser", "files", "command"]),
    fields: z.array(
      z.object({
        kind: z.enum(["command", "url", "element", "text", "path", "content", "cwd"]),
        value: z.string(),
      }),
    ),
    tainted: z.boolean(),
    background: z.boolean(),
  }),
  expiresAt: z.string(),
  status: z.enum(["pending", "denied", "allowed", "closed"]),
  by: z.enum(["desktop", "phone"]).nullable(),
  byName: z.string().nullable(),
  approverId: z.string().nullable(),
});

export const EXAMPLE_DESKTOP_NODES = {
  nodes: [
    {
      nodeId: NODE_ID,
      name: "MacBook Pro",
      online: true,
      lastSeenAt: T,
      enabled: true,
      disabledRemotely: false,
      trusted: false,
      approvers: [],
      commands: [],
      activity: [],
    },
  ],
} satisfies z.input<typeof desktopNodesViewSchema>;

/** 回 60 s 一次性接入码（MAC 封过）；到上限 409 `NODE_LIMIT`；桌面能力关着 503 `DESKTOP_UNAVAILABLE`。 */
export const enrollDesktopNodeEndpoint = defineEndpoint({
  method: "POST",
  path: `${API_BASE}/desktop-nodes/enroll`,
  request: z.strictObject({ name: z.exactOptional(z.string()) }),
  response: z.object({
    nodeId: z.string(),
    name: z.string(),
    code: z.string(),
    expiresAt: z.string(),
  }),
  status: 201,
  errors: ["DESKTOP_REQUIRED", "NODE_LIMIT", "DESKTOP_UNAVAILABLE"],
  examples: [
    {
      name: "enroll",
      request: { name: "MacBook Pro" },
      response: { nodeId: NODE_ID, name: "MacBook Pro", code: "owner.code.mac", expiresAt: T },
    },
  ],
});

/** 执行器认领：接入码过期 / 重用 / 伪造 → 401 `CODE_INVALID`。回 `nodeRef`（MAC 封过的节点引用，只用于路由）。 */
export const claimDesktopNodeEndpoint = defineEndpoint({
  method: "POST",
  path: `${API_BASE}/desktop-nodes/claim`,
  request: z.strictObject({ code: z.string(), publicKey: z.string() }),
  response: z.object({ nodeId: z.string(), name: z.string(), nodeRef: z.string() }),
  status: 201,
  errors: ["CODE_INVALID"],
  examples: [
    {
      name: "claim",
      request: { code: "owner.code.mac", publicKey: "base64-ed25519-public-key" },
      response: { nodeId: NODE_ID, name: "MacBook Pro", nodeRef: "owner.node.mac" },
    },
  ],
});

/**
 * 节点私钥签 `{ nodeId, ts, nonce }` 换一次性 WS ticket（`GET /v1/ws?node=&ticket=`）。签名不过 / 过期 / 重放 → 401；父会话已结束 →
 * 401 `NODE_REMOVED`；版本过低 → 426 `APP_OUTDATED`；急停 → 503。
 */
export const desktopNodeTicketEndpoint = defineEndpoint({
  method: "POST",
  path: `${API_BASE}/desktop-nodes/ticket`,
  request: z.strictObject({
    nodeRef: z.string(),
    ts: z.number(),
    nonce: z.string(),
    signature: z.string(),
    appVersion: z.string(),
  }),
  response: z.object({ ticket: z.string() }),
  status: 201,
  errors: ["UNAUTHORIZED", "NODE_REMOVED", "APP_OUTDATED", "DESKTOP_UNAVAILABLE"],
  examples: [
    {
      name: "ticket",
      request: {
        nodeRef: "owner.node.mac",
        ts: 1_790_000_000_000,
        nonce: "nonce-0123456789ab",
        signature: "sig",
        appVersion: "1.4.0",
      },
      response: { ticket: "owner.ticket.mac" },
    },
  ],
});

/** Bot 设置「执行端」区的电脑列表（任一端会话）。 */
export const desktopNodesEndpoint = defineEndpoint({
  method: "GET",
  path: `${API_BASE}/desktop-nodes`,
  request: z.strictObject({}),
  response: desktopNodesViewSchema,
  errors: [],
  examples: [{ name: "one node", request: {}, response: EXAMPLE_DESKTOP_NODES }],
});

/** 远程关开关（只能关、打不开）。 */
export const disableDesktopNodeEndpoint = defineEndpoint({
  method: "POST",
  path: `${nodePath}/disable`,
  request: z.strictObject({ id: nodeId }),
  response: z.undefined(),
  status: 204,
  errors: ["NODE_NOT_FOUND"],
  examples: [{ name: "disable", request: { id: NODE_ID }, response: undefined }],
});

/** 停一条后台命令（收紧，任一端，SIGLA-2256）：终态随后经执行器回执落进镜像。已结束 / 不存在 → 404；电脑离线 → 409。 */
export const stopDesktopCommandEndpoint = defineEndpoint({
  method: "POST",
  path: `${nodePath}/commands/:commandId/stop`,
  request: z.strictObject({ id: nodeId, commandId: z.string() }),
  response: accepted,
  status: 202,
  errors: ["COMMAND_NOT_FOUND", "NODE_OFFLINE"],
  examples: [{ name: "stop", request: { id: NODE_ID, commandId: "cmd-1" }, response: {} }],
});

/** 远程关信任（只能关：`trusted` 只认 `false`）；节点离线 → 409（本机 main 是权威）。 */
export const revokeDesktopTrustEndpoint = defineEndpoint({
  method: "POST",
  path: `${nodePath}/trust`,
  request: z.strictObject({ id: nodeId, trusted: z.literal(false) }),
  response: z.undefined(),
  status: 204,
  errors: ["NODE_NOT_FOUND", "NODE_OFFLINE"],
  examples: [{ name: "revoke", request: { id: NODE_ID, trusted: false }, response: undefined }],
});

/**
 * 手机扫码后把审批公钥钉到这台电脑（经 DO 转发，电脑上验 `mac` + 加固确认后才写入）。回 202 `{ pairingId, approverId }`，结论由结果页
 * 轮询。公钥不对 → 400；电脑离线 → 409。
 */
export const pairDesktopApproverEndpoint = defineEndpoint({
  method: "POST",
  path: `${nodePath}/approvers`,
  request: z.strictObject({
    id: nodeId,
    approverPubKey: z.string(),
    deviceName: z.string(),
    mac: z.string(),
  }),
  response: z.object({ pairingId: z.string(), approverId: z.string() }),
  status: 202,
  errors: ["PHONE_REQUIRED", "NODE_NOT_FOUND", "NODE_OFFLINE"],
  examples: [
    {
      name: "pair",
      request: { id: NODE_ID, approverPubKey: "pub", deviceName: "iPhone", mac: "a".repeat(43) },
      response: { pairingId: "pairing-1", approverId: "approver-1" },
    },
  ],
});

/** 扫码钉住的结论（`pending` / 终态）。 */
export const desktopApproverPairingEndpoint = defineEndpoint({
  method: "GET",
  path: `${nodePath}/approver-pairings/:pairingId`,
  request: z.strictObject({ id: nodeId, pairingId: z.string() }),
  response: z.object({ status: desktopApproverPairingStatusSchema }),
  errors: ["PAIRING_NOT_FOUND"],
  examples: [
    {
      name: "pending",
      request: { id: NODE_ID, pairingId: "pairing-1" },
      response: { status: "pending" },
    },
  ],
});

/** 删这台电脑上的某部审批手机（收紧，任一端）。 */
export const removeDesktopApproverEndpoint = defineEndpoint({
  method: "DELETE",
  path: `${nodePath}/approvers/:approverId`,
  request: z.strictObject({ id: nodeId, approverId: z.string() }),
  response: z.undefined(),
  status: 204,
  errors: ["NODE_NOT_FOUND", "APPROVER_NOT_FOUND"],
  examples: [
    { name: "remove", request: { id: NODE_ID, approverId: "approver-1" }, response: undefined },
  ],
});

/** 手机批准卡（SIGLA-2253，规格 §4.3）：`approverId = null` 表示这部手机不是那台电脑的审批手机（卡只读）。 */
export const desktopApprovalEndpoint = defineEndpoint({
  method: "GET",
  path: `${API_BASE}/desktop-approvals/:requestId`,
  request: z.strictObject({ requestId: z.string() }),
  response: desktopApprovalRequestViewSchema,
  errors: ["PHONE_REQUIRED", "APPROVAL_NOT_FOUND"],
  examples: [
    {
      name: "pending",
      request: { requestId: "req-1" },
      response: {
        requestId: "req-1",
        nodeId: NODE_ID,
        nodeName: "MacBook Pro",
        actionHash: "hash",
        content: {
          botName: "Scout",
          userIntent: null,
          category: "command",
          fields: [{ kind: "command", value: "ls" }],
          tainted: false,
          background: false,
        },
        expiresAt: T,
        status: "pending",
        by: null,
        byName: null,
        approverId: "approver-1",
      },
    },
  ],
});

/**
 * 手机签名后的批准 / 拒绝，DO 原样转给电脑验签（五项校验在执行器）。回 202 = 已转达；已有结论 → 409 `ALREADY_RESOLVED`；电脑离线 →
 * 409 `NODE_OFFLINE`；不是这台电脑的审批手机 → 403 `NOT_APPROVER`。
 */
export const submitDesktopApprovalEndpoint = defineEndpoint({
  method: "POST",
  path: `${API_BASE}/desktop-approvals/:requestId`,
  request: z.strictObject({
    requestId: z.string(),
    approverId: z.string(),
    decision: z.enum(["allow_once", "deny"]),
    ts: z.number(),
    signature: z.string(),
  }),
  response: accepted,
  status: 202,
  errors: [
    "PHONE_REQUIRED",
    "NOT_APPROVER",
    "APPROVAL_NOT_FOUND",
    "ALREADY_RESOLVED",
    "NODE_OFFLINE",
  ],
  examples: [
    {
      name: "allow",
      request: {
        requestId: "req-1",
        approverId: "approver-1",
        decision: "allow_once",
        ts: 1_790_000_000_000,
        signature: "s".repeat(86),
      },
      response: {},
    },
  ],
});

/** 改名（三端都能发）：所有者内唯一，重名自动加 `(2)` / `(3)`；回实际生效的名字。 */
export const renameDesktopNodeEndpoint = defineEndpoint({
  method: "PATCH",
  path: nodePath,
  request: z.strictObject({ id: nodeId, name: z.string() }),
  response: z.object({ name: z.string() }),
  errors: ["NODE_NOT_FOUND"],
  examples: [
    { name: "rename", request: { id: NODE_ID, name: "Work Mac" }, response: { name: "Work Mac" } },
  ],
});

/** 移除这台电脑（父会话随之结束）。 */
export const removeDesktopNodeEndpoint = defineEndpoint({
  method: "DELETE",
  path: nodePath,
  request: z.strictObject({ id: nodeId }),
  response: z.undefined(),
  status: 204,
  errors: ["NODE_NOT_FOUND"],
  examples: [{ name: "remove", request: { id: NODE_ID }, response: undefined }],
});
