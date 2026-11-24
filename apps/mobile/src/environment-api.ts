import type { ProofPurpose } from "@herdbeat/access/contract";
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
