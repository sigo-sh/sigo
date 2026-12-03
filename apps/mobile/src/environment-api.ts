import {
  approvalStatusSchema,
  trustedDevicesSchema,
  type ProofPurpose,
} from "@sigo/access/contract";
import {
  ENVIRONMENT_STREAM_PATH,
  readEnvironmentStreamEvents,
  type EnvironmentStreamEvent,
} from "@sigo/environment/contract";
import { parseLayoutView, type LayoutView } from "@sigo/layout/client";
import {
  inboxOpenResponseSchema,
  type InboxTarget,
  type PushRegistrationForGateway,
} from "@sigo/notifications/contract";
import {
  applyInboxEvent,
  controlReceiptSchema,
  inboxEntryIdentity,
  inboxPreviewSchema,
  inboxReplyResultSchema,
  readInboxEvents,
  readTerminalEvents,
  terminalDirectorySchema,
  type InboxEntryIdentity,
  type InboxMarkAction,
  type InboxRequest,
  type QuickReplyInput,
  type TerminalInbox,
  type ControlReceipt,
  type ControlVersion,
  type TerminalCommand,
  type TerminalGrid,
  type TerminalReference,
} from "@sigo/terminals/contract";

import {
  EnvironmentError,
  InboxConnectionChanged,
  expectOk,
  readJson,
  type EnvironmentConnection,
} from "./environment/connection.ts";
import { proveDevice } from "./environment/join.ts";

export { EnvironmentError };

async function post(
  environment: EnvironmentConnection,
  path: string,
  body: object,
  signal: AbortSignal,
  beforeSend?: () => void,
) {
  return expectOk(await environment.post(path, body, signal, beforeSend));
}

/**
 * 带持钥证明的请求。没有 AccessSession（首次打开、冷启动或会话过期）时先接入环境再重试一次。
 */
async function postWithDevice(
  environment: EnvironmentConnection,
  path: string,
  purpose: ProofPurpose,
  body: object,
  signal: AbortSignal,
  canSend?: () => boolean,
) {
  function checkConnection() {
    if (canSend?.() === false) throw new InboxConnectionChanged();
  }
  checkConnection();
  const device = await environment.device();
  if (!device) throw new EnvironmentError(401);
  async function attempt() {
    if (!device) throw new EnvironmentError(401);
    checkConnection();
    const proof = await proveDevice(environment.post, device, purpose, signal);
    checkConnection();
    return post(environment, path, { ...body, ...proof }, signal, canSend && checkConnection);
  }
  try {
    return await attempt();
  } catch (error) {
    if (!(error instanceof EnvironmentError) || error.status !== 401) throw error;
  }
  checkConnection();
  await environment.join(signal);
  return attempt();
}

/** 环境的终端目录（按 core 分组）。 */
export async function listTerminals(environment: EnvironmentConnection, signal: AbortSignal) {
  const reply = await postWithDevice(environment, "/api/terminals", "directory", {}, signal);
  return terminalDirectorySchema.parse(await readJson(reply));
}

/**
 * 订阅统一环境投影流（`POST /api/environment/stream`，NDJSON）：
 * 首帧下发带 `(generation, revision)` 的全量快照，随后按序下发 `delta` / `status` / `heartbeat`。
 * 复用 Access `directory` 证明；设备授权被撤销时服务端主动关闭流或返回 401/403。
 */
export async function* subscribeEnvironment(
  environment: EnvironmentConnection,
  signal: AbortSignal,
): AsyncGenerator<EnvironmentStreamEvent> {
  const reply = await postWithDevice(environment, ENVIRONMENT_STREAM_PATH, "directory", {}, signal);
  async function* text() {
    const decoder = new TextDecoder();
    for await (const chunk of reply.chunks()) yield decoder.decode(chunk, { stream: true });
    yield decoder.decode();
  }
  yield* readEnvironmentStreamEvents(text());
}

/** 一个 core 的共享布局和仓库投影；旧版 Companion 的旧投影逐条丢弃（SIGO-201）。 */
export async function listLayout(
  environment: EnvironmentConnection,
  coreId: string,
  signal: AbortSignal,
): Promise<LayoutView> {
  const reply = await postWithDevice(environment, "/api/layout", "layout-read", { coreId }, signal);
  return parseLayoutView(await readJson(reply));
}

/** 等待批准的设备凭 `/api/grant` 下发的 token 查询状态（这个 token 还不是 AccessSession，不带证明）。 */
export async function readApprovalStatus(environment: EnvironmentConnection, signal: AbortSignal) {
  const reply = await post(environment, "/api/approval", {}, signal);
  return approvalStatusSchema.parse(await readJson(reply));
}

/** 等待页「取消」：环境撤回这个 token 未处理的批准请求。 */
export async function cancelApproval(environment: EnvironmentConnection, signal: AbortSignal) {
  await (await post(environment, "/api/logout", {}, signal)).discard();
}

/** 受信设备读设备列表、AccessPolicy 与等待批准的请求。 */
export async function listDevices(environment: EnvironmentConnection, signal: AbortSignal) {
  const reply = await postWithDevice(environment, "/api/devices", "devices", {}, signal);
  return trustedDevicesSchema.parse(await readJson(reply));
}

/** 受信设备批准或拒绝一台新设备（核对码一致才批准）。 */
export async function decideApproval(
  environment: EnvironmentConnection,
  deviceId: string,
  decision: "approve" | "deny",
  signal: AbortSignal,
) {
  const reply = await postWithDevice(
    environment,
    `/api/approvals/${decision}`,
    decision,
    { deviceId },
    signal,
  );
  await reply.discard();
}

/** 订阅这台电脑的 Inbox 流：每收到一帧交出更新后的完整 Inbox；流结束即返回。 */
export async function* subscribeInbox(
  environment: EnvironmentConnection,
  signal: AbortSignal,
): AsyncGenerator<TerminalInbox> {
  const reply = await postWithDevice(environment, "/api/inbox/stream", "inbox", {}, signal);
  async function* text() {
    const decoder = new TextDecoder();
    for await (const chunk of reply.chunks()) yield decoder.decode(chunk, { stream: true });
    yield decoder.decode();
  }
  let inbox: TerminalInbox | undefined;
  for await (const event of readInboxEvents(text())) {
    inbox = applyInboxEvent(inbox, event);
    yield inbox;
  }
}

/**
 * 记一次 Inbox 标记（已读、1 小时后提醒）；标记存在那台电脑上，结果经 Inbox 流回来。
 * 锁屏动作手里只有请求身份，用 `requestIdentity` 换成条目身份。
 */
export async function markInboxEntry(
  environment: EnvironmentConnection,
  entry: InboxEntryIdentity,
  action: InboxMarkAction,
  signal: AbortSignal,
  canSend?: () => boolean,
) {
  const reply = await postWithDevice(
    environment,
    "/api/inbox/mark",
    "inbox",
    { mark: { action, entry: inboxEntryIdentity(entry) } },
    signal,
    canSend,
  );
  await reply.discard();
}

/** 快速回复页：核对请求仍有效并读终端末尾几行；过期时拿到过期说明。 */
export async function previewInboxRequest(
  environment: EnvironmentConnection,
  request: InboxRequest,
  signal: AbortSignal,
) {
  const reply = await postWithDevice(
    environment,
    "/api/inbox/preview",
    "inbox",
    { request },
    signal,
  );
  return inboxPreviewSchema.parse(await readJson(reply));
}

/**
 * 快速回复：电脑核对请求仍有效后，以这台设备的身份接管并发送按键或文本。结果未知（断线、超时）时
 * 不自动重发，由调用方提示用户打开终端核对。
 */
export async function replyInboxRequest(
  environment: EnvironmentConnection,
  request: InboxRequest,
  input: QuickReplyInput,
  signal: AbortSignal,
  canSend?: () => boolean,
) {
  const reply = await postWithDevice(
    environment,
    "/api/inbox/reply",
    "inbox",
    { request, input },
    signal,
    canSend,
  );
  return inboxReplyResultSchema.parse(await readJson(reply));
}

export async function openInboxItem(
  environment: EnvironmentConnection,
  target: InboxTarget,
  signal: AbortSignal,
) {
  const reply = await postWithDevice(environment, "/api/inbox/open", "inbox", target, signal);
  return inboxOpenResponseSchema.parse(await readJson(reply));
}

export async function registerPush(
  environment: EnvironmentConnection,
  registration: PushRegistrationForGateway,
  signal: AbortSignal,
) {
  const reply = await postWithDevice(
    environment,
    "/api/push/register",
    "push-register",
    registration,
    signal,
  );
  await reply.discard();
}

export async function* observeTerminal(
  environment: EnvironmentConnection,
  reference: TerminalReference,
  signal: AbortSignal,
) {
  const reply = await postWithDevice(
    environment,
    "/api/observe",
    "observe",
    { reference, imagePaste: true },
    signal,
  );
  async function* text() {
    const decoder = new TextDecoder();
    for await (const chunk of reply.chunks()) yield decoder.decode(chunk, { stream: true });
    yield decoder.decode();
  }
  yield* readTerminalEvents(text());
}

export async function takeTerminalControl(
  environment: EnvironmentConnection,
  { streamId, generation }: ControlVersion,
  grid: TerminalGrid,
  signal: AbortSignal,
) {
  const reply = await post(
    environment,
    "/api/terminal/control",
    { streamId, generation, grid },
    signal,
  );
  return controlReceiptSchema.parse(await readJson(reply));
}

export async function sendTerminalCommand(
  environment: EnvironmentConnection,
  { streamId, generation, receipt }: ControlVersion & ControlReceipt,
  command: TerminalCommand,
  signal: AbortSignal,
) {
  const reply = await post(
    environment,
    "/api/terminal/input",
    { streamId, generation, receipt, command },
    signal,
  );
  await reply.discard();
}
