/**
 * 手机待签请求（ADR-0207 §2）与设备 agent 撤销中继（§6）的端点。
 *
 *   POST /me/sign-requests                  电脑会话发起 → 推送到手机
 *   GET  /me/sign-requests                  手机拉取待签（收件箱兜底）
 *   GET  /me/sign-requests/socket           实时通道（子协议带 Bearer）：手机收新请求，电脑收结局（WS 升级，住 `../userSockets.ts`）
 *   GET  /me/sign-requests/:id              发起会话取结局（含签名）
 *   POST /me/sign-requests/:id/signature    手机回传签名（与 payload.actions 同序，先签者胜）
 *   POST /me/sign-requests/:id/rejection    手机拒绝
 *   POST /me/agent-removals                 手机预签的 removal 串行中继
 *   GET  /me/agent-removals                 中继进度
 *
 * 除 socket 外都按 `@sigla/users/contract` 的描述符 `mountEndpoint`（ADR-0319，SIG-228），会话门挂 `before`。
 */
import { Hono, type Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";

import { mountEndpoint } from "@sigla/contract-kit/hono";
import {
  createSignRequestEndpoint,
  enqueueAgentRemovalsEndpoint,
  getSignRequestEndpoint,
  listAgentRemovalsEndpoint,
  listSignRequestsEndpoint,
  rejectSignRequestEndpoint,
  signSignRequestEndpoint,
} from "@sigla/users/contract";
import {
  createD1DeviceSessionRepository,
  MAX_PHONE_SIGN_ACTIONS,
  openSignRequest,
  SIGN_REQUEST_KINDS,
  UserError,
  type DeviceSession,
  type SignRequest,
  type UserDependencies,
} from "@sigla/users/server";

import type { Env, ServerEnv } from "../../../bindings";
import {
  requireUserSession,
  userDatabase,
  userPlace,
  userRuntime,
  verifiedSessionOf,
  type DeviceSessionActor,
} from "../userHttp";
import { checkRemovalRequest, type AgentRemoval } from "./agentRemovalRelay";
import { initiatorView, phoneSignInbox, phoneView, type SignRequestOutcome } from "./signInboxRpc";

export const signRequestRoutes = new Hono<ServerEnv>();
export const agentRemovalRoutes = new Hono<ServerEnv>();

/**
 * 发起请求的种类 ↔ payload 配对（契约把两种 payload 摊平成一个严格对象，配对在这里复验）：`botDelegation` 只带 bot 所有者 DO
 * 签发的 attested 授权原文（SIGLA-1830），其余种类只带 1–3 条同序签的 HL user-signed typed data（server 只卡形状，ADR-0083）。
 */
const createInputSchema = z.union([
  z.strictObject({
    kind: z.enum(SIGN_REQUEST_KINDS).exclude(["botDelegation"]),
    payload: z.strictObject({
      actions: z.array(z.record(z.string(), z.json())).min(1).max(MAX_PHONE_SIGN_ACTIONS),
    }),
  }),
  z.strictObject({
    kind: z.literal("botDelegation"),
    payload: z.strictObject({ authorization: z.record(z.string(), z.json()) }),
  }),
]);

const OUTCOME_STATUS = {
  SIGN_REQUEST_NOT_FOUND: 404,
  SIGN_REQUEST_EXPIRED: 410,
  SIGN_REQUEST_CLOSED: 409,
  SIGN_REQUEST_FORBIDDEN: 403,
  SIGN_REQUEST_LIMIT: 429,
  SIGN_REQUEST_MISMATCH: 400,
} as const;

function settled(outcome: SignRequestOutcome): SignRequest {
  if (!outcome.ok)
    throw new HTTPException(OUTCOME_STATUS[outcome.error], { message: outcome.error });
  return outcome.request;
}

export function signInbox(env: Env, userId: string) {
  if (!env.PHONE_SIGN_INBOX) throw new HTTPException(503, { message: "SERVICE_UNAVAILABLE" });
  return phoneSignInbox(env.PHONE_SIGN_INBOX, userId);
}

/** 会话结束（登出 / 被顶掉）后让它挂着的待签立刻作废；失败不影响登出本身（签名时还会再查一次）。 */
export async function endSessionRequests(env: Env, userId: string, sessionId: string, now: number) {
  if (!env.PHONE_SIGN_INBOX) return;
  try {
    await phoneSignInbox(env.PHONE_SIGN_INBOX, userId).sessionEnded(sessionId, now);
  } catch {
    console.warn(JSON.stringify({ event: "sign_inbox_session_end_failed" }));
  }
}

function actor(session: DeviceSessionActor) {
  return { sessionId: session.sessionId, client: session.client };
}

async function computerLabel(c: Context<ServerEnv>, session: DeviceSessionActor) {
  const sessions = await createD1DeviceSessionRepository(userDatabase(c)).list(
    session.userId,
    "",
    new Date(c.get("nowMs")).toISOString(),
  );
  return sessions.find((item) => item.sessionId === session.sessionId)?.deviceLabel ?? null;
}

/**
 * 本次请求的出口网络哈希（同配对 `pairing-ip:` 桶，不存明文 IP）。没有 `CF-Connecting-IP`（本地 dev）⇒ null：
 * 不把「都没 IP」当成同网，交给原生按未知降级。
 */
export async function networkHash(
  c: Context<ServerEnv>,
  deps: Pick<UserDependencies, "credentials">,
) {
  const ip = c.req.header("CF-Connecting-IP");
  return ip ? deps.credentials.hash(`pairing-ip:${ip}`) : null;
}

const signRequestBase = listSignRequestsEndpoint.path;
const agentRemovalBase = listAgentRemovalsEndpoint.path;

mountEndpoint(
  signRequestRoutes,
  listSignRequestsEndpoint,
  async (_input, c) => {
    const session = verifiedSessionOf(c);
    const items = await signInbox(c.env, session.userId).pending(c.get("nowMs"));
    const observer = await networkHash(c, userRuntime(c));
    return { items: items.map((item) => phoneView(item, observer)) };
  },
  { base: signRequestBase, before: requireUserSession(["mobile"]) },
);

mountEndpoint(
  signRequestRoutes,
  createSignRequestEndpoint,
  async (body, c) => {
    const parsed = createInputSchema.safeParse(body);
    if (!parsed.success) throw new UserError("VALIDATION_ERROR");
    const input = parsed.data;
    const deps = userRuntime(c);
    const session = verifiedSessionOf(c);
    if (session.client === "mobile") throw new Error("unreachable");
    const now = c.get("nowMs");
    const request = openSignRequest({
      requestId: deps.credentials.randomId(),
      userId: session.userId,
      kind: input.kind,
      payload: input.payload,
      initiator: {
        sessionId: session.sessionId,
        client: session.client,
        deviceLabel: await computerLabel(c, session),
        city: userPlace(c.req.raw),
        ipHash: await networkHash(c, deps),
      },
      now,
    });
    // 系统推送由收件箱 DO 在写入待签的同一事务里入 outbox（ADR-0330 §3），路由不投。
    const created = settled(await signInbox(c.env, session.userId).create(request, now));
    return initiatorView(created);
  },
  { base: signRequestBase, before: requireUserSession(["web", "desktop"]) },
);

mountEndpoint(
  signRequestRoutes,
  getSignRequestEndpoint,
  async ({ requestId }, c) => {
    const session = verifiedSessionOf(c);
    const request = settled(
      await signInbox(c.env, session.userId).read(requestId, actor(session), c.get("nowMs")),
    );
    return initiatorView(request);
  },
  { base: signRequestBase, before: requireUserSession() },
);

mountEndpoint(
  signRequestRoutes,
  signSignRequestEndpoint,
  async ({ requestId, signatures }, c) => {
    const session = verifiedSessionOf(c);
    const request = settled(
      await signInbox(c.env, session.userId).sign(
        requestId,
        actor(session),
        signatures,
        c.get("nowMs"),
      ),
    );
    return phoneView(request, await networkHash(c, userRuntime(c)));
  },
  { base: signRequestBase, before: requireUserSession(["mobile"]) },
);

mountEndpoint(
  signRequestRoutes,
  rejectSignRequestEndpoint,
  async ({ requestId }, c) => {
    const session = verifiedSessionOf(c);
    const request = settled(
      await signInbox(c.env, session.userId).reject(requestId, actor(session), c.get("nowMs")),
    );
    return phoneView(request, await networkHash(c, userRuntime(c)));
  },
  { base: signRequestBase, before: requireUserSession(["mobile"]) },
);

function removalWire(item: AgentRemoval) {
  return {
    id: item.id,
    sessionId: item.sessionId,
    agentAddress: item.agentAddress,
    agentName: item.agentName,
    status: item.status,
    ...(item.error ? { error: item.error } : {}),
  };
}

mountEndpoint(
  agentRemovalRoutes,
  listAgentRemovalsEndpoint,
  async (_input, c) => {
    const session = verifiedSessionOf(c);
    const items = await signInbox(c.env, session.userId).removals();
    return { items: items.map(removalWire) };
  },
  { base: agentRemovalBase, before: requireUserSession(["mobile"]) },
);

mountEndpoint(
  agentRemovalRoutes,
  enqueueAgentRemovalsEndpoint,
  async (input, c) => {
    const deps = userRuntime(c);
    const session = verifiedSessionOf(c);
    const now = c.get("nowMs");
    // 只撤本人电脑会话的 agent（含已登出、待撤销的）；payload 必须正是撤销那把 agent 的 approveAgent。
    const owned = await createD1DeviceSessionRepository(userDatabase(c)).list(
      session.userId,
      "",
      new Date(now).toISOString(),
    );
    const devices = new Map<string, DeviceSession>(owned.map((item) => [item.sessionId, item]));
    const removals = input.items.map((item): AgentRemoval => {
      const device = devices.get(item.sessionId);
      if (
        !device ||
        device.client === "mobile" ||
        !device.agentAddress ||
        !device.agentName ||
        !checkRemovalRequest(item.request, {
          agentAddress: device.agentAddress,
          agentName: device.agentName,
        })
      )
        throw new HTTPException(400, { message: "VALIDATION_ERROR" });
      return {
        id: deps.credentials.randomId(),
        sessionId: device.sessionId,
        agentAddress: device.agentAddress,
        agentName: device.agentName,
        request: item.request,
        status: "queued",
        attempts: 0,
        queuedAt: now,
      };
    });
    const queue = await signInbox(c.env, session.userId).enqueueRemovals(removals);
    return { items: queue.map(removalWire) };
  },
  { base: agentRemovalBase, before: requireUserSession(["mobile"]) },
);
