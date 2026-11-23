// Telegram connector（SIGLA-2400，ADR-0291 §3.5 / ADR-0289 §2 `account_link` / ADR-0295 §7）经真 Worker 入口：发起绑定拿 `t.me` 链接 →
// webhook（核 secret token）收到私聊里的 `/start <payload>` → 按一次性 nonce 消费草稿：新 chat 停在待确认，发起端带完成码看账号、确认
// 才落连接（chat_id 写进所有者 DO，SIGLA-2380 review 第 1 条）→ 回执写明 Sigla 账号、带 Disconnect 按钮（chat 主人自行解绑）；nonce 重放 /
// 过期被拒；webhook 不把非绑定消息当绑定（对话归 Channel，见 channel.integration.test.ts）；`telegram__send_message` 是自有写（additive），收件人恒为所有者本人、关闭链接预览；Routine 在
// `auto_own` 下自动推送；被拉黑转 `needs_reauth`；Telegram 来文的交易写过策略闸带入口，闸内自动档也转手机审批（SIG-80）。Bot API 是 `@sigla/bot/testing` 的替身（按真实主机 `api.telegram.org` 拦截）。
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  FAKE_TELEGRAM_WEBHOOK_SECRET,
  fakeTelegramCallbackUpdate,
  fakeTelegramUpdate,
} from "@sigla/connectors/testing";
import { fakeApiKey } from "@sigla/model-access/testing";
import type { AttestedAgentAuthorization, TradingPolicyView } from "@sigla/trade-execution/server";
import { signAgentApprovalForTest } from "@sigla/trade-execution/testing";

import { answerTrade, callExecution, eventually } from "../tests/testing/execution";
import {
  callAs,
  installKek,
  ORIGIN,
  ownerStubOf,
  type TestAccount,
} from "../tests/testing/ownerAccount";
import { kernelOf } from "../tests/testing/ownerKernel";
import type { OwnerConnectors } from "./owner/ownerConnectors";
import { createOwnerStores } from "./owner/ownerStores";
import { ROUTINE_FIRE_CALLBACK } from "./owner/routineAlarms";

const TINA: TestAccount = { token: "F".repeat(43), userId: "f6f6f6f6-f6f6-4f6f-8f6f-f6f6f6f6f6f6" };
const CONNECTOR = "telegram";
const SEND = "telegram__send_message";

type Frame = Record<string, unknown>;
type Owner = { connectors: OwnerConnectors };

function call(path: string, init: { method?: string; body?: unknown } = {}) {
  return callAs(TINA, path, init);
}

function stub() {
  return ownerStubOf(TINA);
}

/** 每个用例一个独立的 chat：替身状态按 chat 分区。 */
function chatId(): number {
  return 100_000 + Math.floor(Math.random() * 900_000_000);
}

async function control(op: string, chat: number) {
  return fetch(`https://api.telegram.org/__fake/${op}?chat=${String(chat)}`, {
    method: op === "messages" ? "GET" : "POST",
  });
}

async function messages(chat: number) {
  return (
    await (
      await control("messages", chat)
    ).json<{
      messages: {
        text: string;
        linkPreviewDisabled: boolean;
        messageId: number;
        buttons: { text: string; callbackData: string }[];
      }[];
    }>()
  ).messages;
}

async function createBot(name: string): Promise<string> {
  const response = await call("/bots", { method: "POST", body: { name } });
  expect(response.status).toBe(201);
  return (await response.json<{ bot: { botId: string } }>()).bot.botId;
}

async function link(bots: readonly string[]) {
  const response = await call(`/connections/${CONNECTOR}/link`, {
    method: "POST",
    body: { bots, client: "web" },
  });
  expect(response.status).toBe(200);
  return response.json<{
    draftId: string;
    linkUrl: string;
    expiresAt: string;
    completionCode: string;
  }>();
}

async function review(draftId: string, code: string) {
  return call(`/connections/drafts/${draftId}/review`, { method: "POST", body: { code } });
}

async function confirm(draftId: string, code: string) {
  const response = await call(`/connections/drafts/${draftId}/confirm`, {
    method: "POST",
    body: { code },
  });
  expect(response.status).toBe(200);
  return (await response.json<{ draft: Frame }>()).draft;
}

function payloadOf(linkUrl: string): string {
  return new URL(linkUrl).searchParams.get("start") ?? "";
}

function webhook(update: unknown, secret: string | null = FAKE_TELEGRAM_WEBHOOK_SECRET) {
  return exports.default.fetch(
    new Request(`${ORIGIN}/v1/telegram/webhook`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(secret === null ? {} : { "X-Telegram-Bot-Api-Secret-Token": secret }),
      },
      body: JSON.stringify(update),
    }),
  );
}

function pressStart(chat: number, payload: string, username = "trader") {
  return webhook(fakeTelegramUpdate({ chatId: chat, text: `/start ${payload}`, username }));
}

/** 绑定时为该 bot 建的私聊 topic（替身记的 thread id）。 */
async function topicOf(chat: number, botName: string): Promise<number> {
  const { topics } = await (
    await control("topics", chat)
  ).json<{ topics: { name: string; messageThreadId: number }[] }>();
  const topic = topics.find((item) => item.name === botName);
  if (topic === undefined) throw new Error(`no topic for ${botName}`);
  return topic.messageThreadId;
}

async function draft(draftId: string) {
  return (await (await call(`/connections/drafts/${draftId}`)).json<{ draft: Frame }>()).draft;
}

async function connections() {
  return (
    await (
      await call("/connections")
    ).json<{
      connections: {
        connectionId: string;
        connectorId: string;
        alias: string;
        externalAccount: string | null;
        status: string;
        writable: boolean;
        writeAuthorized: boolean;
        grants: { botId: string; level: string }[];
      }[];
    }>()
  ).connections;
}

/** 绑一个 Telegram 私聊（点 Start + 发起端确认），回连接 id。 */
async function linkChat(chat: number, bots: readonly string[], username = "trader") {
  const { draftId, linkUrl, completionCode } = await link(bots);
  expect((await pressStart(chat, payloadOf(linkUrl), username)).status).toBe(200);
  const settled = await confirm(draftId, completionCode);
  expect(settled).toMatchObject({ status: "active" });
  return String(settled["connectionId"]);
}

function setGrant(connectionId: string, botId: string, body: Record<string, unknown>) {
  return call(`/connections/${connectionId}/grants/${botId}`, { method: "PUT", body });
}

function requestWrite(botId: string, input: unknown) {
  return runInDurableObject(stub(), (instance) =>
    (kernelOf(instance) as unknown as Owner).connectors.requestWrite({
      botId,
      name: SEND,
      input,
      runId: null,
      source: "user",
      toolCallId: crypto.randomUUID(),
      taintSources: [],
      presetModel: true,
      provenance: { ownerTexts: [], toolTexts: [] },
    }),
  );
}

async function cleanOwner() {
  const { bots } = await (await call("/bots")).json<{ bots: { botId: string }[] }>();
  for (const bot of bots) await call(`/bots/${bot.botId}`, { method: "DELETE" });
  await runInDurableObject(stub(), (_i, state) => {
    state.storage.sql.exec("DELETE FROM conn_connections WHERE connection_id <> 'hl'");
    state.storage.sql.exec("DELETE FROM conn_connection_drafts");
  });
}

beforeAll(installKek);

beforeEach(async () => {
  await env.BOT_CONFIG.put("paused", JSON.stringify({ v: 1, paused: false }));
  await env.BOT_CONFIG.delete("connectors");
});

afterEach(cleanOwner);

describe("绑定（ADR-0289 §2 account_link / ADR-0295 §7）", () => {
  it("目录列出 Telegram（link）；发起绑定回 t.me 链接 + 完成码；点 Start 停在待确认，确认才落连接（chat_id 进 DO），勾选的 bot 默认 Read，回执带 Sigla 账号与 Disconnect", async () => {
    const picked = await createBot("Picked");
    const catalog = await (await call("/connectors")).json<{ connectors: Frame[] }>();
    expect(catalog.connectors).toContainEqual({
      connectorId: CONNECTOR,
      title: "Telegram",
      provider: "Telegram",
      method: "link",
      connected: 0,
      limit: 5,
    });
    const { draftId, linkUrl, completionCode } = await link([picked]);
    expect(completionCode).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(linkUrl).toMatch(
      /^https:\/\/t\.me\/sigla_testnet_bot\?start=[0-9a-f]{32}[A-Za-z0-9_-]{32}$/,
    );
    expect(await draft(draftId)).toMatchObject({ status: "pending" });

    const chat = chatId();
    const response = await pressStart(chat, payloadOf(linkUrl), "deskbot");
    expect(response.status).toBe(200);
    // 待确认：轮询看不到账号；连接还没落；私聊里只说回 Sigla 确认（不提 Sigla 账号）
    expect(await draft(draftId)).toMatchObject({ status: "confirming", externalAccount: null });
    expect((await connections()).some((item) => item.connectorId === CONNECTOR)).toBe(false);
    expect((await messages(chat)).map((message) => message.text)).toEqual([
      "Almost done. Go back to Sigla and confirm this Telegram account to finish connecting.",
    ]);
    expect((await review(draftId, "x".repeat(43))).status).toBe(404);
    const reviewed = await review(draftId, completionCode);
    expect(reviewed.status).toBe(200);
    expect((await reviewed.json<{ draft: Frame }>()).draft).toMatchObject({
      status: "confirming",
      externalAccount: "@deskbot",
      alias: "deskbot",
    });
    await confirm(draftId, completionCode);
    const settled = await draft(draftId);
    expect(settled).toMatchObject({
      status: "active",
      reconnected: false,
      externalAccount: "@deskbot",
      alias: "deskbot",
    });
    const telegram = (await connections()).find((item) => item.connectorId === CONNECTOR);
    expect(telegram).toMatchObject({
      externalAccount: "@deskbot",
      status: "active",
      writable: true,
      writeAuthorized: true,
    });
    expect(telegram?.grants).toContainEqual({ botId: picked, level: "read", writeMode: "ask" });
    const subject = await runInDurableObject(stub(), (_i, state) =>
      createOwnerStores(state.storage).connections.externalSubjectOf(
        String(settled["connectionId"]),
      ),
    );
    expect(subject).toBe(String(chat));
    const receipt = (await messages(chat)).at(-1);
    // 回执：账号缩写 + 能在这里对话 + ADR-0306 §11 三条披露（SIGLA-2475）
    expect(receipt?.text).toMatch(
      /^Connected to Sigla account 0x[0-9a-fA-F]{4}…[0-9a-fA-F]{4}\. You can now chat with your bots here/,
    );
    expect(receipt?.text).toContain("aren't end-to-end encrypted");
    expect(receipt?.text).toContain("Sigla can't delete the chat history in Telegram");
    expect(receipt?.text).toContain("Turn on two-step verification");
    expect(receipt?.text?.endsWith("Tap Disconnect to stop.")).toBe(true);
    expect(receipt?.buttons).toEqual([
      { text: "Disconnect", callbackData: `stop:${TINA.userId.replaceAll("-", "")}` },
    ]);
  });

  it("链接外泄：别人的 chat 点了 Start 只停在待确认，所有者取消即什么都不落；拿不到完成码的人确认不了", async () => {
    const { draftId, linkUrl } = await link([]);
    const stranger = chatId();
    expect((await pressStart(stranger, payloadOf(linkUrl), "stranger")).status).toBe(200);
    expect(await draft(draftId)).toMatchObject({ status: "confirming" });
    const forged = await call(`/connections/drafts/${draftId}/confirm`, {
      method: "POST",
      body: { code: "y".repeat(43) },
    });
    expect(forged.status).toBe(404);
    expect(
      (await call(`/connections/drafts/${draftId}`, { method: "DELETE" })).status,
    ).toBeLessThan(300);
    expect((await connections()).some((item) => item.connectorId === CONNECTOR)).toBe(false);
  });

  it("回执上的 Disconnect：同一个 chat 点 → 断开该连接、回一句；别的 chat 点不动任何连接", async () => {
    const bot = await createBot("Stopper");
    const chat = chatId();
    const connectionId = await linkChat(chat, [bot]);
    const data = `stop:${TINA.userId.replaceAll("-", "")}`;
    const other = chatId();
    expect((await webhook(fakeTelegramCallbackUpdate({ chatId: other, data }))).status).toBe(200);
    expect((await messages(other)).at(-1)?.text).toBe("This chat isn't connected to Sigla.");
    expect((await connections()).find((item) => item.connectionId === connectionId)?.status).toBe(
      "active",
    );
    // 点按钮的人不是 chat 本人（伪造的 from）→ 忽略
    expect(
      (await webhook(fakeTelegramCallbackUpdate({ chatId: chat, data, fromId: other }))).status,
    ).toBe(200);
    expect((await connections()).find((item) => item.connectionId === connectionId)?.status).toBe(
      "active",
    );
    expect((await webhook(fakeTelegramCallbackUpdate({ chatId: chat, data }))).status).toBe(200);
    // 断开的连接不再列出（同「连接」页断开）
    expect((await connections()).some((item) => item.connectionId === connectionId)).toBe(false);
    expect((await messages(chat)).at(-1)?.text).toBe(
      "Disconnected from Sigla. Your bots can no longer message you here.",
    );
  });

  it("nonce 重放被拒（回一句链接已失效，连接不变）；过期草稿被拒；同一 chat 再绑写回原连接", async () => {
    const chat = chatId();
    const { draftId, linkUrl, completionCode } = await link([]);
    const payload = payloadOf(linkUrl);
    expect((await pressStart(chat, payload)).status).toBe(200);
    const first = String((await confirm(draftId, completionCode))["connectionId"]);
    // 重放：同一个 payload 再点一次
    expect((await pressStart(chat, payload)).status).toBe(200);
    expect((await messages(chat)).at(-1)?.text).toBe(
      "This link has expired or was already used. Open Sigla and connect Telegram again.",
    );
    expect((await connections()).filter((item) => item.connectorId === CONNECTOR)).toHaveLength(1);

    // 过期：草稿过了 10 分钟
    const stale = await link([]);
    await runInDurableObject(stub(), (_i, state) => {
      state.storage.sql.exec(
        "UPDATE conn_connection_drafts SET expires_at = ? WHERE draft_id = ?",
        new Date(Date.now() - 1000).toISOString(),
        stale.draftId,
      );
    });
    const other = chatId();
    expect((await pressStart(other, payloadOf(stale.linkUrl))).status).toBe(200);
    expect(await draft(stale.draftId)).toMatchObject({ status: "expired" });
    expect((await connections()).filter((item) => item.connectorId === CONNECTOR)).toHaveLength(1);

    // 同一 chat 再绑：写回原连接（reconnected）
    const again = await link([]);
    await pressStart(chat, payloadOf(again.linkUrl));
    expect(await draft(again.draftId)).toMatchObject({
      status: "active",
      connectionId: first,
      reconnected: true,
    });
  });

  it("webhook secret token 不对 / 缺失 → 401，什么都不动", async () => {
    const chat = chatId();
    const { draftId, linkUrl } = await link([]);
    const update = fakeTelegramUpdate({ chatId: chat, text: `/start ${payloadOf(linkUrl)}` });
    expect((await webhook(update, null)).status).toBe(401);
    expect((await webhook(update, "wrong-secret")).status).toBe(401);
    expect(await draft(draftId)).toMatchObject({ status: "pending" });
    expect(await messages(chat)).toEqual([]);
  });

  it("不当绑定处理：群里的 /start、bot 发的、编辑消息一律忽略，不回话；不带参数的 /start 归 Channel（未绑定只回固定话术，SIGLA-2468）", async () => {
    const chat = chatId();
    const { draftId, linkUrl } = await link([]);
    const payload = payloadOf(linkUrl);
    const ignored = [
      fakeTelegramUpdate({ chatId: chat, text: `/start ${payload}`, chatType: "group" }),
      {
        update_id: 1,
        edited_message: fakeTelegramUpdate({ chatId: chat, text: `/start ${payload}` })["message"],
      },
      {
        update_id: 2,
        message: {
          ...(fakeTelegramUpdate({ chatId: chat, text: `/start ${payload}` })["message"] as Frame),
          from: { id: 9, is_bot: true, first_name: "Other bot" },
        },
      },
    ];
    for (const update of ignored) expect((await webhook(update)).status).toBe(200);
    expect(await draft(draftId)).toMatchObject({ status: "pending" });
    expect(await messages(chat)).toEqual([]);

    expect((await webhook(fakeTelegramUpdate({ chatId: chat, text: "/start" }))).status).toBe(200);
    expect(await draft(draftId)).toMatchObject({ status: "pending" });
    expect((await messages(chat)).map((message) => message.text)).toEqual([
      "This Telegram account isn't connected to Sigla. Connect it from the Connections page in the Sigla app first.",
    ]);
    expect((await connections()).filter((item) => item.connectorId === CONNECTOR)).toHaveLength(0);
  });

  it("到上限（KV）→ 发起绑定 409；没配平台 bot 的 connector id → 404", async () => {
    await env.BOT_CONFIG.put("connectors", JSON.stringify({ v: 1, maxConnectionsPerConnector: 1 }));
    await linkChat(chatId(), []);
    const full = await call(`/connections/${CONNECTOR}/link`, {
      method: "POST",
      body: { bots: [], client: "mobile" },
    });
    expect(full.status).toBe(409);
    expect(await full.json()).toEqual({ error: "CONNECTION_LIMIT" });
    const oauthOnly = await call("/connections/google_calendar/link", {
      method: "POST",
      body: { bots: [], client: "mobile" },
    });
    expect(oauthOnly.status).toBe(404);
  });
});

describe("给自己发消息（ADR-0291 §3.5：自有写 · additive）", () => {
  it("Read 看不到 tool；Write 后建 telegram.message 自有写卡 → 批准 → 发到绑定的私聊、关链接预览；回执只记消息 id", async () => {
    const bot = await createBot("Notifier");
    const chat = chatId();
    const connectionId = await linkChat(chat, [bot]);
    expect((await setGrant(connectionId, bot, { level: "write" })).status).toBe(200);
    const card = await requestWrite(bot, { text: "BTC crossed 100k https://example.com/chart" });
    const output = card.output as Frame;
    expect(output).toMatchObject({
      status: "awaiting_approval",
      kind: "external_write",
      reasonCodes: ["own_write_confirmation"],
      preview: {
        kind: "telegram.message",
        send: false,
        connection: { title: "Telegram", externalAccount: "@trader" },
        editableFields: ["text"],
      },
    });
    expect((await messages(chat)).map((message) => message.text)).not.toContain(
      "BTC crossed 100k https://example.com/chart",
    );
    const approved = await call(`/bots/${bot}/approvals/${String(output["approvalId"])}`, {
      method: "POST",
      body: { approved: true, fields: { text: "BTC crossed 100k (edited)" } },
    });
    const view = (await approved.json<{ approval: Frame }>()).approval;
    expect(view).toMatchObject({ status: "executed", result: { ok: true } });
    const delivered = (await messages(chat)).at(-1);
    expect(delivered).toEqual({
      text: "BTC crossed 100k (edited)",
      linkPreviewDisabled: true,
      messageId: expect.any(Number) as unknown,
      buttons: [],
      // send_message 落到调用它的 bot 的 topic（ADR-0306 §4，SIGLA-2472）
      messageThreadId: await topicOf(chat, "Notifier"),
      // 替身另记显式 entity 与到达时刻（SIGLA-2469）：对外写的正文不带格式
      entities: [],
      at: expect.any(Number) as unknown,
      // 替身另记被 editMessageText 改过几次（审批卡结算，SIGLA-2471）
      edits: 0,
    });
    expect((view["result"] as Frame)["objectId"]).toBe(String(delivered?.messageId));
  });

  it("bot 的 topic 在 Telegram 里已被删：send_message 改发主聊天，消息不丢（SIGLA-2472）", async () => {
    const bot = await createBot("Orphan");
    const chat = chatId();
    const connectionId = await linkChat(chat, [bot]);
    await setGrant(connectionId, bot, { level: "write", writeMode: "auto_own" });
    const thread = await topicOf(chat, "Orphan");
    await fetch(
      `https://api.telegram.org/__fake/delete_topic?chat=${String(chat)}&thread=${String(thread)}`,
      { method: "POST" },
    );
    const result = await requestWrite(bot, { text: "still here" });
    expect(result.output).toMatchObject({ status: "executed_within_policy", result: { ok: true } });
    expect((await messages(chat)).at(-1)).toMatchObject({
      text: "still here",
      messageThreadId: null,
    });
  });

  it("所有者把 bot 拉黑：发送失败、什么都没发出，连接转 needs_reauth；同一 chat 重新绑定即恢复", async () => {
    const bot = await createBot("Blocked");
    const chat = chatId();
    const connectionId = await linkChat(chat, [bot]);
    await setGrant(connectionId, bot, { level: "write", writeMode: "auto_own" });
    await control("block", chat);
    const result = await requestWrite(bot, { text: "ping" });
    expect(result.output).toMatchObject({
      status: "executed_within_policy",
      approvalStatus: "failed",
      result: { ok: false, error: "connection_unavailable" },
    });
    // 只有绑定时的两句（待确认 + 回执），ping 没发出去
    expect(await messages(chat)).toHaveLength(2);
    expect((await connections()).find((item) => item.connectionId === connectionId)).toMatchObject({
      status: "needs_reauth",
    });
    await control("reset", chat);
    // 同一 chat 再点 Start：写回原连接，不经确认
    const again = await link([]);
    await pressStart(chat, payloadOf(again.linkUrl));
    expect((await connections()).find((item) => item.connectionId === connectionId)).toMatchObject({
      status: "active",
    });
  });
});

describe("Routine 里 auto_own 自动推送（ADR-0290 §6 / ADR-0292 §6）", () => {
  it("Write + Auto：Routine 到点调 send_message，不出卡、直接发到所有者的 Telegram，Run 成功", async () => {
    await call("/credentials", {
      method: "POST",
      body: { provider: "openrouter", apiKey: fakeApiKey("openrouter", "ok") },
    });
    const bot = await createBot("Morning");
    const chat = chatId();
    const connectionId = await linkChat(chat, [bot]);
    expect(
      (await setGrant(connectionId, bot, { level: "write", writeMode: "auto_own" })).status,
    ).toBe(200);
    await runInDurableObject(stub(), (_i, state) => {
      createOwnerStores(state.storage).loadedTools.apply(bot, { add: [SEND], remove: [] });
    });
    const created = await call(`/bots/${bot}/routines`, {
      method: "POST",
      body: {
        name: "Push",
        task: `[tool:${SEND}@{"text":"Morning brief: BTC 98k, funding flat"}]`,
        trigger: { type: "schedule", v: 1, cadence: "daily", time: "08:00", tz: "UTC" },
      },
    });
    expect(created.status).toBe(201);
    const { routine } = await created.json<{ routine: { routineId: string } }>();
    await fireRoutine(routine.routineId);
    const runs = await settledRoutineRuns(routine.routineId, 1);
    expect(runs[0]).toMatchObject({ source: "routine", status: "succeeded" });
    // 落在调用它的 bot 的 topic（SIGLA-2472）
    const thread = await topicOf(chat, "Morning");
    expect((await messages(chat)).at(-1)).toMatchObject({
      text: "Morning brief: BTC 98k, funding flat",
      linkPreviewDisabled: true,
      messageThreadId: thread,
    });
    const approvals = await runInDurableObject(stub(), (_i, state) =>
      state.storage.sql
        .exec<{ status: string; decided_by: string | null }>(
          "SELECT status, decided_by FROM bot_approvals WHERE source_run_id = ? AND kind = 'external_write'",
          runs[0]!.runId,
        )
        .toArray(),
    );
    expect(approvals).toEqual([{ status: "executed", decided_by: "policy" }]);

    // 所有者在这条消息下（同一个 topic）回复 → 进同一个 bot 的线程（Channel 发起的一轮，来源 user）
    expect(
      (
        await webhook(
          fakeTelegramUpdate({ chatId: chat, text: "why flat?", messageThreadId: thread }),
        )
      ).status,
    ).toBe(200);
    let turns: { bot_id: string; message_thread_id: number; source: string }[] = [];
    for (let attempt = 0; attempt < 150 && turns.length === 0; attempt += 1) {
      turns = await runInDurableObject(stub(), (_i, state) =>
        state.storage.sql
          .exec<{ bot_id: string; message_thread_id: number; source: string }>(
            `SELECT t.bot_id, t.message_thread_id, r.source FROM bot_channel_turns t
             JOIN bot_runs r ON r.run_id = t.run_id`,
          )
          .toArray(),
      );
      if (turns.length === 0) await new Promise((resolve) => setTimeout(resolve, 100));
    }
    expect(turns).toEqual([{ bot_id: bot, message_thread_id: thread, source: "user" }]);
  });
});

/** 快进时钟：把这条 Routine 的 job 与 `next_fire_at` 拨到「刚到期」，跑一次 alarm（同 routine.integration）。 */
async function fireRoutine(routineId: string): Promise<void> {
  const due = new Date(Date.now() - 1000).toISOString();
  await runInDurableObject(stub(), (_i, state) => {
    const [job] = state.storage.sql
      .exec<{ id: string; payload: string }>(
        "SELECT id, payload FROM cf_agents_jobs WHERE fn = ?",
        ROUTINE_FIRE_CALLBACK,
      )
      .toArray()
      .filter((row) => row.payload.includes(routineId));
    if (job === undefined) throw new Error("routine has no schedule");
    const payload = JSON.parse(job.payload) as { payload: Record<string, unknown> };
    payload.payload["fireAt"] = due;
    state.storage.sql.exec(
      "UPDATE cf_agents_jobs SET time = ?, payload = ? WHERE id = ?",
      Date.parse(due),
      JSON.stringify(payload),
      job.id,
    );
    state.storage.sql.exec(
      "UPDATE routine_routines SET next_fire_at = ? WHERE routine_id = ?",
      due,
      routineId,
    );
  });
  await runDurableObjectAlarm(stub());
}

async function settledRoutineRuns(routineId: string, count: number) {
  for (let attempt = 0; attempt < 150; attempt += 1) {
    const runs = await runInDurableObject(stub(), (_i, state) =>
      createOwnerStores(state.storage).runs.listByRoutine(routineId, 50),
    );
    if (runs.length >= count && runs.every((run) => run.status !== "running")) return runs;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("routine run did not settle");
}

describe("Telegram 入口过策略闸（SIG-80，ADR-0320 §8）", () => {
  /** 本用例专用所有者（tests/fakeServer.js）：web 会话绑 Telegram，mobile 会话授权委托、调档、批准。钱包 = anvil #7。 */
  const OWNER_ID = "8e8e8e8e-8e8e-48e8-88e8-8e8e8e8e8e8e";
  const WEB: TestAccount = { token: "Ew".repeat(21) + "E", userId: OWNER_ID };
  const PHONE: TestAccount = { token: "Em".repeat(21) + "E", userId: OWNER_ID };
  const MASTER_PRIVATE_KEY = "0x4bbbf85ce3377467afe5d46f804f221813b2bb87f24d81f60f1fcdbf7cbf4356";
  const PLACE = "hl__place_order";
  const BUY_BTC = { coin: "BTC", side: "buy", notionalUsd: "50", orderType: "market" };

  afterEach(async () => {
    const { bots } = await (await callAs(WEB, "/bots")).json<{ bots: { botId: string }[] }>();
    for (const bot of bots) await callAs(WEB, `/bots/${bot.botId}`, { method: "DELETE" });
    await runInDurableObject(ownerStubOf(WEB), (_i, state) => {
      state.storage.sql.exec("DELETE FROM conn_connections WHERE connection_id <> 'hl'");
      state.storage.sql.exec("DELETE FROM conn_connection_drafts");
    });
    const { defaults } = await (
      await callExecution(PHONE, "/trading-policy")
    ).json<TradingPolicyView>();
    await callExecution(PHONE, "/trading-policy", { method: "PUT", body: { policy: defaults } });
  });

  /** 手机真签 approveAgent 激活委托 + 档位调到闸内自动（同 routineAutoTrade.integration）。 */
  async function autoTrading(): Promise<void> {
    const issued = await callExecution(PHONE, "/delegations/hl/requests", { method: "POST" });
    if (issued.status !== 409) {
      const { request } = await issued.json<{ request: AttestedAgentAuthorization }>();
      const submitted = await callExecution(
        PHONE,
        `/delegations/requests/${request.request.requestId}/submit`,
        {
          method: "POST",
          body: await signAgentApprovalForTest(MASTER_PRIVATE_KEY, request.request),
        },
      );
      expect(submitted.status).toBe(200);
    }
    const { policy } = await (
      await callExecution(PHONE, "/trading-policy")
    ).json<TradingPolicyView>();
    const saved = await callExecution(PHONE, "/trading-policy", {
      method: "PUT",
      body: { policy: { ...policy, mode: "auto" } },
    });
    expect(saved.status).toBe(200);
  }

  it("闸内自动档：Telegram 来文触发 hl__place_order → 建审批不执行、理由含 channel_entry；web 批准 403 PHONE_REQUIRED，mobile 批准执行", async () => {
    const credential = await callAs(WEB, "/credentials", {
      method: "POST",
      body: { provider: "openrouter", apiKey: fakeApiKey("openrouter", "ok") },
    });
    expect([201, 409]).toContain(credential.status);
    await autoTrading();
    const created = await callAs(WEB, "/bots", { method: "POST", body: { name: "Trader" } });
    expect(created.status).toBe(201);
    const bot = (await created.json<{ bot: { botId: string } }>()).bot.botId;

    // 绑 Telegram 私聊（web 发起、点 Start、发起端确认）
    const chat = chatId();
    const linked = await callAs(WEB, `/connections/${CONNECTOR}/link`, {
      method: "POST",
      body: { bots: [bot], client: "web" },
    });
    expect(linked.status).toBe(200);
    const { draftId, linkUrl, completionCode } = await linked.json<{
      draftId: string;
      linkUrl: string;
      completionCode: string;
    }>();
    expect((await pressStart(chat, payloadOf(linkUrl))).status).toBe(200);
    const confirmed = await callAs(WEB, `/connections/drafts/${draftId}/confirm`, {
      method: "POST",
      body: { code: completionCode },
    });
    expect(confirmed.status).toBe(200);
    const thread = await topicOf(chat, "Trader");

    // 在该 bot 的 topic 里一句话下单
    expect(
      (
        await webhook(
          fakeTelegramUpdate({
            chatId: chat,
            text: `buy [tool:${PLACE}@${JSON.stringify(BUY_BTC)}]`,
            messageThreadId: thread,
          }),
        )
      ).status,
    ).toBe(200);
    const approval = await vi.waitFor(
      async () => {
        const found = await runInDurableObject(ownerStubOf(WEB), (_i, state) => {
          const db = createOwnerStores(state.storage);
          const [row] = state.storage.sql
            .exec<{ id: string }>(
              "SELECT approval_id AS id FROM bot_approvals WHERE bot_id = ? AND action = ?",
              bot,
              PLACE,
            )
            .toArray();
          return row === undefined ? null : db.approvals.get(row.id);
        });
        expect(found).not.toBeNull();
        return found!;
      },
      { timeout: 15_000, interval: 100 },
    );
    expect(approval).toMatchObject({ kind: "venue_write", status: "pending" });
    expect(approval.reasonCodes).toContain("channel_entry");
    // 闸内自动档也没执行（没有已执行的交易写投影；执行账本在交易执行环境，SIG-88）；来源 Run 记入口 telegram
    const before = await runInDurableObject(ownerStubOf(WEB), (_i, state) => ({
      executions: state.storage.sql
        .exec<{ n: number }>(
          "SELECT count(*) AS n FROM bot_approvals WHERE kind = 'venue_write' AND status = 'executed'",
        )
        .one().n,
      entry: createOwnerStores(state.storage).runs.get(approval.sourceRunId!)?.entry,
    }));
    expect(before).toEqual({ executions: 0, entry: "telegram" });

    // 交易审批在执行环境结算（ADR-0320 §5，SIG-88）：bot 的答卡入口不结算它
    const viaBot = await callAs(PHONE, `/bots/${bot}/approvals/${approval.id}`, {
      method: "POST",
      body: { approved: true },
    });
    expect(viaBot.status).toBe(409);
    expect(await viaBot.json()).toMatchObject({ error: "EXECUTION_AUTHORITY" });
    const web = await answerTrade(WEB, approval.id, true);
    expect(web.status).toBe(403);
    expect(await web.json()).toMatchObject({ error: "PHONE_REQUIRED" });
    const phone = await answerTrade(PHONE, approval.id, true);
    expect(phone.status).toBe(200);
    expect(await phone.json()).toMatchObject({ approval: { status: "executed" } });
    // 投影经 Queue `approval.changed` 推进
    const settled = await eventually(
      () =>
        runInDurableObject(ownerStubOf(WEB), (_i, state) =>
          createOwnerStores(state.storage).approvals.get(approval.id),
        ),
      (value) => value?.status === "executed",
    );
    expect(settled).toMatchObject({ status: "executed", decidedBy: "mobile" });
  });
});
