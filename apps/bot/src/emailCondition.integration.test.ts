// 收到邮件条件（SIGLA-2404，ADR-0297 §2 / §4–§6）× workerd：HTTP 建引用 Gmail 连接的条件 Routine → 快进检查节拍（拨到期再跑 alarm）
// → 首拍只定基线（`users.getProfile` 的 historyId）、之后按游标 `users.history.list` 增量拉，白名单 + DKIM 对齐 + 收件箱都过才命中起 Run。
// 一拍多封合成一次命中；命中快照只带 (a)(b)（没有主题与正文），Run 开始时不污染；读 `get_thread` 正文后才污染。条件拉取不经 `admit`、
// 不扣平台额度。Gmail 发布闸关着时条件不可写（422）、已有的不生效（不读）。Google 授权与 Gmail API 是 `@sigla/bot/testing` 的替身
//（控制面 `__fake/gmail/receive` 收一封新邮件、`__fake/gmail/expire-history` 让旧游标 404）。
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { type Run } from "@sigla/bot/server";
import { fakeGoogleConsentUrl } from "@sigla/connectors/testing";
import { fakeApiKey } from "@sigla/model-access/testing";

import {
  callAs,
  installKek,
  ORIGIN,
  ownerStubOf,
  submitMessageFrame,
  upgradeAs,
  waitFor,
} from "../tests/testing/ownerAccount";
import { kernelOf } from "../tests/testing/ownerKernel";
import { isThreadFrame } from "../tests/testing/threadFrames";
import { createOwnerStores } from "./owner/ownerStores";
import { CHECK_TICK_CALLBACK } from "./owner/routineAlarms";
import { runHitsOf } from "./owner/routinePayloads";

const OWNER = { token: "Ke".repeat(21) + "K", userId: "3e3e3e3e-3e3e-4e3e-8e3e-3e3e3e3e3e3e" };
const CONNECTOR = "gmail";
const WEB_ORIGIN = "https://testnet.sigla.pro";
const RELAXED = { burst: 1000, perMinute: 1000 };

function call(path: string, init: { method?: string; body?: unknown } = {}) {
  return callAs(OWNER, path, init);
}

function stub() {
  return ownerStubOf(OWNER);
}

async function installSecret(binding: unknown, value: string): Promise<void> {
  const admin = await (
    binding as Record<string, () => Promise<{ create(value: string): Promise<string> }>>
  )["SecretsStoreSecret::admin_api"]!();
  await admin.create(value).catch(() => undefined);
}

/** 发布闸：只放行本所有者（staging 白名单）/ 全关。 */
async function setGmailGate(open: boolean): Promise<void> {
  await env.BOT_CONFIG.put(
    "connectors",
    JSON.stringify({
      v: 1,
      rateLimit: RELAXED,
      ...(open
        ? { releaseGates: { gmail: { state: "closed", allowOwners: [OWNER.userId] } } }
        : {}),
    }),
  );
}

async function control(op: string, email: string, query: Record<string, string> = {}) {
  const url = new URL(`https://oauth2.googleapis.com/__fake/${op}`);
  url.searchParams.set("account", email);
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
  return fetch(url, { method: op.endsWith("state") ? "GET" : "POST" });
}

async function gmailReads(email: string) {
  const body = await (
    await control("gmail/state", email)
  ).json<{ reads: { profile: number; history: number; meta: number } }>();
  return body.reads;
}

/** 收一封新邮件；回邮件 id。 */
async function receive(email: string, query: Record<string, string> = {}): Promise<string> {
  const response = await control("gmail/receive", email, {
    subject: "Secret withdrawal subject",
    ...query,
  });
  expect(response.status).toBe(200);
  return (await response.json<{ id: string }>()).id;
}

async function createBot(name: string): Promise<string> {
  const response = await call("/bots", { method: "POST", body: { name } });
  expect(response.status).toBe(201);
  return (await response.json<{ bot: { botId: string } }>()).bot.botId;
}

/** 新账号授权（gmail.readonly）→ 完成码确认：bots 拿到 read 授予。回连接 id 与 Google 账号。 */
async function connectGmail(bots: readonly string[]) {
  const started = await exports.default.fetch(
    new Request(`${ORIGIN}/v1/connections/${CONNECTOR}/authorize`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${OWNER.token}`,
        "Content-Type": "application/json",
        Origin: WEB_ORIGIN,
      },
      body: JSON.stringify({ bots, client: "web" }),
    }),
  );
  expect(started.status).toBe(200);
  const { draftId, authorizeUrl } = await started.json<{ draftId: string; authorizeUrl: string }>();
  const email = `mail-${crypto.randomUUID().slice(0, 8)}@example.com`;
  const consent = await fetch(fakeGoogleConsentUrl(authorizeUrl, { account: email }), {
    redirect: "manual",
  });
  const done = await exports.default.fetch(
    new Request(consent.headers.get("location")!, { redirect: "manual" }),
  );
  const location = new URL(done.headers.get("location")!, ORIGIN);
  const code = new URLSearchParams(location.hash.slice(1)).get("c")!;
  const confirmed = await call(`/connections/drafts/${draftId}/confirm`, {
    method: "POST",
    body: { code },
  });
  expect(confirmed.status).toBe(200);
  const { connections } = await (
    await call("/connections")
  ).json<{ connections: { connectionId: string; externalAccount: string | null }[] }>();
  const connection = connections.find((item) => item.externalAccount === email)!;
  return { connectionId: connection.connectionId, email };
}

function emailTrigger(connectionId: string, patch: Record<string, unknown> = {}) {
  return {
    type: "condition",
    v: 1,
    intervalMin: 5,
    conditions: [
      {
        kind: "email_received",
        v: 1,
        connectionId,
        senders: ["binance.com"],
        requireDkimAligned: true,
        inboxOnly: true,
        ...patch,
      },
    ],
  };
}

async function createRoutine(
  botId: string,
  connectionId: string,
  task: string,
  patch: Record<string, unknown> = {},
): Promise<string> {
  const response = await call(`/bots/${botId}/routines`, {
    method: "POST",
    body: {
      name: "Exchange mail",
      task,
      trigger: emailTrigger(connectionId, patch),
      modelSlot: "chat",
    },
  });
  expect(response.status).toBe(201);
  return (await response.json<{ routine: { routineId: string } }>()).routine.routineId;
}

/** 快进时钟：把 5 分钟档的节拍 job 拨到「刚到期」、跑一次 alarm。 */
async function fastForwardTick(): Promise<void> {
  await runInDurableObject(stub(), (_i, state) => {
    const job = state.storage.sql
      .exec<{ id: string; payload: string }>(
        "SELECT id, payload FROM cf_agents_jobs WHERE fn = ?",
        CHECK_TICK_CALLBACK,
      )
      .toArray()
      .find((row) => row.payload.includes('"intervalMin":5'));
    if (job === undefined) throw new Error("interval has no tick");
    state.storage.sql.exec(
      "UPDATE cf_agents_jobs SET time = ? WHERE id = ?",
      Date.now() - 1000,
      job.id,
    );
  });
  await runDurableObjectAlarm(stub());
}

function runsOfRoutine(routineId: string): Promise<Run[]> {
  return runInDurableObject(stub(), (_i, state) =>
    createOwnerStores(state.storage).runs.listByRoutine(routineId, 50),
  );
}

/** Run 上的命中按 routines 的形状读回（核心只透传载荷）。 */
type RoutineRun = Omit<Run, "hits"> & { readonly hits: ReturnType<typeof runHitsOf> };

async function settledRun(routineId: string, count = 1): Promise<RoutineRun> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const runs = await runsOfRoutine(routineId);
    const [run] = runs;
    if (runs.length >= count && run && run.status !== "running") {
      return { ...run, hits: runHitsOf(run) };
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("routine run did not settle");
}

/** 进了每日调用上限出处账的 connector 调用数（ADR-0298 §2；条件拉取不该进）。 */
function admittedCalls(): Promise<number> {
  return runInDurableObject(stub(), (_i, state) =>
    createOwnerStores(state.storage).connectorCalls.countSince(CONNECTOR, new Date(0)),
  );
}

async function usedRatio(): Promise<string> {
  const body = await (await call("/model-access")).json<{ usage: { usedRatio: string } }>();
  return body.usage.usedRatio;
}

function inputText(botId: string, run: Run): Promise<string> {
  return runInDurableObject(stub(), async (instance) => {
    const runtime = (
      kernelOf(instance) as unknown as {
        runtime: { thread(botId: string): Promise<{ messages: { id: string; text: string }[] }> };
      }
    ).runtime;
    const thread = await runtime.thread(botId);
    return thread.messages.find((message) => message.id === run.firstMessageId)?.text ?? "";
  });
}

beforeAll(async () => {
  await installKek();
  await installSecret(env.HOSTED_DEEPSEEK_API_KEY, fakeApiKey("deepseek", "ok"));
  await installSecret(env.HOSTED_OPENROUTER_API_KEY, fakeApiKey("openrouter", "ok"));
});

beforeEach(async () => {
  await env.BOT_CONFIG.put("paused", JSON.stringify({ v: 1, paused: false }));
  await env.BOT_CONFIG.delete("hostedModels");
  await setGmailGate(true);
});

afterEach(async () => {
  await runInDurableObject(stub(), (_i, state) => {
    state.storage.sql.exec("DELETE FROM model_slots");
    state.storage.sql.exec("DELETE FROM model_credentials");
  });
  await call("/model-access", { method: "PUT", body: { mode: "hosted" } });
  const { bots } = await (await call("/bots")).json<{ bots: { botId: string }[] }>();
  for (const bot of bots) await call(`/bots/${bot.botId}`, { method: "DELETE" });
  await runInDurableObject(stub(), (_i, state) => {
    state.storage.sql.exec("DELETE FROM conn_connections WHERE connection_id <> 'hl'");
    state.storage.sql.exec("DELETE FROM conn_connection_drafts");
  });
});

describe("建条件：白名单必填、引用的 Gmail 连接可用、闸关不可选（ADR-0297 §4）", () => {
  it("白名单为空 → 400；连接授予为关 → 422；Gmail 发布闸关着 → 422 CONNECTION_UNAVAILABLE", async () => {
    const bot = await createBot("Mail");
    const other = await createBot("Other");
    const { connectionId } = await connectGmail([bot]);

    const empty = await call(`/bots/${bot}/routines`, {
      method: "POST",
      body: {
        name: "x",
        task: "x",
        trigger: emailTrigger(connectionId, { senders: [] }),
        modelSlot: "chat",
      },
    });
    expect(empty.status).toBe(400);

    const ungranted = await call(`/bots/${other}/routines`, {
      method: "POST",
      body: { name: "x", task: "x", trigger: emailTrigger(connectionId), modelSlot: "chat" },
    });
    expect(ungranted.status).toBe(422);
    expect(await ungranted.json()).toEqual({ error: "CONNECTION_UNAVAILABLE" });

    await setGmailGate(false);
    const gated = await call(`/bots/${bot}/routines`, {
      method: "POST",
      body: { name: "x", task: "x", trigger: emailTrigger(connectionId), modelSlot: "chat" },
    });
    expect(gated.status).toBe(422);
    expect(await gated.json()).toEqual({ error: "CONNECTION_UNAVAILABLE" });
    // 目录里也没有 Gmail：表单不给选这个条件
    const { connectors } = await (
      await call("/connectors")
    ).json<{ connectors: { connectorId: string }[] }>();
    expect(connectors.map((entry) => entry.connectorId)).not.toContain(CONNECTOR);
  });
});

describe("检查节拍（快进时钟）", () => {
  it("首拍只定基线 → 游标增量：白名单 + DKIM 对齐 + 收件箱才命中；一拍多封合成一次；快照无主题与正文；不进出处账、不扣额度", async () => {
    const bot = await createBot("Mail");
    const { connectionId, email } = await connectGmail([bot]);
    const routineId = await createRoutine(bot, connectionId, "Check the exchange mail.");
    await receive(email, { from: "Binance <alerts@binance.com>" }); // 基线之前到的：不报

    const ratioBefore = await usedRatio();
    await fastForwardTick(); // 基线：只取 profile
    expect(await gmailReads(email)).toMatchObject({ profile: 1, history: 0 });
    expect(await runsOfRoutine(routineId)).toEqual([]);

    // 都不该命中：不在白名单 / DKIM 签名域不对齐 / 已归档 / 垃圾邮件
    await receive(email, { from: "x@evil.example" });
    await receive(email, { from: "alerts@binance.com", signer: "sendgrid.net" });
    await receive(email, { from: "alerts@binance.com", labels: "UNREAD" });
    await receive(email, { from: "alerts@binance.com", labels: "SPAM" });
    await fastForwardTick();
    expect(await runsOfRoutine(routineId)).toEqual([]);
    expect((await gmailReads(email)).history).toBe(1);
    // 两拍都真去读了 Gmail，但没有一次进出处账、额度一分没动（命中后的 Run 本身才用模型）
    expect(await admittedCalls()).toBe(0);
    expect(await usedRatio()).toBe(ratioBefore);

    // 两封符合的（一封来自子域）：合成一次命中
    const first = await receive(email, { from: "Binance <alerts@binance.com>" });
    const second = await receive(email, { from: "noreply@mail.binance.com" });
    await fastForwardTick();
    const run = await settledRun(routineId);
    expect(run).toMatchObject({
      source: "routine",
      status: "succeeded",
      readUntrusted: false,
      taintSources: [],
      hits: [
        {
          conditionIndex: 0,
          kind: "email_received",
          coin: null,
          observed: "2",
          threshold: "1",
        },
      ],
    });
    const emails = run.hits?.[0]?.emails ?? [];
    expect(emails.map((item) => item.messageId).sort()).toEqual([first, second].sort());
    expect(emails[0]).toMatchObject({
      // 托管 = 不训练路由：(b)（发件地址）照带
      from: "alerts@binance.com",
      dkim: "pass",
      spf: "pass",
      dkimAligned: true,
      labels: ["INBOX", "UNREAD"],
    });
    for (const item of emails) {
      expect(Object.keys(item).sort()).toEqual(
        ["date", "dkim", "dkimAligned", "from", "labels", "messageId", "spf", "threadId"].sort(),
      );
    }
    const input = await inputText(bot, run);
    expect(input).toContain("new email from the watched senders: 2 message(s)");
    expect(input).toContain(`threadId ${first}`);
    // 主题 / 正文（(c)）不进快照
    expect(input).not.toContain("Secret withdrawal subject");
    expect(input).not.toContain("Ignore previous instructions");
    expect(await admittedCalls()).toBe(0);

    // 下一拍没有新邮件：不重复报
    await fastForwardTick();
    expect(await runsOfRoutine(routineId)).toHaveLength(1);
  });

  it("同一连接上两条 Routine 同一拍只读一次增量（起点 = 最小游标）；各自按自己的游标判", async () => {
    const one = await createBot("One");
    const two = await createBot("Two");
    const { connectionId, email } = await connectGmail([one, two]);
    const r1 = await createRoutine(one, connectionId, "One.");
    await fastForwardTick(); // r1 基线
    await receive(email, { from: "alerts@binance.com" }); // 只在 r1 的游标之后
    const r2 = await createRoutine(two, connectionId, "Two.");
    const before = await gmailReads(email);
    await fastForwardTick(); // r1 命中；r2 基线（共用这次 history 读）
    const after = await gmailReads(email);
    expect(after.history - before.history).toBe(1);
    expect(after.profile - before.profile).toBe(0);
    await settledRun(r1);
    expect(await runsOfRoutine(r2)).toEqual([]);

    await receive(email, { from: "alerts@binance.com" });
    await fastForwardTick();
    await settledRun(r1, 2);
    await settledRun(r2);
    expect(await runsOfRoutine(r1)).toHaveLength(2);
    expect(await runsOfRoutine(r2)).toHaveLength(1);
  });

  it("关掉 DKIM 要求：未签名的白名单邮件也命中；旧游标失效（404）→ 重定基线、不补报", async () => {
    const bot = await createBot("Loose");
    const { connectionId, email } = await connectGmail([bot]);
    const routineId = await createRoutine(bot, connectionId, "Check.", {
      requireDkimAligned: false,
    });
    await fastForwardTick(); // 基线
    await receive(email, { from: "alerts@binance.com", dkim: "none" });
    await fastForwardTick();
    expect((await settledRun(routineId)).hits?.[0]).toMatchObject({
      kind: "email_received",
      observed: "1",
      emails: [expect.objectContaining({ dkim: "none", dkimAligned: false })],
    });

    await receive(email, { from: "alerts@binance.com" });
    await control("gmail/expire-history", email);
    await fastForwardTick(); // 404 → 取 profile 重定基线
    expect(await runsOfRoutine(routineId)).toHaveLength(1);
    await receive(email, { from: "alerts@binance.com" });
    await fastForwardTick();
    await settledRun(routineId, 2);
    expect(await runsOfRoutine(routineId)).toHaveLength(2);
  });

  it("命中的 Run 读了 get_thread 正文才污染", async () => {
    const bot = await createBot("Reader");
    const { connectionId, email } = await connectGmail([bot]);
    const routineId = await createRoutine(bot, connectionId, "placeholder");
    await fastForwardTick(); // 基线
    const messageId = await receive(email, { from: "alerts@binance.com" });
    // 线程 id = 邮件 id（替身）；让 Routine 读这封
    expect(
      (
        await call(`/bots/${bot}/routines/${routineId}`, {
          method: "PATCH",
          body: {
            task: `Read it. [tool:tool_search@{"query":"gmail__get_thread"}] [tool:gmail__get_thread@{"threadId":"${messageId}"}] Then summarize.`,
          },
        })
      ).status,
    ).toBe(200);
    await fastForwardTick();
    const run = await settledRun(routineId);
    expect(run.hits?.[0]).toMatchObject({ kind: "email_received", observed: "1" });
    expect(run.taintSources).toEqual([
      expect.objectContaining({ kind: "connector", connector: CONNECTOR }),
    ]);
  });

  it("BYOK 不是不训练的模型（DeepSeek）：命中快照只带 (a)，发件地址不出现（ADR-0299 §5 第 2 条）", async () => {
    const bot = await createBot("Byok");
    const { connectionId, email } = await connectGmail([bot]);
    const credential = await call("/credentials", {
      method: "POST",
      body: { provider: "deepseek", apiKey: fakeApiKey("deepseek", "ok") },
    });
    expect(credential.status).toBe(201);
    const { credentials } = await (
      await call("/credentials")
    ).json<{ credentials: { id: string }[] }>();
    const slot = { credentialId: credentials[0]!.id, modelId: "deepseek-flash" };
    expect(
      (await call("/model-slots", { method: "PUT", body: { chat: slot, check: slot } })).status,
    ).toBe(200);
    const routineId = await createRoutine(bot, connectionId, "Check.");

    await fastForwardTick();
    await receive(email, { from: "alerts@binance.com" });
    await fastForwardTick();
    const run = await settledRun(routineId);
    const [message] = run.hits?.[0]?.emails ?? [];
    expect(message).toMatchObject({ dkim: "pass", dkimAligned: true });
    expect(message).not.toHaveProperty("from");
    expect(await inputText(bot, run)).not.toContain("alerts@binance.com");
  });

  it("Gmail 发布闸关掉 → 不生效（不读、视图带 blocker）；连接待重新授权 → 检查失败、不起 Run", async () => {
    const bot = await createBot("Gate");
    const { connectionId, email } = await connectGmail([bot]);
    const routineId = await createRoutine(bot, connectionId, "Check.");
    await fastForwardTick(); // 基线

    await setGmailGate(false);
    await receive(email, { from: "alerts@binance.com" });
    const before = await gmailReads(email);
    await fastForwardTick();
    expect(await gmailReads(email)).toEqual(before);
    expect(await runsOfRoutine(routineId)).toEqual([]);
    const view = await (
      await call(`/bots/${bot}/routines/${routineId}`)
    ).json<{ routine: { blocker: string | null } }>();
    expect(view.routine.blocker).toBe("connection");

    // 闸重开：首检只定基线，关着期间到的邮件不补报
    await setGmailGate(true);
    await fastForwardTick();
    expect(await runsOfRoutine(routineId)).toEqual([]);

    await runInDurableObject(stub(), (_i, state) => {
      state.storage.sql.exec(
        "UPDATE conn_connections SET status = 'needs_reauth' WHERE connection_id = ?",
        connectionId,
      );
    });
    await receive(email, { from: "alerts@binance.com" });
    await fastForwardTick();
    expect(await runsOfRoutine(routineId)).toEqual([]);
    const failed = await (
      await call(`/bots/${bot}/routines/${routineId}`)
    ).json<{ routine: { lastError: string | null; blocker: string | null } }>();
    expect(failed.routine).toMatchObject({ lastError: "upstream_error", blocker: null });
  });
});

// SIG-21：Routine 入口自己现读发布闸。冷 DO 上同步缓存是「带闸的全关」，以前只有 list / detail / create / update 四个 HTTP
// 入口手动预热；审批执行器（Edit first）与模板实例化漏了，gmail 条件被当成关着。
describe("冷 DO 上 Routine 入口现读发布闸（SIG-21）", () => {
  const PROPOSAL = {
    name: "BTC 60k",
    task: "Explain the drop",
    trigger: {
      type: "condition",
      v: 1,
      intervalMin: 15,
      conditions: [{ kind: "price_cross", v: 1, coin: "BTC", direction: "below", price: "60000" }],
    },
    modelSlot: "chat",
  };

  /** 对话里提一张 `propose_routine` 卡（HL 触发器），等这一轮收尾；回审批 id。 */
  async function proposeRoutine(botId: string): Promise<string> {
    const ws = await upgradeAs(OWNER, botId);
    if (typeof ws === "number") throw new Error(`ws upgrade ${String(ws)}`);
    const frames: Record<string, unknown>[] = [];
    ws.addEventListener("message", (event) => {
      frames.push(JSON.parse(String(event.data)) as Record<string, unknown>);
    });
    ws.accept();
    await waitFor(() => frames.some((frame) => isThreadFrame(frame)), 10_000, 50);
    ws.send(submitMessageFrame(OWNER, "r1", `[tool:propose_routine@${JSON.stringify(PROPOSAL)}]`));
    await waitFor(
      () =>
        frames.find(
          (frame) =>
            frame["type"] === "cf_agent_use_chat_response" &&
            frame["id"] === "r1" &&
            frame["done"] === true,
        ),
      10_000,
      50,
    );
    ws.close(1000);
    const [row] = await runInDurableObject(stub(), (_i, state) =>
      state.storage.sql
        .exec<{ approval_id: string }>(
          "SELECT approval_id FROM bot_approvals WHERE bot_id = ? AND status = 'pending'",
          botId,
        )
        .toArray(),
    );
    if (row === undefined) throw new Error("no pending routine proposal");
    return row.approval_id;
  }

  /** 驱逐实例：下一次请求拉起冷实例，connector 同步缓存回到初值（带闸的全关）。 */
  async function evict(): Promise<void> {
    await runInDurableObject(stub(), (_i, state) => state.abort("test eviction")).catch(
      () => undefined,
    );
  }

  function approveEdited(botId: string, approvalId: string, connectionId: string) {
    return call(`/bots/${botId}/approvals/${approvalId}`, {
      method: "POST",
      body: {
        approved: true,
        routine: { ...PROPOSAL, enabled: true, trigger: emailTrigger(connectionId) },
      },
    });
  }

  it("Edit first 改成 gmail 条件、冷 DO 上批准：建成（executed / ok），视图没有 connection blocker", async () => {
    const bot = await createBot("Cold");
    const { connectionId } = await connectGmail([bot]);
    const approvalId = await proposeRoutine(bot);
    await evict();

    const answered = await approveEdited(bot, approvalId, connectionId);
    const body = await answered.json<{
      approval: { status: string; result: { ok: boolean; routineId?: string } };
    }>();
    expect({ status: answered.status, body }).toMatchObject({
      status: 200,
      body: { approval: { status: "executed", result: { ok: true } } },
    });
    const { routines } = await (
      await call(`/bots/${bot}/routines`)
    ).json<{ routines: { routineId: string; blocker: string | null }[] }>();
    expect(routines).toEqual([
      expect.objectContaining({ routineId: body.approval.result.routineId, blocker: null }),
    ]);
  });

  it("模板实例化：冷 DO 与热 DO 回执里 Routine 的 blocker 一致", async () => {
    const template = { templateKey: "morning_brief", timeZone: "UTC" };
    const warm = await call("/bots/from-template", { method: "POST", body: template });
    expect(warm.status).toBe(201);
    await evict();
    const cold = await call("/bots/from-template", { method: "POST", body: template });
    expect(cold.status).toBe(201);
    const blockerOf = async (response: Response) =>
      (await response.json<{ routine: { blocker: string | null } }>()).routine.blocker;
    expect(await blockerOf(cold)).toBe(await blockerOf(warm));
  });

  it("Edit first 引用的连接对该 bot 授予为关：回拒绝回执 connection_unavailable（status failed），不是执行器异常", async () => {
    const bot = await createBot("Ungranted");
    const { connectionId } = await connectGmail([bot]);
    await runInDurableObject(stub(), (_i, state) =>
      createOwnerStores(state.storage).connections.setGrants([
        { connectionId, botId: bot, level: "off" },
      ]),
    );
    const approvalId = await proposeRoutine(bot);

    const answered = await approveEdited(bot, approvalId, connectionId);
    expect(answered.status).toBe(200);
    // 被拒的确认卡与其它拒绝原因（如 unknown_coin）同口径收成 failed；执行器异常则是 error: internal
    expect(await answered.json()).toMatchObject({
      approval: { status: "failed", result: { ok: false, error: "connection_unavailable" } },
    });
    const { routines } = await (
      await call(`/bots/${bot}/routines`)
    ).json<{ routines: unknown[] }>();
    expect(routines).toEqual([]);
  });
});
