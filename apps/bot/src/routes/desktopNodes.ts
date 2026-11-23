import { Hono, type Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";

import { mountEndpoint } from "@sigla/contract-kit/hono";
import {
  claimDesktopNodeEndpoint,
  desktopApprovalEndpoint,
  desktopApproverPairingEndpoint,
  desktopNodesEndpoint,
  desktopNodeTicketEndpoint,
  disableDesktopNodeEndpoint,
  enrollDesktopNodeEndpoint,
  pairDesktopApproverEndpoint,
  removeDesktopApproverEndpoint,
  removeDesktopNodeEndpoint,
  renameDesktopNodeEndpoint,
  revokeDesktopTrustEndpoint,
  stopDesktopCommandEndpoint,
  submitDesktopApprovalEndpoint,
} from "@sigla/execution-target/contract";
import { openDesktopNodeToken, sealDesktopNodeToken } from "@sigla/execution-target/server";

import type { BotEnv } from "../app";
import { domainInput } from "../http";
import { readBotAccess } from "../platform/botConfig";
import { readDesktopNodeKey, readDesktopNodeRefKeys } from "../platform/modelCredential";
import { open, openFor, ownerStub, requireOpen, sessionOnly, unauthenticated } from "./session";

// 桌面节点的接入、换 ticket 与收紧（SIGLA-2245，ADR-0262，规格 §2）。
//
// - `enroll` / 列表 / 收紧走会话；`claim` / `ticket` 不带 Bearer（执行器碰不到设备会话 token），凭据是 MAC 封过的
//   `<user_id>.<原文>.<mac>`：Worker 先验 MAC 再 `getByName`，伪造前缀到不了任意名字的 DO（同聊天 ticket）。
// - 接入码、节点 ticket 原文只在 DO 里存 SHA-256、一次性；节点引用（`nodeRef`）只用于路由，换 ticket 还要节点私钥签名。

const EnrollSchema = z.strictObject({ name: z.string().max(200).optional() });
/** 改名（规格 §2 / §10.1）：所有者内唯一由 DO 算（重名自动加序号），这里只挡形状。 */
const RenameSchema = z.strictObject({ name: z.string().trim().min(1).max(200) });
const ClaimSchema = z.strictObject({
  code: z.string().min(1).max(256),
  publicKey: z.string().min(1).max(64),
});
const TicketSchema = z.strictObject({
  nodeRef: z.string().min(1).max(256),
  ts: z.int().nonnegative(),
  nonce: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/),
  signature: z.string().min(1).max(128),
  appVersion: z.string().min(1).max(64),
});
/** 扫码钉住回传（规格 §4.4）：公钥 / `mac` 的密码学校验在 DO（公钥形状）与电脑（`mac`）。 */
const PairApproverSchema = z.strictObject({
  approverPubKey: z.string().min(1).max(128),
  deviceName: z.string().max(200),
  mac: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
});

/** 手机批准（规格 §4.4）：签名的密码学校验在电脑上，这里只挡形状。 */
const SubmitApprovalSchema = z.strictObject({
  approverId: z.string().min(1).max(128),
  decision: z.enum(["allow_once", "deny"]),
  ts: z.int().nonnegative(),
  signature: z.string().regex(/^[A-Za-z0-9_-]{86}$/),
});

/** 节点 MAC 封过的引用 / 接入码 → 所有者 DO；伪造前缀到不了 `getByName`（同聊天 ticket）。 */
async function openToken(c: Context<BotEnv>, token: string, invalid: string) {
  const key = await readDesktopNodeKey(c.env);
  const opened = await openDesktopNodeToken(key, token);
  if (opened === null) throw new HTTPException(401, { message: invalid });
  requireOpen(await readBotAccess(c.env.BOT_CONFIG));
  return { key, opened };
}

/** 依次用各把 key 验节点引用（当前根在前，轮换窗口里旧根在后）；都不过 → null。 */
async function openNodeRef(
  keys: readonly CryptoKey[],
  nodeRef: string,
): Promise<{ readonly userId: string; readonly raw: string } | null> {
  for (const key of keys) {
    const opened = await openDesktopNodeToken(key, nodeRef);
    if (opened !== null) return opened;
  }
  return null;
}

export const desktopNodeRoutes = new Hono<BotEnv>();

/** `{ name? }`：仅 `client = desktop` 会话；回 60 s 一次性接入码。 */
mountEndpoint(
  desktopNodeRoutes,
  enrollDesktopNodeEndpoint,
  async (input, c) => {
    const { owner, stub } = ownerStub(c);
    if (!owner.sessionId) throw new HTTPException(401, { message: "SESSION_INVALID" });
    const { name } = domainInput(EnrollSchema, input);
    const result = await stub.executionTarget().enrollDesktopNode(owner, name ?? "");
    if (!result.ok) {
      if (result.error === "node_limit") throw new HTTPException(409, { message: "NODE_LIMIT" });
      if (result.error === "client_not_desktop")
        throw new HTTPException(403, { message: "DESKTOP_REQUIRED" });
      throw new HTTPException(503, { message: "DESKTOP_UNAVAILABLE" });
    }
    const key = await readDesktopNodeKey(c.env);
    return {
      nodeId: result.nodeId,
      name: result.name,
      code: await sealDesktopNodeToken(key, owner.userId, result.code),
      expiresAt: result.expiresAt,
    };
  },
  openFor("desktop", "DESKTOP_REQUIRED"),
);

/** `{ code, publicKey }`：执行器认领；接入码过期 / 重用 / 伪造 → 401。 */
mountEndpoint(
  desktopNodeRoutes,
  claimDesktopNodeEndpoint,
  async (input, c) => {
    const { code, publicKey } = domainInput(ClaimSchema, input);
    const { key, opened } = await openToken(c, code, "CODE_INVALID");
    const claimed = await c.env.BOT_OWNER.getByName(opened.userId)
      .executionTarget()
      .claimDesktopNode(opened.raw, publicKey);
    if (claimed === null) throw new HTTPException(401, { message: "CODE_INVALID" });
    return {
      nodeId: claimed.nodeId,
      name: claimed.name,
      nodeRef: await sealDesktopNodeToken(key, opened.userId, claimed.nodeId),
    };
  },
  unauthenticated,
);

/**
 * `{ nodeRef, ts, nonce, signature, appVersion }`：节点私钥签 `{ nodeId, ts, nonce }` 换一次性 WS ticket。签名不过 / 过期 / 重放 → 401；
 * 父会话已结束 → 401 `NODE_REMOVED`（节点已移除）；版本过低 → 426；急停 → 503。
 */
mountEndpoint(
  desktopNodeRoutes,
  desktopNodeTicketEndpoint,
  async (input, c) => {
    const body = domainInput(TicketSchema, input);
    // 节点引用当前根 / 旧根都认；新签的 ticket 只用当前根（`keys[0]`）。
    const keys = await readDesktopNodeRefKeys(c.env);
    const [key] = keys;
    const opened = await openNodeRef(keys, body.nodeRef);
    if (opened === null || key === undefined)
      throw new HTTPException(401, { message: "UNAUTHORIZED" });
    requireOpen(await readBotAccess(c.env.BOT_CONFIG));
    const result = await c.env.BOT_OWNER.getByName(opened.userId)
      .executionTarget()
      .issueDesktopNodeTicket({
        nodeId: opened.raw,
        ts: body.ts,
        nonce: body.nonce,
        signature: body.signature,
        appVersion: body.appVersion,
      });
    if (!result.ok) {
      switch (result.error) {
        case "app_outdated":
          throw new HTTPException(426, { message: "APP_OUTDATED" });
        case "desktop_unavailable":
          throw new HTTPException(503, { message: "DESKTOP_UNAVAILABLE" });
        case "session_unavailable":
          throw new HTTPException(503, { message: "SERVICE_UNAVAILABLE" });
        case "node_removed":
          throw new HTTPException(401, { message: "NODE_REMOVED" });
        default:
          throw new HTTPException(401, { message: "UNAUTHORIZED" });
      }
    }
    return { ticket: await sealDesktopNodeToken(key, opened.userId, result.ticket) };
  },
  unauthenticated,
);

/** Bot 设置「执行端」区的电脑列表（任一端会话）。 */
mountEndpoint(
  desktopNodeRoutes,
  desktopNodesEndpoint,
  async (_input, c) => {
    const { owner, stub } = ownerStub(c);
    return stub.executionTarget().desktopNodesView(owner);
  },
  open,
);

/** 远程关开关（只能关、打不开）。 */
mountEndpoint(
  desktopNodeRoutes,
  disableDesktopNodeEndpoint,
  async ({ id }, c) => {
    const { owner, stub } = ownerStub(c);
    if (!(await stub.executionTarget().disableDesktopNode(owner, id)))
      throw new HTTPException(404, { message: "NODE_NOT_FOUND" });
    return undefined;
  },
  open,
);

/**
 * 停一条后台命令（收紧，任一端，SIGLA-2256；暂停中也能停）。终态随后经执行器回执落进镜像；已结束 / 不存在 → 404；电脑离线 →
 * `409 NODE_OFFLINE`。
 */
mountEndpoint(
  desktopNodeRoutes,
  stopDesktopCommandEndpoint,
  async ({ id, commandId }, c) => {
    const { owner, stub } = ownerStub(c);
    const result = await stub.executionTarget().stopDesktopCommand(owner, id, commandId);
    if (result === "not_found" || result === "not_running")
      throw new HTTPException(404, { message: "COMMAND_NOT_FOUND" });
    if (result === "desktop_offline") throw new HTTPException(409, { message: "NODE_OFFLINE" });
    return {};
  },
  sessionOnly,
);

/**
 * `{ trusted: false }`：远程关信任（只能关、打不开：契约只认 `false`，远程打开在解析这步就被拒 400）。下发给执行器转 main；节点离线
 * → `409 NODE_OFFLINE`（本机 main 是权威，离线改不了）。
 */
mountEndpoint(
  desktopNodeRoutes,
  revokeDesktopTrustEndpoint,
  async ({ id }, c) => {
    const { owner, stub } = ownerStub(c);
    const result = await stub.executionTarget().revokeDesktopNodeTrust(owner, id);
    if (result === "node_not_found") throw new HTTPException(404, { message: "NODE_NOT_FOUND" });
    if (result === "desktop_offline") throw new HTTPException(409, { message: "NODE_OFFLINE" });
    return undefined;
  },
  open,
);

/**
 * `{ approverPubKey, deviceName, mac }`：手机扫码后把审批公钥钉到这台电脑（经 DO 转发，电脑上验 `mac` + 加固确认后才写入）。非手机
 * 会话 → 403 `PHONE_REQUIRED`；公钥不对 → 400；电脑离线 → 409。回 202 `{ pairingId, approverId }`，结论由结果页轮询。
 */
mountEndpoint(
  desktopNodeRoutes,
  pairDesktopApproverEndpoint,
  async ({ id, ...input }, c) => {
    const { owner, stub } = ownerStub(c);
    const body = domainInput(PairApproverSchema, input);
    const result = await stub.executionTarget().pairDesktopApprover(owner, { nodeId: id, ...body });
    if (!result.ok) {
      switch (result.error) {
        case "phone_required":
          throw new HTTPException(403, { message: "PHONE_REQUIRED" });
        case "invalid_key":
          throw new HTTPException(400, { message: "VALIDATION_ERROR" });
        case "node_not_found":
          throw new HTTPException(404, { message: "NODE_NOT_FOUND" });
        default:
          throw new HTTPException(409, { message: "NODE_OFFLINE" });
      }
    }
    return { pairingId: result.pairingId, approverId: result.approverId };
  },
  openFor("mobile", "PHONE_REQUIRED"),
);

/** 扫码钉住的结论（`pending` / 终态）。 */
mountEndpoint(
  desktopNodeRoutes,
  desktopApproverPairingEndpoint,
  async ({ id, pairingId }, c) => {
    const { owner, stub } = ownerStub(c);
    const status = await stub.executionTarget().desktopApproverPairing(owner, id, pairingId);
    if (status === null) throw new HTTPException(404, { message: "PAIRING_NOT_FOUND" });
    return { status };
  },
  open,
);

/** 删这台电脑上的某部审批手机（收紧，任一端）。 */
mountEndpoint(
  desktopNodeRoutes,
  removeDesktopApproverEndpoint,
  async ({ id, approverId }, c) => {
    const { owner, stub } = ownerStub(c);
    const result = await stub.executionTarget().removeDesktopApprover(owner, id, approverId);
    if (result === "node_not_found") throw new HTTPException(404, { message: "NODE_NOT_FOUND" });
    if (result === "approver_not_found")
      throw new HTTPException(404, { message: "APPROVER_NOT_FOUND" });
    return undefined;
  },
  open,
);

/** 手机批准卡（SIGLA-2253，规格 §4.3）。只给手机会话；不存在 / 已清掉 → 404。 */
mountEndpoint(
  desktopNodeRoutes,
  desktopApprovalEndpoint,
  async ({ requestId }, c) => {
    const { owner, stub } = ownerStub(c);
    const view = await stub.executionTarget().desktopApproval(owner, requestId);
    if (view === null) throw new HTTPException(404, { message: "APPROVAL_NOT_FOUND" });
    return view;
  },
  openFor("mobile", "PHONE_REQUIRED"),
);

/**
 * `{ approverId, decision, ts, signature }`：手机签名后的批准 / 拒绝，DO 原样转给电脑验签（五项校验在执行器）。回 202 = 已转达；已有
 * 结论 → 409 `ALREADY_RESOLVED`；电脑离线 → 409 `NODE_OFFLINE`；不是这台电脑的审批手机 → 403 `NOT_APPROVER`。
 */
mountEndpoint(
  desktopNodeRoutes,
  submitDesktopApprovalEndpoint,
  async ({ requestId, ...input }, c) => {
    const { owner, stub } = ownerStub(c);
    const body = domainInput(SubmitApprovalSchema, input);
    const result = await stub
      .executionTarget()
      .submitDesktopApproval(owner, { requestId, ...body });
    switch (result) {
      case "accepted":
        return {};
      case "not_found":
        throw new HTTPException(404, { message: "APPROVAL_NOT_FOUND" });
      case "phone_required":
        throw new HTTPException(403, { message: "PHONE_REQUIRED" });
      case "not_approver":
        throw new HTTPException(403, { message: "NOT_APPROVER" });
      case "resolved":
        throw new HTTPException(409, { message: "ALREADY_RESOLVED" });
      case "desktop_offline":
        throw new HTTPException(409, { message: "NODE_OFFLINE" });
    }
  },
  openFor("mobile", "PHONE_REQUIRED"),
);

/** `{ name }`：改名（三端都能发，规格 §2）。所有者内唯一，重名自动加 `(2)` / `(3)`；回实际生效的名字。节点不存在 → 404。 */
mountEndpoint(
  desktopNodeRoutes,
  renameDesktopNodeEndpoint,
  async ({ id, ...input }, c) => {
    const { owner, stub } = ownerStub(c);
    const { name } = domainInput(RenameSchema, input);
    const result = await stub.executionTarget().renameDesktopNode(owner, id, name);
    if (!result.ok) throw new HTTPException(404, { message: "NODE_NOT_FOUND" });
    return { name: result.name };
  },
  open,
);

/** 移除这台电脑。 */
mountEndpoint(
  desktopNodeRoutes,
  removeDesktopNodeEndpoint,
  async ({ id }, c) => {
    const { owner, stub } = ownerStub(c);
    if (!(await stub.executionTarget().removeDesktopNode(owner, id)))
      throw new HTTPException(404, { message: "NODE_NOT_FOUND" });
    return undefined;
  },
  open,
);
