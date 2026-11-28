import { once } from "node:events";
import type { IncomingMessage, ServerResponse } from "node:http";

import {
  changePolicySchema,
  confirmDeviceSchema,
  decideApprovalSchema,
  grantRedemptionSchema,
  OWNER_ACCESS_PREFIX,
  proofSchema,
  challengeRequestSchema,
  revokeDeviceSchema,
  ticketRedemptionSchema,
} from "@sigo/access/contract";
import {
  accessSessionCookie,
  isSessionPurpose,
  SESSION_LIFETIME_SECONDS,
  type Access,
  type LocalOwnerAuth,
} from "@sigo/access/server";
import {
  ACCOUNT_LINK_PATH,
  ACCOUNT_LINK_STATUS_PATH,
  accountLinkRequestSchema,
  COMPANION_STATUS_PATH,
  CORE_LOG_PATH,
  CORE_SELECT_PATH,
  CORE_STATE_PATH,
  coreSelectRequestSchema,
  LOCAL_ENVIRONMENT_PATH,
  ONBOARDING_COMPLETE_PATH,
  ONBOARDING_PATH,
  type CompanionStatus,
} from "@sigo/environment/contract";
import { environmentName, type CoreChoice, type CoreLog } from "@sigo/environment/server";
import { inboxTargetSchema, pushRegistrationForGatewaySchema } from "@sigo/notifications/contract";
import {
  resolveAlert,
  type InboxMarks,
  type InboxSource,
  type Notifications,
} from "@sigo/notifications/server";
import { readRelayOrigin } from "@sigo/relay/contract";
import {
  handoffFocusSchema,
  handoffPresenceSchema,
  inboxPreviewRequestSchema,
  inboxReplyRequestSchema,
  requestIdentity,
  type ControlHolder,
  type InboxRequest,
} from "@sigo/terminals/contract";
import {
  previewRequest,
  readInbox,
  replyToRequest,
  type TerminalTarget,
} from "@sigo/terminals/server";
import { z } from "zod";

import type { AccountLinker } from "./account-link.ts";
import type { Onboarding } from "./onboarding.ts";
import { handleOwnerAccess, type OwnerAccessOptions } from "./owner-access.ts";
import {
  applyInboxMark,
  handleWorkbenchApi,
  MAX_WORKBENCH_BODY_BYTES,
  streamInbox,
  type WorkbenchAccess,
  type WorkbenchOptions,
} from "./workbench.ts";

function send(response: ServerResponse, status: number, payload: object): void {
  response.writeHead(status, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
  });
  response.end(JSON.stringify(payload));
}

function reject(response: ServerResponse, status: number, error: string): void {
  send(response, status, { error });
}

async function readJson(request: IncomingMessage): Promise<unknown> {
  if (request.headers["content-type"]?.split(";")[0] !== "application/json") return undefined;
  let body = "";
  for await (const chunk of request.setEncoding("utf8").iterator({ destroyOnReturn: false })) {
    body += chunk;
    if (Buffer.byteLength(body) > MAX_WORKBENCH_BODY_BYTES) {
      request.resume();
      return undefined;
    }
  }
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
}

/**
 * 把工作台接口的 Web `Response` 写回 Node 响应：按 Node 的背压读流，客户端断开时取消源流
 * （终端流、Inbox 流据此释放 core 订阅）；源流以错误结束（积压超限）时直接断开连接。
 */
async function writeResponse(response: ServerResponse, reply: Response): Promise<void> {
  const { body } = reply;
  if (response.destroyed) {
    await body?.cancel().catch(() => undefined);
    return;
  }
  response.writeHead(reply.status, Object.fromEntries(reply.headers));
  if (!body) {
    response.end();
    return;
  }
  const reader = body.getReader();
  const closed = new AbortController();
  const onClose = () => {
    closed.abort();
    // 取消会让挂起的 read() 以 done 结束，空闲的流（Inbox 等增量）也能及时收尾。
    reader.cancel().catch(() => undefined);
  };
  response.once("close", onClose);
  // 响应已销毁或已结束（destroy() 之后 'close' 异步才到）：不再写。
  const gone = () => closed.signal.aborted || response.destroyed || response.writableEnded;
  try {
    while (!gone()) {
      const { done, value } = await reader.read();
      // 等 read() 期间响应可能已被销毁，这时不写。
      if (done || gone()) break;
      if (!response.write(value)) await once(response, "drain", { signal: closed.signal });
    }
    // 响应先没了：取消源流，让终端流、Inbox 流放掉 core 订阅（'close' 监听在 finally 里会被摘掉）。
    if (gone()) await reader.cancel().catch(() => undefined);
    else response.end();
  } catch {
    // 源流出错或等 drain 时客户端已断开：断开连接，客户端重连后从新快照开始。
    response.destroy();
  } finally {
    response.off("close", onClose);
  }
}

/** Node 请求的工作台视图：路径、按需读取的 JSON 体，以及客户端断开的信号。 */
function workbenchRequest(request: IncomingMessage, response: ServerResponse) {
  const closed = new AbortController();
  response.once("close", () => closed.abort());
  return {
    method: request.method ?? "GET",
    path: request.url ?? "/",
    json: () => readJson(request),
    signal: closed.signal,
  };
}

interface ApiOptions extends WorkbenchOptions {
  access: Access;
  origin: URL;
  notifications: Notifications;
  /** 套上 Inbox 标记的 Agent 投影：Inbox 列表与 Inbox 流都读它。 */
  inbox: InboxSource;
  /** 环境侧的 Inbox 标记（已读、稍后提醒、静音）。 */
  marks: InboxMarks;
  /** 换 core 时中止这条请求里打开着的 core 流（观察、接管、文档）；返回取消关注。 */
  watchCore: (controller: AbortController) => () => void;
  /** 接力上报：本机主人（桌面）最后聚焦的终端与电脑离开状态，只有本机主人能报。 */
  handoff: {
    focus(target: TerminalTarget | null, since: number): void;
    presence(away: boolean, at: number): void;
  };
  /** 本机主人在页面里把这台电脑挂到账号。 */
  accountLink: AccountLinker;
  /** 本机环境的运行状态（SIGO-165）：core 选择、连接日志、Companion 状态与首次启动引导，只对本机主人开放。 */
  local: {
    core: CoreChoice;
    coreLog: CoreLog;
    companion: CompanionStatus;
    onboarding: Onboarding;
  };
  /** 本机主人「添加手机」：签 AddDeviceTicket（`/api/access/tickets/issue`）。 */
  issueTicket: OwnerAccessOptions["issueTicket"];
}

/**
 * 传输层已认证的调用方（ADR-0014）：处理函数据此决定 holder 与权限，不感知传输。
 * - `owner`：本机主人（本机浏览器凭本机凭据换来的会话），全部权限，接管时各端显示「这台电脑」；
 * - `device`：经中继隧道转入的受信设备，会话与证明照旧由 Access 核对（会话可能还没有，例如接入前）。
 */
export type ApiCaller =
  | { kind: "owner"; session: string; active: () => boolean }
  | { kind: "device" };

/**
 * 只对本机主人开放的端点：挂账号改的是环境自己的账号链接，core 选择、连接日志、Companion 状态与首次启动引导
 * 是这台电脑本机的运行状态，受信设备不能读也不能代为操作。
 */
const OWNER_ONLY_PATHS = new Set([
  LOCAL_ENVIRONMENT_PATH,
  ACCOUNT_LINK_PATH,
  ACCOUNT_LINK_STATUS_PATH,
  CORE_STATE_PATH,
  CORE_SELECT_PATH,
  CORE_LOG_PATH,
  COMPANION_STATUS_PATH,
  ONBOARDING_PATH,
  ONBOARDING_COMPLETE_PATH,
]);

/** 本机主人专用：挂账号，以及 `/api/access/*`（不带设备证明管理设备、开关与「添加手机」）。 */
function isOwnerOnly(path: string): boolean {
  return OWNER_ONLY_PATHS.has(path) || path.startsWith(OWNER_ACCESS_PREFIX);
}

/** 本机主人不能用的端点：设备接入与设备证明流程只属于受信设备。 */
const DEVICE_ONLY_PATHS = new Set([
  "/api/challenge",
  "/api/grant",
  "/api/ticket",
  "/api/approval",
  "/api/policy",
  "/api/approvals/approve",
  "/api/approvals/deny",
  "/api/connect",
  "/api/devices",
  "/api/devices/confirm",
  "/api/devices/revoke",
  "/api/push/register",
  "/api/logout",
]);

export async function handleApi(
  request: IncomingMessage,
  response: ServerResponse,
  caller: ApiCaller,
  options: ApiOptions,
): Promise<void> {
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    return reject(response, 405, "method_not_allowed");
  }
  // 请求体上限与桌面协议、中继隧道一致：超过就 413，不交给任何接口（工作台 API 契约测试）。
  if (Number(request.headers["content-length"]) > MAX_WORKBENCH_BODY_BYTES) {
    request.resume();
    return reject(response, 413, "payload_too_large");
  }
  if (caller.kind === "owner") return handleOwnerApi(request, response, caller, options);
  if (isOwnerOnly(request.url ?? "")) {
    request.resume();
    return reject(response, 403, "owner_only");
  }
  return handleDeviceApi(request, response, options);
}

const localSessionSchema = z.object({ token: z.string().max(200) });

/**
 * 本机认证端点 `POST /api/local/session {token}`：一次性 token 换本机主人 cookie。
 * token 无效、过期或已兑换过一律 403，不区分原因。Host / Origin 已由监听入口核对。
 */
export async function handleLocalSession(
  request: IncomingMessage,
  response: ServerResponse,
  localOwner: LocalOwnerAuth,
): Promise<void> {
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    return reject(response, 405, "method_not_allowed");
  }
  const parsed = localSessionSchema.safeParse(await readJson(request));
  if (!parsed.success) return reject(response, 400, "invalid_request");
  const session = localOwner.redeem(parsed.data.token);
  if (!session) return reject(response, 403, "invalid_token");
  response.setHeader("Set-Cookie", localOwner.setCookie(session));
  return send(response, 200, { owner: true });
}

/** 本机主人的工作台访问：不要设备证明，接管显示「这台电脑」，会话失效（Companion 停止）或换 core 时结束流。 */
function ownerAccess(caller: ApiCaller & { kind: "owner" }, options: ApiOptions): WorkbenchAccess {
  return {
    // 每次兑换是一个会话：不同标签页、不同窗口各自接管，互相看到对方是「这台电脑」。
    controlScopeId: `owner:${caller.session}`,
    holder: () => ({ kind: "computer" }),
    active: caller.active,
    mayControl: caller.active,
    authorize: () => undefined,
    watch: options.watchCore,
  };
}

async function handleOwnerApi(
  request: IncomingMessage,
  response: ServerResponse,
  caller: ApiCaller & { kind: "owner" },
  options: ApiOptions,
): Promise<void> {
  const url = request.url ?? "/";
  if (DEVICE_ONLY_PATHS.has(url)) return reject(response, 403, "device_only");
  if (url.startsWith(OWNER_ACCESS_PREFIX)) {
    const reply = await handleOwnerAccess(url, await readJson(request), options);
    if (reply) return send(response, reply.status, reply.body);
  }
  const access = ownerAccess(caller, options);
  switch (url) {
    case ACCOUNT_LINK_PATH: {
      const parsed = accountLinkRequestSchema.safeParse(await readJson(request));
      const service = parsed.success ? readRelayOrigin(parsed.data.service) : undefined;
      if (!parsed.success || !service) return reject(response, 400, "invalid_request");
      const { bearer } = parsed.data;
      return send(
        response,
        200,
        bearer
          ? await options.accountLink.link(service, bearer)
          : await options.accountLink.start(service),
      );
    }
    case LOCAL_ENVIRONMENT_PATH:
      request.resume();
      return send(response, 200, { id: options.environmentId, name: environmentName() });
    case ACCOUNT_LINK_STATUS_PATH:
      request.resume();
      return send(response, 200, options.accountLink.status());
    case CORE_STATE_PATH:
      request.resume();
      return send(response, 200, await options.local.core.state());
    case CORE_SELECT_PATH: {
      const parsed = coreSelectRequestSchema.safeParse(await readJson(request));
      if (!parsed.success) return reject(response, 400, "invalid_request");
      try {
        return send(response, 200, {
          outcome: await options.local.core.select(parsed.data.socket),
        });
      } catch (error: unknown) {
        // 相对路径等非法 socket：按非法请求拒绝；其余（写状态目录失败）照常上抛成 500。
        if (error instanceof TypeError) return reject(response, 400, "invalid_request");
        throw error;
      }
    }
    case CORE_LOG_PATH:
      request.resume();
      return send(response, 200, { entries: options.local.coreLog.entries() });
    case COMPANION_STATUS_PATH:
      request.resume();
      return send(response, 200, options.local.companion);
    case ONBOARDING_PATH:
      request.resume();
      return send(response, 200, options.local.onboarding.state());
    case ONBOARDING_COMPLETE_PATH:
      request.resume();
      return send(response, 200, options.local.onboarding.complete());
    case "/api/inbox": {
      const projected = options.inbox.current();
      if (!projected) return reject(response, 503, "core_unavailable");
      return send(response, 200, projected.inbox);
    }
    case "/api/inbox/stream":
      return writeResponse(response, streamInbox(options.inbox, access));
    case "/api/inbox/mark":
      return writeResponse(response, applyInboxMark(options.marks, await readJson(request)));
    case "/api/inbox/preview":
    case "/api/inbox/reply":
      return quickReply(url, response, options, await readJson(request), {
        holder: { kind: "computer" },
        active: caller.active,
        replied: () => undefined,
      });
    case "/api/inbox/open": {
      const target = inboxTargetSchema.safeParse(await readJson(request));
      if (!target.success) return reject(response, 400, "invalid_request");
      // 提醒投递只属于设备；本机主人只按请求或终端打开。
      if ("deliveryId" in target.data) return reject(response, 404, "delivery_unavailable");
      const pending = "request" in target.data ? target.data.request : target.data.terminal;
      const result = await readInbox(options.coreSessions, options.environmentId).then(
        (inbox) => inbox.resolve(pending),
        () => ({ status: "core_unavailable" }) as const,
      );
      if (!caller.active()) return reject(response, 401, "session_required");
      return send(response, 200, result);
    }
    // 接力（ADR-0007、ADR-0014）：桌面窗口报最后聚焦的终端，桌面主进程报锁屏 / 空闲；时间来自同一台电脑的时钟。
    case "/api/handoff/focus": {
      const focus = handoffFocusSchema.safeParse(await readJson(request));
      if (!focus.success) return reject(response, 400, "invalid_request");
      options.handoff.focus(focus.data.terminal, focus.data.since);
      return send(response, 200, { reported: true });
    }
    case "/api/handoff/presence": {
      const presence = handoffPresenceSchema.safeParse(await readJson(request));
      if (!presence.success) return reject(response, 400, "invalid_request");
      options.handoff.presence(presence.data.away, presence.data.at);
      return send(response, 200, { reported: true });
    }
    default:
      return writeResponse(
        response,
        await handleWorkbenchApi(workbenchRequest(request, response), options, access),
      );
  }
}

async function handleDeviceApi(
  request: IncomingMessage,
  response: ServerResponse,
  options: ApiOptions,
): Promise<void> {
  const { access, origin } = options;
  const cookie = accessSessionCookie(origin);
  const session = cookie.read(request.headers.cookie);

  function setSession(token: string, maxAge: number): void {
    response.setHeader("Set-Cookie", cookie.set(token, maxAge));
  }

  switch (request.url) {
    case "/api/challenge": {
      const parsed = challengeRequestSchema.safeParse(await readJson(request));
      if (!parsed.success) return reject(response, 400, "invalid_request");
      const { purpose } = parsed.data;
      const needsSession = isSessionPurpose(purpose);
      if (needsSession && (!session || !access.hasSession(session))) {
        return reject(response, 401, "session_required");
      }
      const challenge = access.issueChallenge(
        purpose,
        needsSession ? session : undefined,
        "commitment" in parsed.data ? parsed.data.commitment : undefined,
      );
      if (!challenge) return reject(response, 429, "try_again");
      return send(response, 200, { challenge });
    }
    case "/api/grant": {
      const redemption = grantRedemptionSchema.safeParse(await readJson(request));
      if (!redemption.success) return reject(response, 400, "invalid_request");
      const result = await access.redeemGrant(redemption.data);
      if (result === "service_unavailable") return reject(response, 503, result);
      if (typeof result === "string") return reject(response, 403, result);
      if (session) access.disconnect(session);
      if ("pending" in result) {
        // 「新设备需批准」：token 先交给设备，批准事务才把它登记为 AccessSession。
        setSession(result.pending.session, SESSION_LIFETIME_SECONDS);
        return send(response, 202, { pending: { expiresAt: result.pending.expiresAt } });
      }
      setSession(result.session, SESSION_LIFETIME_SECONDS);
      return send(response, 200, { trusted: true });
    }
    case "/api/ticket": {
      const redemption = ticketRedemptionSchema.safeParse(await readJson(request));
      if (!redemption.success) return reject(response, 400, "invalid_request");
      const result = access.redeemTicket(redemption.data);
      if (typeof result === "string") return reject(response, 403, result);
      if (session) access.disconnect(session);
      setSession(result.session, SESSION_LIFETIME_SECONDS);
      return send(response, 200, { trusted: true });
    }
    case "/api/approval": {
      if (!session) return reject(response, 401, "session_required");
      return send(response, 200, access.approvalStatus(session));
    }
    case "/api/policy": {
      if (!session || !access.hasSession(session)) return reject(response, 401, "session_required");
      const change = changePolicySchema.safeParse(await readJson(request));
      if (!change.success) return reject(response, 400, "invalid_request");
      if (!access.changePolicy(session, change.data, change.data.policy))
        return reject(response, 403, "invalid_proof");
      return send(response, 200, { policy: change.data.policy });
    }
    case "/api/approvals/approve":
    case "/api/approvals/deny": {
      if (!session || !access.hasSession(session)) return reject(response, 401, "session_required");
      const decision = decideApprovalSchema.safeParse(await readJson(request));
      if (!decision.success) return reject(response, 400, "invalid_request");
      const approving = request.url === "/api/approvals/approve";
      const result = access.decideApproval(
        session,
        decision.data,
        decision.data.deviceId,
        approving ? "approve" : "deny",
      );
      if (result === "invalid_proof") return reject(response, 403, result);
      if (result === "unknown_request") return reject(response, 404, result);
      return send(response, 200, approving ? { approved: true } : { denied: true });
    }
    case "/api/connect": {
      const proof = proofSchema.safeParse(await readJson(request));
      if (!proof.success) return reject(response, 400, "invalid_request");
      const token = access.connect(proof.data);
      if (!token) return reject(response, 401, "untrusted_device");
      if (session) access.disconnect(session);
      setSession(token, SESSION_LIFETIME_SECONDS);
      return send(response, 200, { connected: true });
    }
    case "/api/devices": {
      if (!session || !access.hasSession(session)) return reject(response, 401, "session_required");
      const proof = proofSchema.safeParse(await readJson(request));
      if (!proof.success) return reject(response, 400, "invalid_request");
      const devices = access.trustedDevices(session, proof.data);
      if (!devices) return reject(response, 403, "invalid_proof");
      return send(response, 200, devices);
    }
    case "/api/devices/confirm": {
      if (!session || !access.hasSession(session)) return reject(response, 401, "session_required");
      const proof = confirmDeviceSchema.safeParse(await readJson(request));
      if (!proof.success) return reject(response, 400, "invalid_request");
      const result = access.confirmDevice(session, proof.data, proof.data.deviceId);
      if (result === "invalid_proof") return reject(response, 403, result);
      if (result === "unknown_device") return reject(response, 404, result);
      return send(response, 200, { confirmed: true });
    }
    case "/api/devices/revoke": {
      if (!session || !access.hasSession(session)) return reject(response, 401, "session_required");
      const proof = revokeDeviceSchema.safeParse(await readJson(request));
      if (!proof.success) return reject(response, 400, "invalid_request");
      const result = access.revokeDevice(session, proof.data, proof.data.deviceId);
      if (result === "invalid_proof") return reject(response, 403, result);
      if (result === "current_device") return reject(response, 409, result);
      return send(response, 200, { revoked: true });
    }
    case "/api/inbox":
    case "/api/inbox/stream":
    case "/api/inbox/open":
    case "/api/inbox/mark":
    case "/api/inbox/preview":
    case "/api/inbox/reply":
    case "/api/push/register": {
      if (!session || !access.hasSession(session)) return reject(response, 401, "session_required");
      const body = await readJson(request);
      const proof = proofSchema.safeParse(body);
      if (!proof.success) return reject(response, 400, "invalid_request");
      const registering = request.url === "/api/push/register";
      const device = access.authorizeNotificationDevice(
        registering ? "push-register" : "inbox",
        session,
        proof.data,
      );
      if (!device) return reject(response, 403, "invalid_proof");
      const { notifications, coreSessions, environmentId } = options;
      if (registering) {
        const registration = pushRegistrationForGatewaySchema.safeParse(body);
        if (!registration.success) return reject(response, 400, "invalid_request");
        notifications.register(device, registration.data);
        return send(response, 200, { registered: true });
      }
      if (request.url === "/api/inbox") {
        const projected = options.inbox.current();
        if (!projected) return reject(response, 503, "core_unavailable");
        return send(response, 200, projected.inbox);
      }
      if (request.url === "/api/inbox/mark")
        return writeResponse(response, applyInboxMark(options.marks, body));
      if (request.url === "/api/inbox/preview" || request.url === "/api/inbox/reply")
        return quickReply(request.url, response, options, body, {
          holder: { kind: "device", name: access.sessionDeviceName(session) ?? null },
          active: () => access.hasSession(session),
          // 这台设备在答复：它收到的提醒算已读，之后不再给它发「已在别处处理」。
          replied: (answered) => notifications.recordReplied(device, answered),
        });
      if (request.url === "/api/inbox/stream") {
        return writeResponse(
          response,
          streamInbox(options.inbox, {
            active: () => access.hasSession(session),
            watch(controller) {
              const unwatchSession = access.watchAccessSession(session, controller);
              const unwatchCore = options.watchCore(controller);
              return () => {
                unwatchSession();
                unwatchCore();
              };
            },
          }),
        );
      }
      const target = inboxTargetSchema.safeParse(body);
      if (!target.success) return reject(response, 400, "invalid_request");
      const deliveryId = "deliveryId" in target.data ? target.data.deliveryId : undefined;
      const pending =
        "deliveryId" in target.data
          ? notifications.open(device, target.data.deliveryId)
          : "request" in target.data
            ? target.data.request
            : target.data.terminal;
      if (!pending) return reject(response, 404, "delivery_unavailable");
      const result = await readInbox(coreSessions, environmentId).then(
        (inbox) =>
          deliveryId
            ? resolveAlert(pending, (target) => inbox.resolve(target))
            : inbox.resolve(pending),
        () => ({ status: "core_unavailable" }) as const,
      );
      if (!access.hasSession(session)) return reject(response, 401, "session_required");
      // 从提醒点开、请求仍有效：这条在所有设备上都算已读。
      if (deliveryId && result.status === "current" && "createdAt" in pending)
        options.marks.mark("read", requestIdentity(pending));
      return send(response, 200, {
        ...result,
        delivery: deliveryId && notifications.recordRead(device, deliveryId, result),
      });
    }
    case "/api/logout": {
      if (session) access.disconnect(session);
      setSession("", 0);
      return send(response, 200, { disconnected: true });
    }
    default:
      return writeResponse(
        response,
        await handleWorkbenchApi(workbenchRequest(request, response), options, {
          controlScopeId: session ?? "",
          holder: () => ({
            kind: "device",
            name: session ? (access.sessionDeviceName(session) ?? null) : null,
          }),
          active: () => !!session && access.hasSession(session),
          mayControl: () => !!session && access.mayControlTerminals(session),
          authorize: (purpose, body) => {
            const proof = proofSchema.safeParse(body);
            if (!proof.success) return purpose === "observe" ? "invalid_request" : "invalid_proof";
            return session && access.authorizeSession(purpose, session, proof.data)
              ? undefined
              : "invalid_proof";
          },
          watch(controller) {
            const unwatchSession = session
              ? access.watchAccessSession(session, controller)
              : () => {};
            const unwatchCore = options.watchCore(controller);
            return () => {
              unwatchSession();
              unwatchCore();
            };
          },
        }),
      );
  }
}

/** 快速回复最多等 core 这么久（核对、发送、重读三次往返）。 */
const QUICK_REPLY_TIMEOUT_MS = 15_000;

/**
 * 快速回复的两个端点：`preview` 核对请求并给末尾几行，`reply` 核对后以这台设备的身份接管并发送。
 * 请求过期时都返回 200 和过期说明（谁、何时处理过、agent 现在的状态），不发任何字节。
 */
async function quickReply(
  url: "/api/inbox/preview" | "/api/inbox/reply",
  response: ServerResponse,
  { coreSessions, environmentId, terminalControl, watchCore }: ApiOptions,
  body: unknown,
  device: {
    holder: ControlHolder;
    active: () => boolean;
    replied: (request: InboxRequest) => void;
  },
): Promise<void> {
  const reply = url === "/api/inbox/reply" ? inboxReplyRequestSchema.safeParse(body) : undefined;
  const preview = reply ? undefined : inboxPreviewRequestSchema.safeParse(body);
  if (!(reply ?? preview)?.success) return reject(response, 400, "invalid_request");
  const controller = new AbortController();
  const unwatch = watchCore(controller);
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(QUICK_REPLY_TIMEOUT_MS)]);
  const context = { coreSessions, environmentId, control: terminalControl };
  try {
    // 先记下这台设备在答复：发送后 core 状态一变，推送循环就会撤回，这台设备不该再收到「已在别处处理」。
    // 请求已过期时它会收到本地的过期提示，同样不需要撤回通知。
    if (reply?.success) device.replied(reply.data.request);
    const result = reply?.success
      ? await replyToRequest(context, reply.data.request, reply.data.input, device.holder, signal)
      : preview?.success
        ? await previewRequest(context, preview.data.request, signal)
        : undefined;
    if (!result) return reject(response, 400, "invalid_request");
    // 回复可能已经发出：会话此刻失效时不回 401，免得客户端按「先接入再重试」把同一输入再发一次。
    if (!device.active())
      return reply
        ? reject(response, 410, "session_ended")
        : reject(response, 401, "session_required");
    if (result === "core_unavailable") return reject(response, 503, result);
    return send(response, 200, result);
  } finally {
    unwatch();
  }
}
