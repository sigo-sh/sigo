import {
  approvalStatusSchema,
  trustedDevicesSchema,
  type ProofPurpose,
} from "@herdbeat/access/contract";
import {
  inboxOpenResponseSchema,
  type InboxTarget,
  type PushRegistration,
} from "@herdbeat/notifications/contract";
import {
  controlReceiptSchema,
  readTerminalEvents,
  terminalDirectorySchema,
  terminalInboxSchema,
  type ControlReceipt,
  type ControlVersion,
  type TerminalCommand,
  type TerminalGrid,
  type TerminalReference,
} from "@herdbeat/terminals/contract";

import {
  EnvironmentError,
  expectOk,
  readJson,
  type EnvironmentConnection,
} from "./environment/connection.ts";
import { loadOrCreateDevice } from "./environment/device-key.ts";
import { directConnection } from "./environment/direct.ts";
import { proveDevice } from "./environment/join.ts";

export { EnvironmentError };

async function post(
  environment: EnvironmentConnection,
  path: string,
  body: object,
  signal: AbortSignal,
) {
  return expectOk(await environment.post(path, body, signal));
}

/** 直连：用邀请码把本设备配对到环境（经中继的电脑改由账号代签 grant，见 environment/join.ts）。 */
export async function pairDevice(origin: string, invitation: string, signal: AbortSignal) {
  const environment = directConnection(origin);
  // 先保存密钥，配对回执丢失时仍可使用同一台已登记的设备。
  const device = await loadOrCreateDevice(origin);
  const proof = await proveDevice(environment.post, device, "pair", signal);
  await (await post(environment, "/api/pair", { ...proof, invitation }, signal)).discard();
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
) {
  const device = await environment.device();
  if (!device) throw new EnvironmentError(401);
  async function attempt() {
    if (!device) throw new EnvironmentError(401);
    const proof = await proveDevice(environment.post, device, purpose, signal);
    return post(environment, path, { ...body, ...proof }, signal);
  }
  try {
    return await attempt();
  } catch (error) {
    if (!(error instanceof EnvironmentError) || error.status !== 401) throw error;
  }
  await environment.join(signal);
  return attempt();
}

/** 环境的终端目录（按 core 分组）。 */
export async function listTerminals(environment: EnvironmentConnection, signal: AbortSignal) {
  const reply = await postWithDevice(environment, "/api/terminals", "directory", {}, signal);
  return terminalDirectorySchema.parse(await readJson(reply));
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

export async function listInbox(environment: EnvironmentConnection, signal: AbortSignal) {
  const reply = await postWithDevice(environment, "/api/inbox", "inbox", {}, signal);
  return terminalInboxSchema.parse(await readJson(reply)).entries;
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
  registration: PushRegistration,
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
  const reply = await postWithDevice(environment, "/api/observe", "observe", { reference }, signal);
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
