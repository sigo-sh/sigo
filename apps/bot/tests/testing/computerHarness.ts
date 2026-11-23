// 云电脑集成测的共用装配（SIGLA-2196 / 2199）：从 BotOwner 起聊天 Run 调 `computer__*`，机器是 `@sigla/bot/testing` 的内存替身
//（vitest 配置的 COMPUTER_MACHINE 测试专用 binding，容器进不了本池）。模型侧用 provider 替身的 `[tool:NAME@{json}]` 脚本；替身经同一
// binding 的 `/control/<owner>` 脚本化起机 / 命令结果并读回。用例文件调 `registerComputerHooks()` 装上每例的重置。
import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, expect } from "vitest";

import { type EntitlementSnapshot } from "@sigla/agent-tooling";
import { type Run, type RunToolCall } from "@sigla/bot/server";
import { type FakeComputerScript, type FakeComputerState } from "@sigla/execution-target/testing";
import { fakeApiKey } from "@sigla/model-access/testing";

import type { BotOwner } from "../../src/owner/BotOwner";
import { createOwnerStores } from "../../src/owner/ownerStores";
import { preloadDeferredTools } from "./loadedTools";
import { isThreadFrame, mergedThread } from "./threadFrames";

export const ORIGIN = "https://bot.testnet.sigla.pro";
/** 本文件专用的所有者（tests/fakeServer.js）。 */
export interface ComputerTestOwner {
  readonly token: string;
  readonly userId: string;
}

/** 首片用例的所有者（tests/fakeServer.js）。 */
export const COMPUTER_OWNER: ComputerTestOwner = {
  token: "g".repeat(43),
  userId: "c0c0c0c0-c0c0-4c0c-8c0c-c0c0c0c0c0c0",
};
/** 待机与恢复用例的所有者：与上面分开，两个文件并行时替身机器（按所有者）不串。 */
export const STANDBY_OWNER: ComputerTestOwner = {
  token: "j".repeat(43),
  userId: "d0d0d0d0-d0d0-4d0d-8d0d-d0d0d0d0d0d0",
};
/** 文件工具用例的所有者（SIGLA-2200）：同上，独立替身机器。 */
export const FILES_OWNER: ComputerTestOwner = {
  token: "p".repeat(43),
  userId: "f0f0f0f0-f0f0-4f0f-8f0f-f0f0f0f0f0f0",
};

/** 计量用例的所有者（SIGLA-2201）：额度桶与结算账独立。 */
export const METER_OWNER: ComputerTestOwner = {
  token: "u".repeat(43),
  userId: "a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1",
};
/** 熔断用例的所有者（SIGLA-2202）：熔断标记 / 替身机器独立。 */
export const CIRCUIT_OWNER: ComputerTestOwner = {
  token: "v".repeat(43),
  userId: "b2b2b2b2-b2b2-4b2b-8b2b-b2b2b2b2b2b2",
};
/** 并发上限与 Stop 用例的所有者（SIGLA-2205）：独立替身机器，跨文件并行不串。 */
export const CONCURRENCY_OWNER: ComputerTestOwner = {
  token: "y".repeat(43),
  userId: "d4d4d4d4-d4d4-4d4d-8d4d-d4d4d4d4d4d4",
};
/** 重置与硬删用例的所有者（SIGLA-2206）：client = web，独立替身机器。 */
export const RESET_OWNER: ComputerTestOwner = {
  token: "z".repeat(43),
  userId: "e5e5e5e5-e5e5-4e5e-8e5e-e5e5e5e5e5e5",
};
/** 运营封禁用例的所有者（SIGLA-2207）：独立替身机器，封禁 / 解封不影响别的文件。token / id 见 `tests/fakeServer.js`。 */
export const BAN_OWNER: ComputerTestOwner = {
  token: "k".repeat(43),
  userId: "34343434-3434-4343-8343-343434343434",
};
/** 所有者存储硬上限用例的所有者（SIG-138）：打桩 databaseSize 只碰这个 DO。token / id 见 `tests/fakeServer.js`。 */
export const STORAGE_OWNER: ComputerTestOwner = {
  token: "x".repeat(43),
  userId: "38383838-3838-4383-8383-383838383838",
};
/** 本文件用的所有者（`registerComputerHooks` 设定；每个测试文件一份模块实例）。 */
export let OWNER: ComputerTestOwner = COMPUTER_OWNER;
export const LOCAL_KEK = `1:${btoa(String.fromCharCode(...new Uint8Array(32).fill(42)))}`;

export const COMPUTER_ON: EntitlementSnapshot = {
  planKey: "free",
  accessUntil: null,
  version: 0,
  features: { "bot.computer": 1, "bot.platform_allowance_daily": 100000 },
};
export const COMPUTER_OFF: EntitlementSnapshot = {
  ...COMPUTER_ON,
  features: { "bot.platform_allowance_daily": 100000 },
};

export type Frame = Record<string, unknown>;

export function call(path: string, init: { method?: string; body?: unknown } = {}) {
  return exports.default.fetch(
    new Request(ORIGIN + "/v1" + path, {
      method: init.method ?? "GET",
      headers: {
        Authorization: `Bearer ${OWNER.token}`,
        ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    }),
  );
}

export function ownerStub() {
  return env.BOT_OWNER.getByName(OWNER.userId) as unknown as DurableObjectStub<BotOwner>;
}

export function fakeServer() {
  return env.SERVER as unknown as {
    setEntitlement(userId: string, entitlement: EntitlementSnapshot | null): Promise<void>;
  };
}

/** 测试专用的替身桥 binding（只在 vitest 配置的 miniflare bindings 里，生成的 Env 类型里没有）。 */
export function computerMachine(): Fetcher {
  return (env as unknown as { readonly COMPUTER_MACHINE: Fetcher }).COMPUTER_MACHINE;
}

/** 换替身脚本并清空该所有者的机器（回到「没有电脑」）。 */
export async function scriptComputer(script: FakeComputerScript = {}): Promise<void> {
  const response = await computerMachine().fetch(
    `http://computer-machine.test/control/${OWNER.userId}`,
    { method: "PUT", body: JSON.stringify(script) },
  );
  expect(response.status).toBe(204);
}

/** 只改替身脚本、不动机器（换镜像版本 / 让 snapshot 过期 / 注入中断）。 */
export async function patchComputer(script: FakeComputerScript): Promise<void> {
  const response = await computerMachine().fetch(
    `http://computer-machine.test/control/${OWNER.userId}`,
    { method: "PATCH", body: JSON.stringify(script) },
  );
  expect(response.status).toBe(204);
}

/** 清掉所有者 BotComputer 的机器状态与 alarm（同一所有者跨用例复用，回到「没有电脑」）。 */
export async function resetComputerStorage(): Promise<void> {
  const computer = env.COMPUTER.getByName(OWNER.userId);
  // 先走 DO 自己的硬删收口：上一例的 alarm 若已在跑入待机（备份 → snapshot → 停机），`destroy` 会等它收尾再清。
  // 直接删存储不等它：负载下它的后半段会打到下一例刚换上的替身机器上（编号与 stops 串号），再把旧状态写回存储。
  await computer.destroy();
  await runInDurableObject(computer, async (_instance, state) => {
    await state.storage.deleteAlarm();
    await state.storage.deleteAll();
  });
  // 上传暂存放在 R2，DO 存储清不掉：按所有者前缀清一遍，跨用例回到「没有电脑」。
  const prefix = `upload-staging/${OWNER.userId}/`;
  let cursor: string | undefined;
  do {
    const listed = await env.COMPUTER_WORKSPACE.list({
      prefix,
      ...(cursor === undefined ? {} : { cursor }),
    });
    await Promise.all(listed.objects.map((object) => env.COMPUTER_WORKSPACE.delete(object.key)));
    cursor = listed.truncated ? listed.cursor : undefined;
  } while (cursor !== undefined);
}

export async function computerState(): Promise<FakeComputerState> {
  const response = await computerMachine().fetch(
    `http://computer-machine.test/control/${OWNER.userId}`,
  );
  return response.json<FakeComputerState>();
}

export async function installSecret(binding: unknown, value: string): Promise<void> {
  const admin = await (
    binding as Record<string, () => Promise<{ create(value: string): Promise<string> }>>
  )["SecretsStoreSecret::admin_api"]!();
  await admin.create(value).catch(() => undefined);
}

export async function createBot(): Promise<string> {
  const created = await call("/bots", { method: "POST", body: { name: "Quant" } });
  expect(created.status).toBe(201);
  const { botId } = (await created.json<{ bot: { botId: string } }>()).bot;
  await preloadDeferredTools(ownerStub(), botId);
  return botId;
}

/** 连一条线程 WS（升级票据每次都现换）。 */
export async function connect(botId: string): Promise<{ ws: WebSocket; frames: Frame[] }> {
  const ticket = await call("/ws-ticket", { method: "POST", body: { bot: botId } });
  const { ticket: value } = await ticket.json<{ ticket: string }>();
  const response = await exports.default.fetch(
    new Request(`${ORIGIN}/v1/ws?bot=${botId}&ticket=${value}`, {
      headers: { Upgrade: "websocket" },
    }),
  );
  const ws = response.webSocket!;
  const frames: Frame[] = [];
  ws.addEventListener("message", (event) => frames.push(JSON.parse(String(event.data)) as Frame));
  ws.accept();
  return { ws, frames };
}

/** 按条件等帧；上限交给用例超时的量级（高负载下一轮 Run 会超过 10 s，SIGLA-2321），条件一成立即返回。 */
export async function waitFor(frames: Frame[], probe: () => boolean): Promise<void> {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (probe()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("timed out waiting for frames");
}

/** 发一条用户消息，等这轮结束，返回最新线程（WS 帧形状同 chat.integration.test.ts）。 */
export async function chat(
  botId: string,
  text: string,
): Promise<{ thread: Frame[]; reply: string; frames: Frame[] }> {
  const { ws, frames } = await connect(botId);
  await waitFor(frames, () => frames.some((frame) => isThreadFrame(frame)));
  ws.send(
    JSON.stringify({
      type: "cf_agent_use_chat_request",
      id: "r1",
      init: {
        method: "POST",
        body: JSON.stringify({
          trigger: "submit-message",
          messages: [{ id: crypto.randomUUID(), role: "user", parts: [{ type: "text", text }] }],
          sessionToken: OWNER.token,
        }),
      },
    }),
  );
  await waitFor(frames, () =>
    frames.some(
      (frame) =>
        frame["type"] === "cf_agent_use_chat_response" &&
        frame["id"] === "r1" &&
        frame["done"] === true,
    ),
  );
  // 一个 bot 只聊一轮（用例按需新建 bot）：新线程里出现回答即本轮的回答。
  await waitFor(frames, () => (mergedThread(frames).at(-1)?.["role"] ?? "") === "assistant");
  ws.close(1000);
  const thread = mergedThread(frames) as Frame[];
  const reply = ((thread.at(-1)?.["parts"] as Frame[] | undefined) ?? [])
    .filter((part) => part["type"] === "text")
    .map((part) => String(part["text"]))
    .join("");
  return { thread, reply, frames };
}

export function execParts(thread: Frame[]): Frame[] {
  return fileParts(thread, "computer__exec");
}

/** 某一类 tool part（按工具名过滤，保序）。 */
export function fileParts(thread: Frame[], tool: string): Frame[] {
  const type = `tool-${tool}`;
  return thread
    .flatMap((message) => (message["parts"] as Frame[] | undefined) ?? [])
    .filter((part) => part["type"] === type);
}

export async function latestRun(botId: string): Promise<{ run: Run; calls: RunToolCall[] }> {
  return runInDurableObject(ownerStub(), (_i, state) => {
    const repos = createOwnerStores(state.storage);
    const [run] = repos.runs.listByBot(botId, 1);
    return { run: run!, calls: repos.runs.listToolCalls(run!.runId) };
  });
}

export const exec = (input: Record<string, unknown>, times?: number) =>
  `[tool:computer__exec${times === undefined ? "" : `*${String(times)}`}@${JSON.stringify(input)}]`;

/** 任意 tool 的 provider 替身脚本片段（`[tool:NAME*N@{json}]`）。 */
export const tool = (name: string, input: Record<string, unknown>, times?: number) =>
  `[tool:${name}${times === undefined ? "" : `*${String(times)}`}@${JSON.stringify(input)}]`;

/** 每例：解除暂停、清云电脑 KV 与机器状态、换回有权益、替身回到「没有电脑」、连好模型凭证；例后删 bot。 */
export function registerComputerHooks(owner: ComputerTestOwner = COMPUTER_OWNER): void {
  OWNER = owner;
  beforeAll(async () => {
    await installSecret(env.CREDENTIAL_KEK, LOCAL_KEK);
  });

  beforeEach(async () => {
    await env.BOT_CONFIG.put("paused", JSON.stringify({ v: 1, paused: false }));
    await env.BOT_CONFIG.delete("computer");
    await fakeServer().setEntitlement(OWNER.userId, COMPUTER_ON);
    await resetComputerStorage();
    await scriptComputer();
    const credential = await call("/credentials", {
      method: "POST",
      body: { provider: "deepseek", apiKey: fakeApiKey("deepseek", "ok") },
    });
    // 同一所有者跨用例复用：已连过回 409
    expect([201, 409]).toContain(credential.status);
  });

  afterEach(async () => {
    const { bots } = await (await call("/bots")).json<{ bots: { botId: string }[] }>();
    for (const bot of bots) await call(`/bots/${bot.botId}`, { method: "DELETE" });
  });
}
