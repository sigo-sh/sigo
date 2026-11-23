// Telegram 审批（SIGLA-2471，ADR-0306 §7）经真 Worker 入口：Telegram 发起的那一轮建的审批，收尾随回复发一张卡到同一 topic——一次性对外写
// 带批准 / 拒绝按钮（`callback_data` 只放审批引用），持久变更给「在 App 中处理」深链，资金写显示「已发送到你的手机」并推到手机。按钮结算
// 依次核身份 / 去重 / 卡归属 / 分档 / 待定 / 5 分钟，不论成败都应答回调；结算后（任一端）卡改成结论、撤按钮；审计记结算端 `telegram`。
// Bot API、Google（Gmail）与模型 provider 都是 `@sigla/bot/testing` 的替身（provider 回声最后一条用户消息里的 `[tool:…]` 标记）。
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { type Approval, type Run } from "@sigla/bot/server";
import {
  FAKE_TELEGRAM_WEBHOOK_SECRET,
  fakeGoogleConsentUrl,
  fakeTelegramCallbackUpdate,
  fakeTelegramUpdate,
} from "@sigla/connectors/testing";
import { fakeApiKey } from "@sigla/model-access/testing";

import {
  callAs,
  installKek,
  ORIGIN,
  ownerStubOf,
  type TestAccount,
} from "../tests/testing/ownerAccount";
import { kernelOf } from "../tests/testing/ownerKernel";
import type { OwnerChannel } from "./owner/ownerChannel";
import type { OwnerConnectors } from "./owner/ownerConnectors";
import { createOwnerStores } from "./owner/ownerStores";

const ELLA: TestAccount = {
  token: "Ta".repeat(21) + "E",
  userId: "a4a4a4a4-a4a4-4a4a-8a4a-a4a4a4a4a4a4",
};
/** 另一个所有者（「他人的审批」用）。 */
const FINN: TestAccount = {
  token: "Tf".repeat(21) + "F",
  userId: "b3b3b3b3-b3b3-4b3b-8b3b-b3b3b3b3b3b3",
};
const SEND = "telegram__send_message";
const PROPOSE = "propose_connection_grant";
const GMAIL_CREATE_DRAFT = "gmail__create_draft";
const GMAIL_SEND_DRAFT = "gmail__send_draft";
const COMPOSE_SCOPE = "https://www.googleapis.com/auth/gmail.compose";

type Sent = {
  text: string;
  messageId: number;
  messageThreadId: number | null;
  buttons: { text: string; callbackData: string }[];
  entities: { type: string; offset: number; length: number; url?: string }[];
  edits: number;
};

function call(path: string, init: { method?: string; body?: unknown } = {}) {
  return callAs(ELLA, path, init);
}

function chatId(): number {
  return 100_000 + Math.floor(Math.random() * 900_000_000);
}

async function sent(chat: number): Promise<Sent[]> {
  const response = await fetch(`https://api.telegram.org/__fake/messages?chat=${String(chat)}`);
  return (await response.json<{ messages: Sent[] }>()).messages;
}

async function callbackAnswer(chat: number, update: Record<string, unknown>) {
  const id = String((update["callback_query"] as { id: string }).id);
  const response = await fetch(
    `https://api.telegram.org/__fake/callback_answers?chat=${String(chat)}&id=${id}`,
  );
  return (await response.json<{ answers: { text: string | null }[] }>()).answers.map(
    (answer) => answer.text,
  );
}

async function topics(chat: number) {
  const response = await fetch(`https://api.telegram.org/__fake/topics?chat=${String(chat)}`);
  return (await response.json<{ topics: { name: string; messageThreadId: number }[] }>()).topics;
}

function webhook(update: unknown) {
  return exports.default.fetch(
    new Request(`${ORIGIN}/v1/telegram/webhook`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Telegram-Bot-Api-Secret-Token": FAKE_TELEGRAM_WEBHOOK_SECRET,
      },
      body: JSON.stringify(update),
    }),
  );
}

async function createBot(name: string, account: TestAccount = ELLA): Promise<string> {
  const response = await callAs(account, "/bots", { method: "POST", body: { name } });
  expect(response.status).toBe(201);
  return (await response.json<{ bot: { botId: string } }>()).bot.botId;
}

/** web 绑定 Telegram：发起 → 私聊点 Start → 带完成码确认。 */
async function linkChat(chat: number, bots: readonly string[], account: TestAccount = ELLA) {
  const started = await callAs(account, "/connections/telegram/link", {
    method: "POST",
    body: { bots, client: "web" },
  });
  const { draftId, linkUrl, completionCode } = await started.json<{
    draftId: string;
    linkUrl: string;
    completionCode: string;
  }>();
  const payload = new URL(linkUrl).searchParams.get("start") ?? "";
  await webhook(fakeTelegramUpdate({ chatId: chat, text: `/start ${payload}` }));
  await callAs(account, `/connections/drafts/${draftId}/confirm`, {
    method: "POST",
    body: { code: completionCode },
  });
}

async function connectionOf(connectorId: string, account: TestAccount = ELLA) {
  const { connections } = await (
    await callAs(account, "/connections")
  ).json<{ connections: { connectionId: string; connectorId: string; alias: string }[] }>();
  const found = connections.find((connection) => connection.connectorId === connectorId);
  if (found === undefined) throw new Error(`no ${connectorId} connection`);
  return found;
}

function loadTools(botId: string, tools: readonly string[], account: TestAccount = ELLA) {
  return runInDurableObject(ownerStubOf(account), (_i, state) => {
    createOwnerStores(state.storage).loadedTools.apply(botId, {
      add: [...tools],
      remove: [],
    });
  });
}

/** 绑定 Telegram + 给 bot 开 Write（逐次确认）+ 把发消息 / 提议升授予放进已加载集。 */
async function telegramBot(name: string) {
  const bot = await createBot(name);
  const chat = chatId();
  await linkChat(chat, [bot]);
  const connection = await connectionOf("telegram");
  expect(
    (
      await call(`/connections/${connection.connectionId}/grants/${bot}`, {
        method: "PUT",
        body: { level: "write" },
      })
    ).status,
  ).toBe(200);
  await loadTools(bot, [SEND, PROPOSE]);
  const [topic] = await topics(chat);
  if (topic === undefined) throw new Error("no topic");
  return { bot, chat, thread: topic.messageThreadId, alias: connection.alias };
}

function approvalsOf(botId: string, account: TestAccount = ELLA) {
  return runInDurableObject(ownerStubOf(account), (_i, state) => {
    const repositories = createOwnerStores(state.storage);
    return state.storage.sql
      .exec<{ id: string }>(
        "SELECT approval_id AS id FROM bot_approvals WHERE bot_id = ? ORDER BY rowid",
        botId,
      )
      .toArray()
      .flatMap(({ id }) => {
        const approval = repositories.approvals.get(id);
        return approval === null ? [] : [approval];
      });
  });
}

function auditOf(approvalId: string) {
  return runInDurableObject(ownerStubOf(ELLA), (_i, state) =>
    createOwnerStores(state.storage)
      .audit.listByApproval(approvalId)
      .map((event) => ({ stage: event.stage, detail: event.detail })),
  );
}

/** 等 Telegram 收到这一轮的审批卡（回复之后的那条，带按钮或「Open in Sigla」）。 */
async function cardOf(chat: number, approvalId: string): Promise<Sent> {
  return vi.waitFor(
    async () => {
      const messages = await sent(chat);
      const card = messages.find(
        (message) =>
          message.buttons.some((button) => button.callbackData.endsWith(approvalId)) ||
          message.text.includes("Handle this in Sigla") ||
          message.text.includes("Sent to your phone"),
      );
      expect(card).toBeDefined();
      return card!;
    },
    { timeout: 15_000, interval: 100 },
  );
}

/** 在 topic 里发一句（带 `[tool:…]` 标记让替身模型调用写 tool），等审批建好、卡发到 Telegram。 */
async function askForWrite(
  target: { readonly bot: string; readonly chat: number; readonly thread: number },
  tool: string,
  input: unknown,
): Promise<{ approval: Approval; card: Sent }> {
  await webhook(
    fakeTelegramUpdate({
      chatId: target.chat,
      text: `please [tool:${tool}@${JSON.stringify(input)}]`,
      messageThreadId: target.thread,
    }),
  );
  const approval = await vi.waitFor(
    async () => {
      const found = (await approvalsOf(target.bot)).find((item) => item.action === tool);
      expect(found).toBeDefined();
      return found!;
    },
    { timeout: 15_000, interval: 100 },
  );
  return { approval, card: await cardOf(target.chat, approval.id) };
}

function click(chat: number, messageId: number, data: string, extra: { fromId?: number } = {}) {
  return fakeTelegramCallbackUpdate({ chatId: chat, data, messageId, ...extra });
}

async function cleanOwner(account: TestAccount) {
  const { bots } = await (await callAs(account, "/bots")).json<{ bots: { botId: string }[] }>();
  for (const bot of bots) await callAs(account, `/bots/${bot.botId}`, { method: "DELETE" });
  await runInDurableObject(ownerStubOf(account), (_i, state) => {
    state.storage.sql.exec("DELETE FROM conn_connections WHERE connection_id <> 'hl'");
    state.storage.sql.exec("DELETE FROM conn_connection_drafts");
    state.storage.sql.exec("DELETE FROM bot_channel_identities");
    state.storage.sql.exec("DELETE FROM bot_channel_updates");
    state.storage.sql.exec("DELETE FROM bot_telegram_approval_cards");
  });
}

beforeAll(installKek);

beforeEach(async () => {
  await env.BOT_CONFIG.put("paused", JSON.stringify({ v: 1, paused: false }));
  await env.BOT_CONFIG.delete("connectors");
  await env.BOT_CONFIG.delete("channel");
  for (const account of [ELLA, FINN]) {
    await callAs(account, "/credentials", {
      method: "POST",
      body: { provider: "openrouter", apiKey: fakeApiKey("openrouter", "ok") },
    });
  }
});

afterEach(async () => {
  await cleanOwner(ELLA);
  await cleanOwner(FINN);
});

describe("Telegram 批准一封发出邮件（SIGLA-2471 集成）", () => {
  async function gmailState(email: string) {
    const url = new URL("https://oauth2.googleapis.com/__fake/gmail/state");
    url.searchParams.set("account", email);
    return (await fetch(url)).json<{
      drafts: { id: string }[];
      sent: { headers: Record<string, string>; body: string }[];
    }>();
  }

  /** OAuth 发起要带 web 壳的 Origin（回跳地址按它定）。 */
  function webRequest(path: string, method: string, body: unknown): Promise<Response> {
    return exports.default.fetch(
      new Request(`${ORIGIN}/v1${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${ELLA.token}`,
          "Content-Type": "application/json",
          Origin: "https://testnet.sigla.pro",
        },
        body: JSON.stringify(body),
      }),
    );
  }

  async function consent(authorizeUrl: string, email: string) {
    const response = await fetch(fakeGoogleConsentUrl(authorizeUrl, { account: email }), {
      redirect: "manual",
    });
    return response.headers.get("location")!;
  }

  function callback(url: string) {
    return exports.default.fetch(new Request(url, { redirect: "manual" }));
  }

  /** 连 Gmail（新账号授权 → 完成码确认）并给 bot 开写（增量授权 gmail.compose）。 */
  async function connectGmail(bot: string, email: string) {
    await env.BOT_CONFIG.put(
      "connectors",
      JSON.stringify({
        v: 1,
        rateLimit: { burst: 1000, perMinute: 1000 },
        releaseGates: { gmail: { state: "closed", allowOwners: [ELLA.userId] } },
      }),
    );
    const started = await webRequest("/connections/gmail/authorize", "POST", {
      bots: [bot],
      client: "web",
    });
    expect(started.status).toBe(200);
    const { draftId, authorizeUrl } = await started.json<{
      draftId: string;
      authorizeUrl: string;
    }>();
    const done = await callback(await consent(authorizeUrl, email));
    const code = new URLSearchParams(
      new URL(done.headers.get("location")!, ORIGIN).hash.slice(1),
    ).get("c")!;
    await call(`/connections/drafts/${draftId}/confirm`, { method: "POST", body: { code } });
    const gmail = await connectionOf("gmail");
    const upgrade = await webRequest(`/connections/${gmail.connectionId}/grants/${bot}`, "PUT", {
      level: "write",
    });
    expect(upgrade.status).toBe(409);
    const { needsAuthorization } = await upgrade.json<{
      needsAuthorization: { authorizeUrl: string };
    }>();
    expect(needsAuthorization.authorizeUrl).toContain(encodeURIComponent(COMPOSE_SCOPE));
    expect((await callback(await consent(needsAuthorization.authorizeUrl, email))).status).toBe(
      302,
    );
  }

  it("点批准 → 只发出一封、卡改成结论并撤按钮、回调应答「Approved」；审计记结算端 telegram；再点 / 重放都不再执行", async () => {
    const bot = await createBot("Mailer");
    const chat = chatId();
    await linkChat(chat, [bot]);
    const email = `mailer-${crypto.randomUUID().slice(0, 8)}@example.com`;
    await connectGmail(bot, email);
    // 草稿先在 App 里存好（自有写，App 批）
    const draftCard = (await runInDurableObject(ownerStubOf(ELLA), (instance) =>
      (kernelOf(instance) as unknown as { connectors: OwnerConnectors }).connectors.requestWrite({
        botId: bot,
        name: GMAIL_CREATE_DRAFT,
        input: { to: ["desk@broker.example"], subject: "Hedge", body: "Please hedge 2 ETH." },
        runId: null,
        source: "user",
        toolCallId: crypto.randomUUID(),
        taintSources: [],
        presetModel: true,
        provenance: { ownerTexts: [], toolTexts: [] },
      }),
    )) as { output: Record<string, unknown> };
    await call(`/bots/${bot}/approvals/${String(draftCard.output["approvalId"])}`, {
      method: "POST",
      body: { approved: true },
    });
    const [draft] = (await gmailState(email)).drafts;
    await loadTools(bot, [GMAIL_SEND_DRAFT]);
    const [topic] = await topics(chat);

    const { approval, card } = await askForWrite(
      { bot, chat, thread: topic!.messageThreadId },
      GMAIL_SEND_DRAFT,
      { draftId: draft!.id },
    );
    expect(approval).toMatchObject({ kind: "external_write", status: "pending" });
    // 卡：同一 topic、摘要来自意图快照、发出警示、两个按钮只带审批引用
    expect(card.messageThreadId).toBe(topic!.messageThreadId);
    expect(card.text).toContain(`Send an email from ${email}`);
    expect(card.text).toContain("To: desk@broker.example");
    expect(card.text).toContain("Subject: Hedge");
    expect(card.text).toContain("goes to other people");
    expect(card.buttons).toEqual([
      { text: "Approve", callbackData: `apv:y:${approval.id}` },
      { text: "Decline", callbackData: `apv:n:${approval.id}` },
    ]);
    expect((await gmailState(email)).sent).toHaveLength(0);

    const approve = click(chat, card.messageId, `apv:y:${approval.id}`);
    expect((await webhook(approve)).status).toBe(200);
    expect(await callbackAnswer(chat, approve)).toEqual(["Approved. Done."]);
    expect((await gmailState(email)).sent).toHaveLength(1);
    expect((await approvalsOf(bot)).find((item) => item.id === approval.id)).toMatchObject({
      status: "executed",
      decidedBy: "telegram",
    });
    await vi.waitFor(
      async () => {
        const edited = (await sent(chat)).find((message) => message.messageId === card.messageId);
        expect(edited?.text).toContain("Approved on Telegram. Done.");
        expect(edited?.buttons).toEqual([]);
      },
      { timeout: 5_000, interval: 50 },
    );
    const audit = await auditOf(approval.id);
    expect(audit.find((event) => event.stage === "approved")?.detail).toMatchObject({
      by: "telegram",
    });

    // 重放同一 update（去重）与再点一次（已结算）：都不再执行
    await webhook(approve);
    const again = click(chat, card.messageId, `apv:y:${approval.id}`);
    await webhook(again);
    expect(await callbackAnswer(chat, again)).toEqual(["This was already handled."]);
    expect((await gmailState(email)).sent).toHaveLength(1);
  });
});

describe("Telegram 审批按钮的校验矩阵（SIGLA-2471，ADR-0306 §7）", () => {
  async function pendingSend() {
    const target = await telegramBot("Sender");
    const { approval, card } = await askForWrite(target, SEND, { text: "gm" });
    return { ...target, approval, card };
  }

  async function statusOf(botId: string, approvalId: string, account: TestAccount = ELLA) {
    return (await approvalsOf(botId, account)).find((item) => item.id === approvalId)?.status;
  }

  async function sentTexts(chat: number) {
    return (await sent(chat)).map((message) => message.text);
  }

  it("错的 from.id（没绑定的 Telegram 账号点的）→ 不进所有者 DO、不执行，应答「没连接」", async () => {
    const { bot, chat, approval, card } = await pendingSend();
    const forged = click(chat, card.messageId, `apv:y:${approval.id}`, { fromId: chatId() });
    await webhook(forged);
    expect(await callbackAnswer(chat, forged)).toEqual([
      "This Telegram account isn't connected to Sigla.",
    ]);
    expect(await statusOf(bot, approval.id)).toBe("pending");
    expect(await sentTexts(chat)).not.toContain("gm");
  });

  it("他人的审批（另一个所有者的 Telegram 账号点这张卡的引用）→ 在那个所有者那里查不到，不执行", async () => {
    const { bot, approval } = await pendingSend();
    const finnBot = await createBot("Other", FINN);
    const finnChat = chatId();
    await linkChat(finnChat, [finnBot], FINN);
    const forged = click(finnChat, 1, `apv:y:${approval.id}`);
    await webhook(forged);
    expect(await callbackAnswer(finnChat, forged)).toEqual(["This request isn't available here."]);
    expect(await statusOf(bot, approval.id)).toBe("pending");
  });

  it("非 inline 类（持久变更：提议改连接授予）→ 卡只有摘要 +「在 App 中处理」深链；伪造按钮回调也不执行", async () => {
    const target = await telegramBot("Proposer");
    const { approval, card } = await askForWrite(target, PROPOSE, {
      connection: target.alias,
      writeMode: "auto_own",
      reason: "faster",
    });
    expect(approval.kind).toBe("persistent_change");
    expect(card.buttons).toEqual([]);
    expect(card.text).toContain("Change a connection's access");
    expect(card.text).toContain("Handle this in Sigla.");
    expect(card.entities).toContainEqual(
      expect.objectContaining({
        type: "text_link",
        url: expect.stringContaining(`/bot/${target.bot}?m=`),
      }),
    );
    const forged = click(target.chat, card.messageId, `apv:y:${approval.id}`);
    await webhook(forged);
    expect(await callbackAnswer(target.chat, forged)).toEqual([
      "This needs the Sigla app. Open it there to decide.",
    ]);
    expect(await statusOf(target.bot, approval.id)).toBe("pending");
  });

  it("出卡过了 5 分钟 → 不执行，卡改成「回 App 处理」并撤按钮；App 里仍可批", async () => {
    const { bot, chat, approval, card } = await pendingSend();
    await runInDurableObject(ownerStubOf(ELLA), (_i, state) => {
      state.storage.sql.exec(
        "UPDATE bot_telegram_approval_cards SET created_at = ? WHERE approval_id = ?",
        new Date(Date.now() - 6 * 60 * 1000).toISOString(),
        approval.id,
      );
    });
    const late = click(chat, card.messageId, `apv:y:${approval.id}`);
    await webhook(late);
    expect(await callbackAnswer(chat, late)).toEqual([
      "Too late to approve here. Decide in the Sigla app.",
    ]);
    expect(await statusOf(bot, approval.id)).toBe("pending");
    const edited = (await sent(chat)).find((message) => message.messageId === card.messageId);
    expect(edited?.text).toContain("Too late to approve here. Decide in Sigla.");
    expect(edited?.buttons).toEqual([]);
    expect(await sentTexts(chat)).not.toContain("gm");
  });

  it("Run 跑了超过 5 分钟才出卡（审批建于 6 分钟前）→ 按钮从出卡起算，照样能批（review S2）", async () => {
    const { bot, chat, approval, card } = await pendingSend();
    await runInDurableObject(ownerStubOf(ELLA), (_i, state) => {
      state.storage.sql.exec(
        "UPDATE bot_approvals SET created_at = ? WHERE approval_id = ?",
        new Date(Date.now() - 6 * 60 * 1000).toISOString(),
        approval.id,
      );
    });
    const approve = click(chat, card.messageId, `apv:y:${approval.id}`);
    await webhook(approve);
    expect(await callbackAnswer(chat, approve)).toEqual(["Approved. Done."]);
    expect(await statusOf(bot, approval.id)).toBe("executed");
  });

  it("出卡后 5 分钟到点（schedule）→ 不等点击，卡主动改成「回 App 处理」、撤按钮；审批在 App 里仍待定（review S2）", async () => {
    const { bot, chat, approval, card } = await pendingSend();
    const stub = ownerStubOf(ELLA);
    const jobs = await runInDurableObject(stub, (_i, state) => {
      const past = new Date(Date.now() - 6 * 60 * 1000).toISOString();
      state.storage.sql.exec(
        "UPDATE bot_telegram_approval_cards SET created_at = ? WHERE approval_id = ?",
        past,
        approval.id,
      );
      return state.storage.sql
        .exec<{ n: number }>(
          "SELECT count(*) AS n FROM cf_agents_jobs WHERE fn = 'expireTelegramApprovalCard' AND payload LIKE ?",
          `%${approval.id}%`,
        )
        .one().n;
    });
    expect(jobs).toBe(1);
    await runInDurableObject(stub, (_i, state) => {
      state.storage.sql.exec(
        "UPDATE cf_agents_jobs SET time = ? WHERE fn = 'expireTelegramApprovalCard' AND payload LIKE ?",
        Date.now() - 1000,
        `%${approval.id}%`,
      );
    });
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    await vi.waitFor(
      async () => {
        const edited = (await sent(chat)).find((message) => message.messageId === card.messageId);
        expect(edited?.text).toContain("Too late to approve here. Decide in Sigla.");
        expect(edited?.buttons).toEqual([]);
      },
      { timeout: 5_000, interval: 50 },
    );
    expect(await statusOf(bot, approval.id)).toBe("pending");
  });

  it("审批卡发送撞 429 → 按 retry_after 等了重发，卡照样送达（review S1）", async () => {
    const target = await telegramBot("Throttled");
    await fetch(
      `https://api.telegram.org/__fake/throttle?chat=${String(target.chat)}&retry_after=1&only=buttons`,
      { method: "POST" },
    );
    const { approval, card } = await askForWrite(target, SEND, { text: "gm" });
    expect(card.buttons).toEqual([
      { text: "Approve", callbackData: `apv:y:${approval.id}` },
      { text: "Decline", callbackData: `apv:n:${approval.id}` },
    ]);
    const throttled = (
      await (
        await fetch(`https://api.telegram.org/__fake/throttled?chat=${String(target.chat)}`)
      ).json<{ throttled: number[] }>()
    ).throttled;
    expect(throttled).toHaveLength(1);
  });

  it("所有者 DO 处理按钮时出错 → 照样应答回调（停掉转圈），webhook 回 200（review S7）", async () => {
    const { bot, chat, approval, card } = await pendingSend();
    const stub = ownerStubOf(ELLA);
    // 让所有者 DO 里读卡这一步抛错。workerd 会把 RPC 方法抛出的错另打一行
    // `uncaught exception … no such table: bot_telegram_approval_cards`——这是本例故意注入的，调用方（webhook 路由）已接住，不是迁移前访问
    await runInDurableObject(stub, (_i, state) => {
      state.storage.sql.exec("ALTER TABLE bot_telegram_approval_cards RENAME TO cards_hidden");
    });
    try {
      const press = click(chat, card.messageId, `apv:y:${approval.id}`);
      expect((await webhook(press)).status).toBe(200);
      expect(await callbackAnswer(chat, press)).toEqual([
        "Something went wrong. Try again, or decide in the Sigla app.",
      ]);
    } finally {
      await runInDurableObject(stub, (_i, state) => {
        state.storage.sql.exec("ALTER TABLE cards_hidden RENAME TO bot_telegram_approval_cards");
      });
    }
    expect(await statusOf(bot, approval.id)).toBe("pending");
  });

  it("拒绝 → 不执行、卡改成「已拒绝」；之后重复点批准 → 不执行，应答「已处理」", async () => {
    const { bot, chat, approval, card } = await pendingSend();
    const decline = click(chat, card.messageId, `apv:n:${approval.id}`);
    await webhook(decline);
    expect(await callbackAnswer(chat, decline)).toEqual(["Declined. Nothing was done."]);
    expect(await statusOf(bot, approval.id)).toBe("denied");
    const approve = click(chat, card.messageId, `apv:y:${approval.id}`);
    await webhook(approve);
    expect(await callbackAnswer(chat, approve)).toEqual(["This was already handled."]);
    expect(await statusOf(bot, approval.id)).toBe("denied");
    expect(await sentTexts(chat)).not.toContain("gm");
    await vi.waitFor(
      async () => {
        const edited = (await sent(chat)).find((message) => message.messageId === card.messageId);
        expect(edited?.text).toContain("Declined on Telegram. Nothing was done.");
        expect(edited?.buttons).toEqual([]);
      },
      { timeout: 5_000, interval: 50 },
    );
  });

  it("App 先结算 → Telegram 那条回写成结论、撤按钮；之后点按钮不再执行", async () => {
    const { bot, chat, approval, card } = await pendingSend();
    const answered = await call(`/bots/${bot}/approvals/${approval.id}`, {
      method: "POST",
      body: { approved: true },
    });
    expect(answered.status).toBe(200);
    await vi.waitFor(
      async () => {
        const edited = (await sent(chat)).find((message) => message.messageId === card.messageId);
        expect(edited?.text).toContain("Approved in the Sigla app. Done.");
        expect(edited?.buttons).toEqual([]);
      },
      { timeout: 5_000, interval: 50 },
    );
    const late = click(chat, card.messageId, `apv:y:${approval.id}`);
    await webhook(late);
    expect(await callbackAnswer(chat, late)).toEqual(["This was already handled."]);
    // 只发出一次（App 批准那次）
    expect((await sentTexts(chat)).filter((text) => text === "gm")).toHaveLength(1);
  });

  it("身份被停用（拉黑过、未重绑）→ 不执行，应答提示先重连", async () => {
    const { bot, chat, approval, card } = await pendingSend();
    await runInDurableObject(ownerStubOf(ELLA), (_i, state) => {
      createOwnerStores(state.storage).channels.suspendIdentity("telegram");
    });
    const blocked = click(chat, card.messageId, `apv:y:${approval.id}`);
    await webhook(blocked);
    expect(await callbackAnswer(chat, blocked)).toEqual([
      expect.stringContaining("Sigla paused this chat"),
    ]);
    expect(await statusOf(bot, approval.id)).toBe("pending");
  });
});

describe("资金写推到手机（SIGLA-2471，ADR-0306 §7）", () => {
  it("Telegram 发起的那一轮建了下单审批 → 卡显示「已发送到你的手机」、无按钮，推 channel_approval；在手机上拒绝后 Telegram 那条更新", async () => {
    const { bot, chat, thread } = await telegramBot("Trader");
    await webhook(fakeTelegramUpdate({ chatId: chat, text: "BTC?", messageThreadId: thread }));
    const run = await vi.waitFor(
      async () => {
        const found = await runInDurableObject(ownerStubOf(ELLA), (_i, state) => {
          const db = createOwnerStores(state.storage);
          const [row] = state.storage.sql
            .exec<{ run_id: string }>("SELECT run_id FROM bot_runs WHERE bot_id = ?", bot)
            .toArray();
          return row === undefined ? null : db.runs.get(row.run_id);
        });
        expect(found?.status).not.toBe("running");
        return found!;
      },
      { timeout: 15_000, interval: 100 },
    );
    // 下单审批（venue 写的意图建在这一轮上），再走一次这一轮的收尾
    const approval = await runInDurableObject(ownerStubOf(ELLA), async (instance, state) => {
      const created = createOwnerStores(state.storage).approvals.create({
        botId: bot,
        kind: "venue_write",
        action: "hl__place_order",
        intentHash: "tg-order",
        intent: { coin: "BTC" },
        preview: null,
        sourceRunId: run.runId,
        sourceToolCallId: "call-1",
        reasonCodes: ["per_trade_confirmation"],
        deadline: Date.now() + 5 * 60 * 1000,
      });
      await (kernelOf(instance) as unknown as { channel: OwnerChannel }).channel.runSettled(
        run as Run,
      );
      return created;
    });
    const card = await cardOf(chat, approval.id);
    expect(card.text).toContain("Sent to your phone");
    expect(card.buttons).toEqual([]);
    const server = env.SERVER as unknown as {
      pushedIntents(): Promise<{ userId: string; thread: unknown; template: { key: string } }[]>;
    };
    // 推送经所有者 DO 的 outbox 投出（SIG-131）：入表后由投递节拍异步投进 Queue。
    await vi.waitFor(async () => {
      expect(
        (await server.pushedIntents()).filter(
          (intent) => intent.userId === ELLA.userId && intent.template.key === "channel_approval",
        ),
      ).toHaveLength(1);
    });
    // 伪造按钮也不执行
    const forged = click(chat, card.messageId, `apv:y:${approval.id}`);
    await webhook(forged);
    expect(await callbackAnswer(chat, forged)).toEqual([
      "This needs your phone. Confirm it in the Sigla app on your phone.",
    ]);

    await call(`/bots/${bot}/approvals/${approval.id}`, {
      method: "POST",
      body: { approved: false },
    });
    await vi.waitFor(
      async () => {
        const edited = (await sent(chat)).find((message) => message.messageId === card.messageId);
        expect(edited?.text).toContain("Declined in the Sigla app. Nothing was done.");
      },
      { timeout: 5_000, interval: 50 },
    );
  });
});
