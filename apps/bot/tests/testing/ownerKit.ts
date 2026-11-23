// 所有者状态 / 休眠 / 硬删（SIGLA-1664）两份集成测试共用的摆设：只被 *.integration.test.ts 引用，不进 Worker bundle。
// 账户用 fakeServer 的 BOB（与别的测试文件的 ALICE 分开，硬删不波及它们）。
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect } from "vitest";

import { type Owner } from "@sigla/bot/server";
import { fakeApiKey } from "@sigla/model-access/testing";
import type { BotPushIntent } from "@sigla/notifications/contract";

import { createOwnerStores } from "../../src/owner/ownerStores";
import { CHECK_TICK_CALLBACK, LIFECYCLE_TICK_CALLBACK } from "../../src/owner/routineAlarms";
import {
  callAs,
  ownerStubOf,
  submitMessageFrame,
  upgradeAs,
  waitFor,
  type TestAccount,
} from "./ownerAccount";
import { isThreadFrame } from "./threadFrames";

export { installKek, LOCAL_KEK, ORIGIN } from "./ownerAccount";
export const BOB: TestAccount = {
  token: "b".repeat(43),
  userId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
};
export const BOB_IDENTITY = {
  userId: BOB.userId,
  masterAddress: "0x" + "b".repeat(40),
  client: "mobile" as const,
};
export const DAY = 86_400_000;

/** 预录夹具里 manual 账户保证金率 = 0.05：阈值 0.05 = 当下已成立（首检定基线、下一检命中）。 */
export const HOLDING = {
  type: "condition",
  v: 1,
  intervalMin: 5,
  conditions: [{ kind: "margin_ratio", v: 1, threshold: "0.05" }],
};
export const DAILY = {
  type: "schedule",
  v: 1,
  cadence: "daily",
  time: "08:00",
  tz: "Asia/Shanghai",
};

export function call(path: string, init: { method?: string; body?: unknown } = {}) {
  return callAs(BOB, path, init);
}

/** 每次现取 stub：硬删后实例会自重置，旧 stub 不再可用。 */
export function ownerStub() {
  return ownerStubOf(BOB);
}

export async function openAccess(): Promise<void> {
  await env.BOT_CONFIG.put("paused", JSON.stringify({ v: 1, paused: false }));
  await env.BOT_CONFIG.delete("quota");
  await setBotSubscriptions(1);
}

/** fakeServer 的活跃 bot 推送订阅数（-1 = 推送栈没开，RPC 抛错）。 */
export function setBotSubscriptions(count: number): Promise<void> {
  const server = env.SERVER as unknown as {
    setBotSubscriptions(u: string, n: number): Promise<void>;
  };
  return server.setBotSubscriptions(BOB.userId, count);
}

export async function pushedIntents(): Promise<BotPushIntent[]> {
  const server = env.SERVER as unknown as { pushedIntents(): Promise<BotPushIntent[]> };
  return (await server.pushedIntents()).filter((intent) => intent.userId === BOB.userId);
}

/** 等 Queue 把意图送到替身消费者（本地 Queue 异步投递）。 */
export async function intentsWhere(match: (intent: BotPushIntent) => boolean, count = 1) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const found = (await pushedIntents()).filter(match);
    if (found.length >= count) return found;
    await sleep(50);
  }
  throw new Error("push intents did not arrive");
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function connectModel(): Promise<void> {
  const response = await call("/credentials", {
    method: "POST",
    body: {
      provider: "deepseek",
      apiKey: fakeApiKey("deepseek", "ok"),
    },
  });
  expect(response.status).toBe(201);
}

export async function createBot(): Promise<string> {
  const response = await call("/bots", { method: "POST", body: { name: "Watcher" } });
  expect(response.status).toBe(201);
  return (await response.json<{ bot: { botId: string } }>()).bot.botId;
}

export async function createRoutine(botId: string, trigger: unknown = HOLDING): Promise<string> {
  const response = await call(`/bots/${botId}/routines`, {
    method: "POST",
    body: { name: "Margin", task: "explain", trigger, modelSlot: "check" },
  });
  expect(response.status).toBe(201);
  return (await response.json<{ routine: { routineId: string } }>()).routine.routineId;
}

export function jobs(fn: string) {
  return runInDurableObject(ownerStub(), (_i, state) =>
    state.storage.sql
      .exec<{ id: string; time: number; payload: string }>(
        "SELECT id, time, payload FROM cf_agents_jobs WHERE fn = ?",
        fn,
      )
      .toArray(),
  );
}

/** 快进时钟：把这类 job（可按 payload 再筛）拨到「刚到期」，跑一次 alarm。 */
export async function fastForward(fn: string, payloadIncludes = ""): Promise<void> {
  await runInDurableObject(ownerStub(), (_i, state) => {
    const job = state.storage.sql
      .exec<{ id: string; payload: string }>(
        "SELECT id, payload FROM cf_agents_jobs WHERE fn = ?",
        fn,
      )
      .toArray()
      .find((row) => row.payload.includes(payloadIncludes));
    if (job === undefined) throw new Error(`no ${fn} job`);
    state.storage.sql.exec(
      "UPDATE cf_agents_jobs SET time = ? WHERE id = ?",
      Date.now() - 1000,
      job.id,
    );
  });
  await runDurableObjectAlarm(ownerStub());
}

export const fastForwardCheck = () => fastForward(CHECK_TICK_CALLBACK, '"intervalMin":5');
export const fastForwardLifecycle = () => fastForward(LIFECYCLE_TICK_CALLBACK);

export function owner(): Promise<Owner | null> {
  return runInDurableObject(ownerStub(), (_i, state) =>
    createOwnerStores(state.storage).owner.get(),
  );
}

/** 直接改 owner 行（模拟时间流逝）。 */
export function patchOwner(sql: string, ...bindings: (string | number)[]): Promise<void> {
  return runInDurableObject(ownerStub(), (_i, state) => {
    state.storage.sql.exec(`UPDATE bot_owner SET ${sql} WHERE id = 1`, ...bindings);
  });
}

export function runsOfRoutine(routineId: string) {
  return runInDurableObject(ownerStub(), (_i, state) =>
    createOwnerStores(state.storage).runs.listByRoutine(routineId, 50),
  );
}

export async function settledRuns(routineId: string, count = 1) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const runs = await runsOfRoutine(routineId);
    if (runs.length >= count && runs.every((run) => run.status !== "running")) return runs;
    await sleep(100);
  }
  throw new Error("routine runs did not settle");
}

/** 一条 WS 连接：只记帧与关闭码。 */
export class Client {
  readonly frames: Record<string, unknown>[] = [];
  closed: { code: number } | null = null;
  readonly ws: WebSocket;

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.addEventListener("message", (event) => {
      this.frames.push(JSON.parse(String(event.data)) as Record<string, unknown>);
    });
    ws.addEventListener("close", (event) => {
      this.closed = { code: event.code };
    });
    ws.accept();
  }

  /** 换票 + 升级；不是 101 时回响应状态码。`account` 默认 BOB 的主会话。 */
  static async open(bot: string, account: TestAccount = BOB): Promise<Client | number> {
    const ws = await upgradeAs(account, bot);
    if (typeof ws === "number") return ws;
    const client = new Client(ws);
    await client.until(() => client.frames.some((frame) => isThreadFrame(frame)));
    return client;
  }

  send(requestId: string, text: string): void {
    this.ws.send(submitMessageFrame(BOB, requestId, text));
  }

  done(requestId: string): Promise<unknown> {
    return this.until(() =>
      this.frames.find(
        (frame) =>
          frame["type"] === "cf_agent_use_chat_response" &&
          frame["id"] === requestId &&
          frame["done"] === true,
      ),
    );
  }

  // 上限给到用例超时的量级（高负载下一轮 Run 会超过 10 s，SIGLA-2321）；条件一成立即返回。
  until<T>(probe: () => T | null | undefined | false, timeoutMs = 60_000): Promise<T> {
    return waitFor(probe, timeoutMs, 50);
  }

  close(): void {
    if (this.closed === null) this.ws.close(1000);
  }
}
