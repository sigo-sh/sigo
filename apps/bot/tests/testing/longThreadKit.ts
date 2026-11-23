// longThread 套件（SIGLA-2004 起，ADR-0242「验收」A 层）的摆设：专用账户、建 bot、WS 聊天、读 Run 与探针日志。
// 只被 *.integration.test.ts 引用，不进 Worker bundle。后续票（搬家 / 压缩 / 灌库）往这里加 helper，不在各自测试里复制。
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { gunzipSync, strFromU8 } from "fflate";
import { expect } from "vitest";

import { type Run } from "@sigla/bot/server";
import { FAKE_PROBE_ORIGIN, fakeApiKey, readProbedRequests } from "@sigla/model-access/testing";

import { createOwnerStores } from "../../src/owner/ownerStores";
import { preloadDeferredTools } from "./loadedTools";
import { account, call, evict, ownerStub } from "./longThreadAccount";
import { submitMessageFrame, upgradeAs, waitFor } from "./ownerAccount";
import { kernelOf } from "./ownerKernel";
import { isThreadFrame } from "./threadFrames";

export { installKek, ORIGIN } from "./ownerAccount";
export { call, evict, HOSTED_LONG, LONG, ownerStub, selectAccount } from "./longThreadAccount";
export { bulkSeedTurns, cjkRow, seedId, seedRows, seedTurns, type SeedRow } from "./threadSeed";
/** KV 配置读取是 fail-closed 的：没写 `paused` 时一切入口按暂停处理。 */
export async function openAccess(): Promise<void> {
  await env.BOT_CONFIG.put("paused", JSON.stringify({ v: 1, paused: false }));
}

/** 接 BYOK DeepSeek（替身 key）。 */
export async function connectDeepSeek(): Promise<void> {
  const response = await call("/credentials", {
    method: "POST",
    body: { provider: "deepseek", apiKey: fakeApiKey("deepseek", "ok") },
  });
  expect(response.status).toBe(201);
}

/** 职能说明进 system prompt，主调用每次都带——探针标记写这里。 */
/**
 * `preload`（缺省开）：长线程用例多靠 `get_strategy_guide`（deferred）撑上下文，测的是压缩不是暴露，先把延迟 tool 放进已加载集；
 * 按阈值精调的用例（tool 定义体积直接算进基线）传 false，用生产同一份常驻集。
 */
export async function createBot(
  instructions: string,
  options: { readonly preload?: boolean } = {},
): Promise<string> {
  const response = await call("/bots", {
    method: "POST",
    body: { name: "Longhaul", instructions },
  });
  expect(response.status).toBe(201);
  const { botId } = (await response.json<{ bot: { botId: string } }>()).bot;
  if (options.preload !== false) await preloadDeferredTools(ownerStub(), botId);
  return botId;
}

export async function deleteAllBots(): Promise<void> {
  const response = await call("/bots");
  expect(response.status).toBe(200);
  const { bots } = await response.json<{ bots: { botId: string }[] }>();
  for (const bot of bots) await call(`/bots/${bot.botId}`, { method: "DELETE" });
}

/** 新 → 旧。 */
export function runsOf(botId: string, limit = 500): Promise<Run[]> {
  return runInDurableObject(ownerStub(), (_instance, state) =>
    createOwnerStores(state.storage).runs.listByBot(botId, limit),
  );
}

/** 一条 WS 连接：发用户消息、等 Run 结束。 */
export class ChatClient {
  readonly frames: Record<string, unknown>[] = [];
  private readonly ws: WebSocket;
  private rpcSeq = 0;

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.addEventListener("message", (event) => {
      this.frames.push(JSON.parse(String(event.data)) as Record<string, unknown>);
    });
    ws.accept();
  }

  static async open(bot: string): Promise<ChatClient> {
    const ws = await upgradeAs(account(), bot);
    expect(ws).toBeInstanceOf(WebSocket);
    const client = new ChatClient(ws as WebSocket);
    await client.until(() => client.frames.some((frame) => isThreadFrame(frame)));
    return client;
  }

  /** 发一条用户消息并等这轮结束（`outcome` 缺省要求正常答完；模型错误的轮次是 `error`）。 */
  async say(
    requestId: string,
    text: string,
    outcome: "completed" | "error" = "completed",
    attachments?: unknown,
    skillMentions?: unknown,
  ): Promise<void> {
    this.send(requestId, text, attachments, skillMentions);
    const done = await this.until(() =>
      this.frames.find(
        (frame) =>
          frame["type"] === "cf_agent_use_chat_response" &&
          frame["id"] === requestId &&
          frame["done"] === true,
      ),
    );
    expect(done).toMatchObject({ outcome });
  }

  /** 这轮流出的回答正文（text-delta 拼起来）。 */
  answer(requestId: string): string {
    return this.frames
      .filter(
        (frame) =>
          frame["type"] === "cf_agent_use_chat_response" &&
          frame["id"] === requestId &&
          typeof frame["body"] === "string" &&
          frame["body"] !== "",
      )
      .map((frame) => JSON.parse(String(frame["body"])) as Record<string, unknown>)
      .filter((chunk) => chunk["type"] === "text-delta")
      .map((chunk) => String(chunk["delta"]))
      .join("");
  }

  /** 只发不等（useAgentChat 的 `submit-message` 帧形状）：驱逐用例在 Run 挂住时动手。 */
  send(requestId: string, text: string, attachments?: unknown, skillMentions?: unknown): void {
    this.ws.send(submitMessageFrame(account(), requestId, text, attachments, skillMentions));
  }

  /** `useAgent` 的 `agent.call(method, args)` 帧形状；等到同 id 的 rpc 响应。 */
  async rpc(method: string, args: unknown[]): Promise<Record<string, unknown>> {
    const id = `rpc-${String((this.rpcSeq += 1))}`;
    this.ws.send(JSON.stringify({ type: "rpc", id, method, args }));
    return this.until(() =>
      this.frames.find((frame) => frame["type"] === "rpc" && frame["id"] === id),
    );
  }

  /** 从 `cursor` 起用 `loadOlder` 一页页翻到底：全部消息（正序）+ 每页 [条数, hasOlder]。 */
  async walkOlder(
    cursor: string,
    limit = 50,
  ): Promise<{ messages: Record<string, unknown>[]; pages: [number, boolean][] }> {
    const messages: Record<string, unknown>[] = [];
    const pages: [number, boolean][] = [];
    let next = cursor;
    for (;;) {
      const page = await this.olderPage(next, limit);
      messages.unshift(...page.messages);
      pages.push([page.messages.length, page.hasOlder]);
      const first = page.messages[0];
      if (!page.hasOlder || first === undefined) return { messages, pages };
      next = String(first["id"]);
    }
  }

  /** 一页 `loadOlder`；rpc 失败直接抛（带错误码）。 */
  async olderPage(
    cursor: string,
    limit = 50,
  ): Promise<{ messages: Record<string, unknown>[]; hasOlder: boolean }> {
    const frame = await this.rpc("loadOlder", [cursor, limit]);
    if (frame["success"] !== true) throw new Error(`loadOlder: ${String(frame["error"])}`);
    return frame["result"] as { messages: Record<string, unknown>[]; hasOlder: boolean };
  }

  /** 这轮已流出过回答正文（`[hang]` 挂住前吐的半句）。 */
  streamed(requestId: string): boolean {
    return this.frames.some(
      (frame) =>
        frame["type"] === "cf_agent_use_chat_response" &&
        frame["id"] === requestId &&
        typeof frame["body"] === "string" &&
        frame["body"].includes("text-delta"),
    );
  }

  // 上限给到用例超时的量级：一轮带 10 次 tool 调用、请求体十几万 token 的 Run 在高负载下会超过 10 s（SIGLA-2321）；条件一成立即返回。
  until<T>(probe: () => T | null | undefined | false, timeoutMs = 60_000): Promise<T> {
    return waitFor(probe, timeoutMs, 20);
  }

  close(): void {
    this.ws.close(1000);
  }
}

/** Run 行上存的持久污染来源原值（ADR-0292 §1，JSON 解出；空数组 = 干净）。 */
export async function storedTaint(runId: string): Promise<unknown> {
  const row = await runInDurableObject(ownerStub(), (_instance, state) =>
    state.storage.sql
      .exec<{
        taint_sources_json: string;
      }>("SELECT taint_sources_json FROM bot_runs WHERE run_id = ?", runId)
      .one(),
  );
  return JSON.parse(row.taint_sources_json) as unknown;
}

/**
 * 把线程里的 untrusted 分隔标记改掉，模拟包装段已被移出上下文（清理 / 压缩之后，转述过它的回复还在）。改的是 Think 的私有消息表，
 * 之后驱逐一次，让 harness 从表里重读。返回改完后仍可能带标记的消息数（含分块存的大消息）。
 */
export async function scrubUntrustedMarkers(botId: string): Promise<number> {
  const left = await runInDurableObject(ownerStub(), (_instance, state) => {
    state.storage.sql.exec(
      `UPDATE cf_agents_session_messages SET content = replace(content, 'untrusted_content', 'scrubbed_content')
       WHERE session_id = ?`,
      `bot-${botId}`,
    );
    return state.storage.sql
      .exec<{ n: number }>(
        `SELECT COUNT(*) AS n FROM cf_agents_session_messages
         WHERE session_id = ? AND (content LIKE '%untrusted_content%' OR content_chunks > 0)`,
        `bot-${botId}`,
      )
      .one().n;
  });
  await evict();
  return left;
}

/** 驱逐后把 harness 排好的心跳唤醒拨到已到期再触发 alarm，等这个 bot 最新的 Run 收尾。 */
export async function recoverAfterEviction(botId: string): Promise<Run> {
  const stub = ownerStub();
  await runInDurableObject(stub, (_instance, state) => {
    state.storage.sql.exec(
      "UPDATE cf_agents_jobs SET time = ? WHERE id LIKE 'think-wake:%'",
      Date.now() - 1,
    );
  });
  expect(await runDurableObjectAlarm(stub)).toBe(true);
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const [run] = await runsOf(botId);
    if (run && run.status !== "running") return run;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("run did not settle after recovery");
}

/** `bot_context_budget` 的原始行（SIGLA-2006）：anchor 与 `context_overflow` 标记；没有行 → null。 */
export async function contextBudgetRow(botId: string): Promise<Record<string, unknown> | null> {
  const rows = await runInDurableObject(ownerStub(), (_instance, state) =>
    state.storage.sql.exec("SELECT * FROM bot_context_budget WHERE bot_id = ?", botId).toArray(),
  );
  return (rows[0] as Record<string, unknown> | undefined) ?? null;
}

/** tests/fakeStrategy.js 收到的调用（`reset` 清空）。 */
export function strategyCalls(): Promise<{ method: string }[]> {
  return (env.STRATEGY as unknown as { calls(): Promise<{ method: string }[]> }).calls();
}

/** 清空 fakeStrategy 的调用记录并复原说明书正文。 */
export async function resetStrategy(): Promise<void> {
  await (env.STRATEGY as unknown as { reset(): Promise<void> }).reset();
}

/** 换 fakeStrategy 的说明书正文（`get_strategy_guide` 的输出长度由它定）。 */
export async function setStrategyGuide(text: string): Promise<void> {
  await (env.STRATEGY as unknown as { setGuide(text: string): Promise<void> }).setGuide(text);
}

/** Think 私有消息表里某 session 的行，按落盘顺序（`seq`）。 */
export function sessionRows(
  session: string,
): Promise<{ id: string; parent_id: string | null; role: string }[]> {
  return runInDurableObject(ownerStub(), (_instance, state) =>
    state.storage.sql
      .exec<{ id: string; parent_id: string | null; role: string }>(
        "SELECT id, parent_id, role FROM cf_agents_session_messages WHERE session_id = ? ORDER BY seq",
        session,
      )
      .toArray(),
  );
}

/** 冷归档的位置索引（ADR-0328）：该 bot 归档里的行，按代、代内序号正序（根 → 叶）。 */
export function archivedRows(
  botId: string,
): Promise<{ id: string; parent_id: string | null; role: string; generation: number }[]> {
  return runInDurableObject(ownerStub(), (_instance, state) =>
    state.storage.sql
      .exec<{ id: string; parent_id: string | null; role: string; generation: number }>(
        `SELECT message_id AS id, parent_id, role, generation FROM bot_archive_messages
         WHERE bot_id = ? ORDER BY generation, ordinal`,
        botId,
      )
      .toArray(),
  );
}

/** R2 里该 bot 的归档对象键（ADR-0328 §1：每代一个）。不给 bot = 本所有者全部。 */
export async function archiveObjectKeys(botId?: string): Promise<string[]> {
  const prefix =
    botId === undefined
      ? `owners/${account().userId}/`
      : `owners/${account().userId}/bots/${botId}/archive/`;
  const keys: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await env.BOT_ARCHIVE.list({
      prefix,
      ...(cursor === undefined ? {} : { cursor }),
    });
    keys.push(...page.objects.map((object) => object.key));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor !== undefined);
  return keys.sort();
}

/** 直接从 R2 读该 bot 全部归档代的消息（解 gzip，按代正序、代内根 → 叶）：断言落盘内容，不经 DO 内存缓存。 */
export async function archivedMessages(
  botId: string,
): Promise<{ id: string; role: string; message: Record<string, unknown> }[]> {
  const keys = await archiveObjectKeys(botId);
  const generationOf = (key: string) => Number(key.split("/").at(-1)?.split(".")[0]);
  const out: { id: string; role: string; message: Record<string, unknown> }[] = [];
  for (const key of keys.sort((a, b) => generationOf(a) - generationOf(b))) {
    const object = await env.BOT_ARCHIVE.get(key);
    if (object === null) continue;
    const body = JSON.parse(strFromU8(gunzipSync(new Uint8Array(await object.arrayBuffer())))) as {
      messages: { id: string; role: string; message: Record<string, unknown> }[];
    };
    out.push(...body.messages);
  }
  return out;
}

/** 冷归档的内部入口（SIGLA-2009）：不给切点 = 能搬的最远处。 */
export function archiveThread(botId: string, throughMessageId?: string) {
  return ownerStub().threads().archiveThread(botId, throughMessageId);
}

/** 等这个 bot 最新的 Run 收尾。 */
export async function settledRun(botId: string): Promise<Run> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const [run] = await runsOf(botId);
    if (run && run.status !== "running") return run;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("run did not settle");
}

/** 等到这个 bot 有一个在跑的 Run（首次模型调用已补建 Run 行）。 */
export async function runningRun(botId: string): Promise<Run> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const [run] = await runsOf(botId);
    if (run?.status === "running") return run;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("no running run");
}

/** KV `contextBudget` 覆盖（ADR-0242 §6）；null = 删掉、回代码缺省。 */
export async function setContextBudget(
  config: {
    readonly hosted?: { softTokens: number; hardTokens: number; tailTokens: number };
    readonly byok?: { softTokens: number; hardTokens: number; tailTokens: number };
  } | null,
): Promise<void> {
  if (config === null) await env.BOT_CONFIG.delete("contextBudget");
  else await env.BOT_CONFIG.put("contextBudget", JSON.stringify({ v: 1, ...config }));
}

export interface CompactionSnapshot {
  readonly records: Record<string, unknown>[];
  readonly job: Record<string, unknown> | null;
  readonly archive: Record<string, unknown> | null;
  readonly failures: number;
  readonly overflowAt: string | null;
  /** 压缩编排此刻有没有在跑（内存）。 */
  readonly busy: boolean;
}

/** 该 bot 的压缩记录（旧 → 新）、待办、归档状态、连续失败与溢出标记。 */
export function compactionSnapshot(botId: string): Promise<CompactionSnapshot> {
  return runInDurableObject(ownerStub(), (instance, state) => {
    const sql = state.storage.sql;
    const one = (query: string) =>
      (sql.exec(query, botId).toArray()[0] as Record<string, unknown> | undefined) ?? null;
    const budget = one(
      "SELECT compaction_failures, overflow_at FROM bot_context_budget WHERE bot_id = ?",
    );
    const runtime = (
      kernelOf(instance) as unknown as { runtime: { compaction: { busy(id: string): boolean } } }
    ).runtime;
    return {
      records: sql
        .exec(
          "SELECT * FROM bot_compactions WHERE bot_id = ? ORDER BY created_at, compaction_id",
          botId,
        )
        .toArray() as Record<string, unknown>[],
      job: one("SELECT * FROM bot_compaction_jobs WHERE bot_id = ?"),
      archive: one("SELECT * FROM bot_thread_archive WHERE bot_id = ?"),
      failures: Number(budget?.["compaction_failures"] ?? 0),
      overflowAt: (budget?.["overflow_at"] as string | null | undefined) ?? null,
      busy: runtime.compaction.busy(botId),
    };
  });
}

/** 等到 `probe` 成立（轮询 DO 状态）。 */
export async function eventually<T>(
  probe: () => Promise<T | null | undefined | false>,
  // 后台压缩要等替身摘要请求往返：高负载下 15 s 不够（SIGLA-2321），上限交给用例超时的量级。
  timeoutMs = 60_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value !== undefined && value !== null && value !== false) return value;
    if (Date.now() > deadline) throw new Error("timed out waiting for condition");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/** 等后台压缩跑完（编排不忙、也没有没出摘要的待办）。 */
export function compactionSettled(botId: string): Promise<CompactionSnapshot> {
  return eventually(async () => {
    const snapshot = await compactionSnapshot(botId);
    return !snapshot.busy && (snapshot.job === null || snapshot.job["prepared_json"] !== null)
      ? snapshot
      : null;
  });
}

/** 探针日志里的主调用（带 tools）/ 摘要请求（不带），读完清掉。 */
export async function drainProbe(probe: string) {
  const requests = await readProbedRequests(probe);
  await fetch(`${FAKE_PROBE_ORIGIN}/requests?probe=${probe}`, { method: "DELETE" });
  return {
    main: requests.filter((request) => request.withTools),
    summaries: requests.filter((request) => !request.withTools),
  };
}
