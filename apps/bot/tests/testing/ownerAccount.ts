// 所有者 DO 集成测试的共用底座（SIGLA-2015 合并 `ownerKit` 与 `longThreadKit` 的重复）：KEK、按账户发请求、取 stub、WS 升级、
// `submit-message` 帧、轮询。只被 *.integration.test.ts 经两个 kit 引用，不进 Worker bundle。账户由各 kit 自己定（fakeServer 的会话表）。
import { env, exports } from "cloudflare:workers";

import type { BotOwner } from "../../src/owner/BotOwner";

export const ORIGIN = "https://bot.testnet.sigla.pro";
export const LOCAL_KEK = `1:${btoa(String.fromCharCode(...new Uint8Array(32).fill(42)))}`;
/** 委托根（交易执行环境，SIG-88）/ token MAC 根的测试值（SIG-82）：与凭证 KEK 各不相同，三根互不相通。 */
export const LOCAL_DELEGATION_KEK = `1:${btoa(String.fromCharCode(...new Uint8Array(32).fill(43)))}`;
export const LOCAL_TOKEN_MAC_ROOT = `1:${btoa(String.fromCharCode(...new Uint8Array(32).fill(44)))}`;

/** `tests/fakeServer.js` 会话表里的一个账户。 */
export interface TestAccount {
  readonly token: string;
  readonly userId: string;
}

export function callAs(
  account: TestAccount,
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<Response> {
  return exports.default.fetch(
    new Request(ORIGIN + "/v1" + path, {
      method: init.method ?? "GET",
      headers: {
        Authorization: `Bearer ${account.token}`,
        ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    }),
  );
}

/** 每次现取：硬删 / 驱逐后旧 stub 作废。 */
export function ownerStubOf(account: TestAccount): DurableObjectStub<BotOwner> {
  return env.BOT_OWNER.getByName(account.userId) as unknown as DurableObjectStub<BotOwner>;
}

export async function installKek(): Promise<void> {
  await installSecret(env.CREDENTIAL_KEK, LOCAL_KEK);
}

/** 经 miniflare admin 面把值写进本地 Secrets Store 的一个 binding；已存在就跳过。 */
export async function installSecret(binding: unknown, value: string): Promise<void> {
  const admin = await (
    binding as Record<string, () => Promise<{ create(value: string): Promise<string> }>>
  )["SecretsStoreSecret::admin_api"]!();
  await admin.create(value).catch(() => undefined);
}

/** 换票 + 升级；不是 201 / 101 时回那一步的状态码。 */
export async function upgradeAs(account: TestAccount, bot: string): Promise<WebSocket | number> {
  const ticket = await callAs(account, "/ws-ticket", { method: "POST", body: { bot } });
  if (ticket.status !== 201) return ticket.status;
  const { ticket: value } = await ticket.json<{ ticket: string }>();
  const response = await exports.default.fetch(
    new Request(`${ORIGIN}/v1/ws?bot=${bot}&ticket=${value}`, {
      headers: { Upgrade: "websocket" },
    }),
  );
  return response.status === 101 ? response.webSocket! : response.status;
}

/** useAgentChat 的 `submit-message` 帧。 */
export function submitMessageFrame(
  account: TestAccount,
  requestId: string,
  text: string,
  attachments?: unknown,
  skillMentions?: unknown,
): string {
  return JSON.stringify({
    type: "cf_agent_use_chat_request",
    id: requestId,
    init: {
      method: "POST",
      body: JSON.stringify({
        trigger: "submit-message",
        messages: [{ id: `m-${requestId}`, role: "user", parts: [{ type: "text", text }] }],
        sessionToken: account.token,
        ...(attachments === undefined ? {} : { attachments }),
        ...(skillMentions === undefined ? {} : { skillMentions }),
      }),
    },
  });
}

/** 轮询到 `probe` 给出值（同步探针，如读已收的帧）。 */
export async function waitFor<T>(
  probe: () => T | null | undefined | false,
  timeoutMs: number,
  intervalMs: number,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = probe();
    if (value !== undefined && value !== null && value !== false) return value;
    if (Date.now() > deadline)
      throw new Error(`timed out after ${String(timeoutMs)} ms waiting for probe`);
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}
