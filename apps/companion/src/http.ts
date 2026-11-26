import { once } from "node:events";
import type { IncomingMessage, ServerResponse } from "node:http";
import { homedir, userInfo } from "node:os";

import {
  changePolicySchema,
  confirmDeviceSchema,
  decideApprovalSchema,
  grantRedemptionSchema,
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
} from "@sigo/access/server";
import type { RepositoryProjection } from "@sigo/environment/contract";
import type { CoreSession, CoreSessions, RepositoryProjector } from "@sigo/environment/server";
import {
  isUnsupportedIntent,
  layoutEditSchema,
  layoutTargetSchema,
  paneTerminals,
  type LayoutDocument,
} from "@sigo/layout/contract";
import { createTerminal, editLayout, readLayout, type TerminalLauncher } from "@sigo/layout/server";
import { inboxTargetSchema, pushRegistrationForGatewaySchema } from "@sigo/notifications/contract";
import {
  resolveAlert,
  type InboxMarks,
  type InboxSource,
  type Notifications,
} from "@sigo/notifications/server";
import {
  diffInbox,
  inboxMarkRequestSchema,
  inboxPreviewRequestSchema,
  inboxReplyRequestSchema,
  requestIdentity,
  takeControlSchema,
  terminalInputSchema,
  terminalReferenceSchema,
  type ControlHolder,
  type InboxRequest,
  type TerminalReference,
  type TerminalRerunReceipt,
} from "@sigo/terminals/contract";
import {
  listTerminals,
  observeTerminal,
  previewRequest,
  readInbox,
  replyToRequest,
  type TerminalControl,
  TerminalUnavailable,
} from "@sigo/terminals/server";

import type { TerminalReruns } from "./terminal-rerun.ts";

export { TerminalReruns } from "./terminal-rerun.ts";

export const MAX_WORKBENCH_BODY_BYTES = 4096;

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
}

export async function handleApi(
  request: IncomingMessage,
  response: ServerResponse,
  options: ApiOptions,
): Promise<void> {
  const { access, origin } = options;
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    return reject(response, 405, "method_not_allowed");
  }
  if (request.headers.origin !== origin.origin) return reject(response, 403, "wrong_origin");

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
      if (request.url === "/api/inbox/mark") return applyInboxMark(response, options.marks, body);
      if (request.url === "/api/inbox/preview" || request.url === "/api/inbox/reply")
        return quickReply(request.url, response, options, body, {
          holder: { kind: "device", name: access.sessionDeviceName(session) ?? null },
          active: () => access.hasSession(session),
          // 这台设备在答复：它收到的提醒算已读，之后不再给它发「已在别处处理」。
          replied: (answered) => notifications.recordReplied(device, answered),
        });
      if (request.url === "/api/inbox/stream") {
        return streamInbox(response, options.inbox, {
          active: () => access.hasSession(session),
          watch(controller) {
            const unwatchSession = access.watchAccessSession(session, controller);
            const unwatchCore = options.watchCore(controller);
            return () => {
              unwatchSession();
              unwatchCore();
            };
          },
        });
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
      return handleWorkbenchApi(request, response, options, {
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
      });
  }
}

/** 仓库投影的来源：投影组件，加上某个 core 上终端的前台 cwd（地址 → cwd）。 */
export interface WorkbenchRepositories {
  projector: Pick<RepositoryProjector, "project" | "addWorktree">;
  cwds: (coreId: string) => ReadonlyMap<string, string>;
}

interface WorkbenchOptions {
  coreSessions: CoreSessions;
  terminalControl: TerminalControl;
  environmentId: string;
  /** 重新运行已退出的程序；跨请求共用一个，才能合并同一个终端的并发请求。 */
  reruns: TerminalReruns;
  /** 给了就在布局读取的回复里附上各 Space 的仓库投影（ADR-0009）；桌面主进程和 Companion 都接入。 */
  repositories?: WorkbenchRepositories;
}

/** 环境用户的登录 shell 和主目录：新建终端包成 `[shell, "-l", "-c", 命令]`，没有仓库的 Space 在主目录里开。 */
function loginShell(): string {
  try {
    const { shell } = userInfo();
    if (shell) return shell;
  } catch {
    // 有的系统账号查不到 passwd 记录，退回环境变量。
  }
  return process.env.SHELL || "/bin/sh";
}

/**
 * 新建终端在某个 core 上的落点（ADR-0008）：工作树标识只认这个 Space 所在仓库投影里的工作树，
 * 由环境解析成路径；Space 没有所在仓库（或环境没接仓库投影）时只接受 null，用主目录。
 */
export function coreTerminalLauncher(
  core: Pick<CoreSession, "run" | "kill">,
  repositories: WorkbenchRepositories | undefined,
  coreId: string,
  signal: AbortSignal,
  home: string = homedir(),
): TerminalLauncher {
  return {
    async cwd(space, worktree) {
      const projection =
        space && repositories
          ? (await projectSpaceRepositories(repositories, coreId, { spaces: [space] }))[space.id]
          : undefined;
      if (!projection) return worktree === null ? home : undefined;
      return projection.worktrees.find(({ path }) => path === worktree)?.path;
    },
    async addWorktree(base, request) {
      if (!repositories) return { rejected: "failed" };
      const added = await repositories.projector.addWorktree(base, request);
      return added.kind === "added" ? { cwd: added.path } : { rejected: added.reason };
    },
    run: ({ argv, cwd, labels }) =>
      core.run({ argv, cwd, name: null, labels, keep: false }, signal),
    // 收回发生在请求已中止（设备断开、会话失效）之后也要做完，不能沿用请求的 signal。
    kill: (address) => core.kill(address, AbortSignal.timeout(RECLAIM_TIMEOUT_MS)),
  };
}

/** 收回没放进布局的终端时等 core 的上限；与请求生命周期无关。 */
const RECLAIM_TIMEOUT_MS = 10_000;

/**
 * 各 Space 的仓库投影，按 Space id 索引；没有仓库的 Space 不出现。
 * 每个窗格按它的终端 cwd 投一票，由投影组件选出 Space 所在仓库。
 */
export async function projectSpaceRepositories(
  { projector, cwds }: WorkbenchRepositories,
  coreId: string,
  document: LayoutDocument | null,
): Promise<Record<string, RepositoryProjection>> {
  const terminals = cwds(coreId);
  const entries = await Promise.all(
    (document?.spaces ?? []).map(async (space) => {
      const paneCwds = paneTerminals(space).flatMap((terminal) => {
        const cwd = terminals.get(terminal);
        return cwd ? [cwd] : [];
      });
      return [space.id, await projector.project(paneCwds)] as const;
    }),
  );
  const repositories: Record<string, RepositoryProjection> = {};
  for (const [spaceId, projection] of entries) if (projection) repositories[spaceId] = projection;
  return repositories;
}

/** 新建终端时工作树被拒的稳定错误码；409 留给布局版本冲突（客户端按 409 读快照重试），这里不用。 */
const WORKTREE_REJECTIONS = {
  worktree: [400, "invalid_worktree"],
  "worktree-name": [400, "invalid_worktree_name"],
  "worktree-branch": [400, "invalid_branch"],
  "worktree-exists": [422, "worktree_exists"],
  "worktree-failed": [503, "worktree_failed"],
} as const satisfies Record<string, readonly [number, string]>;

interface WorkbenchAccess {
  controlScopeId: string;
  /**
   * 能否接管这台环境上的终端。新建终端和接管共用这一个判定（ADR-0008：权限等同接管）。
   */
  mayControl: () => boolean;
  /** 这一方接管后，其他查看者看到的接手者。 */
  holder: () => ControlHolder;
  active: () => boolean;
  authorize: (
    purpose: "directory" | "layout-edit" | "layout-read" | "observe",
    body: unknown,
  ) => "invalid_request" | "invalid_proof" | undefined;
  watch: (controller: AbortController) => () => void;
}

export async function handleWorkbenchApi(
  request: IncomingMessage,
  response: ServerResponse,
  options: WorkbenchOptions,
  access: WorkbenchAccess,
): Promise<void> {
  const { coreSessions, environmentId, terminalControl } = options;
  const { controlScopeId } = access;
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    return reject(response, 405, "method_not_allowed");
  }

  switch (request.url) {
    case "/api/terminals": {
      if (!access.active()) return reject(response, 401, "session_required");
      if (access.authorize("directory", await readJson(request))) {
        return reject(response, 403, "invalid_proof");
      }
      try {
        const directory = await listTerminals(coreSessions, environmentId);
        if (!access.active()) return reject(response, 401, "session_required");
        return send(response, 200, directory);
      } catch {
        return reject(response, 503, "core_unavailable");
      }
    }
    case "/api/layout":
    case "/api/layout/edit": {
      if (!access.active()) return reject(response, 401, "session_required");
      const body = await readJson(request);
      const editing = request.url === "/api/layout/edit";
      const purpose = editing ? "layout-edit" : "layout-read";
      if (access.authorize(purpose, body)) return reject(response, 403, "invalid_proof");
      const edit = editing ? layoutEditSchema.safeParse(body) : undefined;
      const target = edit ?? layoutTargetSchema.safeParse(body);
      if (edit && !edit.success && isUnsupportedIntent(body))
        return reject(response, 400, "unsupported_intent");
      if (!target.success) return reject(response, 400, "invalid_request");

      const controller = new AbortController();
      const unwatch = access.watch(controller);
      try {
        const core = await coreSessions.find(target.data.coreId, controller.signal);
        if (!core) return reject(response, 404, "core_unavailable");
        const documents = core.documents(controller.signal);
        if (!edit?.success) {
          const snapshot = await readLayout(documents);
          const repositories =
            options.repositories &&
            (await projectSpaceRepositories(
              options.repositories,
              target.data.coreId,
              snapshot.value,
            ));
          if (!access.active()) return reject(response, 401, "session_required");
          return send(response, 200, repositories ? { ...snapshot, repositories } : snapshot);
        }
        const { intent } = edit.data;
        if (intent.kind === "create-terminal" && !access.mayControl())
          return reject(response, 403, "control_denied");
        const result =
          intent.kind === "create-terminal"
            ? await createTerminal(
                documents,
                coreTerminalLauncher(core, options.repositories, core.coreId, controller.signal),
                loginShell(),
                { ...edit.data, intent },
              )
            : await editLayout(documents, edit.data);
        if (!access.active()) return reject(response, 401, "session_required");
        if (result.kind === "rejected") {
          const [status, code] = WORKTREE_REJECTIONS[result.reason];
          return reject(response, status, code);
        }
        if (result.kind === "conflict") return send(response, 409, result.snapshot);
        return send(response, 200, {
          snapshot: result.snapshot,
          obsolete: result.obsolete,
        });
      } catch {
        if (!access.active()) return reject(response, 401, "session_required");
        return reject(response, 503, "layout_unavailable");
      } finally {
        unwatch();
      }
    }
    case "/api/observe": {
      if (!access.active()) return reject(response, 401, "session_required");
      const body = await readJson(request);
      if (typeof body !== "object" || !body || !("reference" in body))
        return reject(response, 400, "invalid_request");
      const reference = terminalReferenceSchema.safeParse(body.reference);
      if (!reference.success) return reject(response, 400, "invalid_request");
      const error = access.authorize("observe", body);
      if (error) return reject(response, error === "invalid_request" ? 400 : 403, error);
      return streamTerminal(response, options, access, reference.data);
    }
    case "/api/terminal/rerun": {
      // 重新运行已退出的程序：起新终端并让布局里显示旧终端的窗格改显示它，属于布局改动，用 layout-edit 证明。
      if (!access.active()) return reject(response, 401, "session_required");
      const body = await readJson(request);
      if (access.authorize("layout-edit", body)) return reject(response, 403, "invalid_proof");
      const reference = terminalReferenceSchema.safeParse(
        typeof body === "object" && body && "reference" in body ? body.reference : undefined,
      );
      if (!reference.success) return reject(response, 400, "invalid_request");
      // 重新运行会起一个新程序，和新建终端一样要能接管（ADR-0008：权限等同接管）。
      if (!access.mayControl()) return reject(response, 403, "control_denied");
      try {
        const address = await options.reruns.rerun(reference.data);
        if (!access.active()) return reject(response, 401, "session_required");
        return send(response, 200, { address } satisfies TerminalRerunReceipt);
      } catch (error) {
        if (!access.active()) return reject(response, 401, "session_required");
        if (error instanceof TerminalUnavailable)
          return reject(response, 404, "terminal_unavailable");
        return reject(response, 503, "core_unavailable");
      }
    }
    case "/api/terminal/control":
    case "/api/terminal/input": {
      if (!access.active()) return reject(response, 401, "session_required");
      if (!access.mayControl()) return reject(response, 403, "control_denied");
      const body = await readJson(request);
      if (!access.active()) return reject(response, 401, "session_required");
      // 通过 Companion 的流绑定访问会话，直连桌面的流绑定本机窗口。
      if (request.url === "/api/terminal/control") {
        const control = takeControlSchema.safeParse(body);
        if (!control.success) return reject(response, 400, "invalid_request");
        const result = await terminalControl.take(
          controlScopeId,
          control.data,
          control.data.grid,
          access.holder(),
        );
        if (result === "conflict") return reject(response, 409, "control_changed");
        if (result === "unavailable") return reject(response, 503, "core_unavailable");
        if (!access.active()) return reject(response, 401, "session_required");
        return send(response, 200, result);
      }
      const input = terminalInputSchema.safeParse(body);
      if (!input.success) return reject(response, 400, "invalid_request");
      const result = terminalControl.write(controlScopeId, input.data, input.data.command);
      if (result === "conflict") return reject(response, 409, "control_changed");
      if (result === "unavailable") return reject(response, 503, "core_unavailable");
      return send(response, 200, { accepted: true });
    }
    default:
      return reject(response, 404, "not_found");
  }
}

async function streamTerminal(
  response: ServerResponse,
  { coreSessions, terminalControl, environmentId }: WorkbenchOptions,
  access: WorkbenchAccess,
  reference: TerminalReference,
): Promise<void> {
  if (response.destroyed) return;
  const controller = new AbortController();
  const { signal } = controller;
  const onClose = () => controller.abort();
  response.once("close", onClose);
  const unwatch = access.watch(controller);
  let unwatchControl: (() => void) | undefined;
  function stopWatchingControl() {
    unwatchControl?.();
    unwatchControl = undefined;
  }
  signal.addEventListener("abort", stopWatchingControl, { once: true });
  const checkSession = setInterval(() => {
    if (!access.active()) controller.abort();
  }, 1000);
  try {
    for await (const event of observeTerminal(coreSessions, environmentId, reference, signal)) {
      if (signal.aborted || !access.active()) break;
      if (!response.headersSent) {
        response.writeHead(200, {
          "Content-Type": "application/x-ndjson",
          "Cache-Control": "no-store, no-transform",
          "X-Accel-Buffering": "no",
        });
        unwatchControl = terminalControl.watch(
          reference,
          access.controlScopeId,
          (event) => {
            if (response.destroyed) return;
            if (response.writableLength > 6 * 1024 * 1024) response.destroy();
            else response.write(JSON.stringify(event) + "\n");
          },
          // 在场投影里这条流显示的身份：设备用它在环境里的显示名，桌面工作台是「这台电脑」。
          access.holder(),
        );
      }
      const payload =
        event.kind === "data"
          ? {
              kind: event.kind,
              data: Buffer.from(event.data).toString("base64"),
            }
          : event;
      if (!response.write(JSON.stringify(payload) + "\n")) {
        await once(response, "drain", { signal });
      }
    }
    if (!response.headersSent && !response.destroyed) reject(response, 401, "session_required");
  } catch (error) {
    if (signal.aborted && response.writableNeedDrain) {
      response.destroy();
    } else if (!response.headersSent && !response.destroyed) {
      if (signal.aborted || !access.active()) reject(response, 401, "session_required");
      else if (error instanceof TerminalUnavailable) reject(response, 404, "terminal_unavailable");
      else reject(response, 503, "core_unavailable");
    }
  } finally {
    clearInterval(checkSession);
    stopWatchingControl();
    signal.removeEventListener("abort", stopWatchingControl);
    unwatch();
    response.off("close", onClose);
    response.end();
  }
}

/**
 * 记一次 Inbox 标记（已读、稍后提醒、静音、取消静音）。Companion 先核对设备证明再调用；
 * 桌面工作台直连时由主进程调用，写同一份 `notifications.sqlite`。
 */
export function applyInboxMark(response: ServerResponse, marks: InboxMarks, body: unknown): void {
  const parsed =
    typeof body === "object" && body && "mark" in body
      ? inboxMarkRequestSchema.safeParse(body.mark)
      : undefined;
  if (!parsed?.success) return reject(response, 400, "invalid_request");
  marks.mark(parsed.data.action, parsed.data.entry);
  send(response, 200, { marked: true });
}

/** 桌面工作台的 `/api/inbox/mark`：读请求体后同 `applyInboxMark`。 */
export async function markInboxFromWorkbench(
  request: IncomingMessage,
  response: ServerResponse,
  marks: InboxMarks,
): Promise<void> {
  applyInboxMark(response, marks, await readJson(request));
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

/** 单条 Inbox 流积压超过这个字节数就断开，客户端重连后从新快照开始。 */
const MAX_INBOX_BACKLOG_BYTES = 1024 * 1024;

/**
 * Inbox 流（NDJSON）：先发当前快照，再按投影变化发增量。所有 core 都断开、换 core、
 * 会话失效或客户端积压时结束，客户端重新订阅后从新快照恢复。桌面工作台直连本机 core 时复用。
 */
export function streamInbox(
  response: ServerResponse,
  agents: Pick<InboxSource, "current" | "subscribe">,
  access: Pick<WorkbenchAccess, "active" | "watch">,
): Promise<void> {
  const first = agents.current();
  if (!first) {
    reject(response, 503, "core_unavailable");
    return Promise.resolve();
  }
  const controller = new AbortController();
  const { signal } = controller;
  response.writeHead(200, {
    "Content-Type": "application/x-ndjson",
    "Cache-Control": "no-store, no-transform",
    "X-Accel-Buffering": "no",
  });
  let previous = first.inbox;
  function write(event: object) {
    response.write(JSON.stringify(event) + "\n");
    if (response.writableLength > MAX_INBOX_BACKLOG_BYTES) controller.abort();
  }
  write({ kind: "snapshot", inbox: previous });
  const unsubscribe = agents.subscribe(() => {
    if (signal.aborted) return;
    if (!access.active()) return controller.abort();
    const projected = agents.current();
    if (!projected) return controller.abort();
    for (const event of diffInbox(previous, projected.inbox)) write(event);
    previous = projected.inbox;
  });
  const unwatch = access.watch(controller);
  const onClose = () => controller.abort();
  response.once("close", onClose);
  return new Promise<void>((resolve) => {
    function finish() {
      unsubscribe();
      unwatch();
      response.off("close", onClose);
      if (response.writableNeedDrain) response.destroy();
      else response.end();
      resolve();
    }
    if (signal.aborted) finish();
    else signal.addEventListener("abort", finish, { once: true });
  });
}
