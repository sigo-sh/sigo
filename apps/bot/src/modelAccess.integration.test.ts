// 托管模型与平台额度（SIGLA-1945，ADR-0239）：新所有者不接 key 直接对话、每次模型调用按花费扣当日额度、额度用完提交前拒绝 /
// Run 中途停下、BYOK 不扣额度；`GET /model-access` 只给比例与时刻。出站 provider 请求落到 `@sigla/bot/testing` 的替身。
// 所有者用 fakeServer 的「6」账户（别的测试文件不碰），额度桶不与它们共用。
import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { type Run } from "@sigla/bot/server";
import { FAKE_NARRATION, fakeApiKey } from "@sigla/model-access/testing";
import { safeBN } from "@sigla/shared-kernel/server";

import { disconnectCredentials, setChatCredentialStatus } from "../tests/testing/credentialKit";
import { LOCAL_KEK } from "../tests/testing/ownerKit";
import { expectFreeUsedRatio, expectPricedRun } from "../tests/testing/runCost";
import { isThreadFrame, mergedThread } from "../tests/testing/threadFrames";
import type { BotOwner } from "./owner/BotOwner";
import { createOwnerStores } from "./owner/ownerStores";

const ORIGIN = "https://bot.testnet.sigla.pro";
const OWNER = { token: "6".repeat(43), userId: "66666666-6666-4666-8666-666666666666" };

type Frame = Record<string, unknown>;

function call(path: string, init: { method?: string; body?: unknown } = {}) {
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

function server(): {
  setStarterGrantsAvailable(userId: string, available: boolean): Promise<void>;
} {
  return env.SERVER as unknown as {
    setStarterGrantsAvailable(userId: string, available: boolean): Promise<void>;
  };
}

function ownerStub() {
  return env.BOT_OWNER.getByName(OWNER.userId) as unknown as DurableObjectStub<BotOwner>;
}

async function installSecret(binding: unknown, value: string): Promise<void> {
  const admin = await (
    binding as Record<string, () => Promise<{ create(value: string): Promise<string> }>>
  )["SecretsStoreSecret::admin_api"]!();
  await admin.create(value).catch(() => undefined);
}

/** KV `hosted.dailyAllowanceMicroUsd`：只在当日桶还没建时生效（建桶即定格金额），故每个用例先清桶。 */
async function setDailyAllowance(microUsd: number): Promise<void> {
  await env.BOT_CONFIG.put("hosted", JSON.stringify({ v: 1, dailyAllowanceMicroUsd: microUsd }));
}

async function createBot(): Promise<string> {
  const response = await call("/bots", { method: "POST", body: { name: "Scout" } });
  expect(response.status).toBe(201);
  return (await response.json<{ bot: { botId: string } }>()).bot.botId;
}

function runsOf(botId: string): Promise<Run[]> {
  return runInDurableObject(ownerStub(), (_i, state) =>
    createOwnerStores(state.storage).runs.listByBot(botId, 50),
  );
}

async function modelAccess(): Promise<{
  mode: string;
  usage: { usedRatio: string; exhausted: boolean; resetsAt: string };
}> {
  const response = await call("/model-access");
  expect(response.status).toBe(200);
  return response.json();
}

function messageText(message: Frame): string {
  return ((message["parts"] as Frame[]) ?? [])
    .filter((part) => part["type"] === "text")
    .map((part) => String(part["text"]))
    .join("");
}

/** 一条 WS 连接：只记帧。 */
class Client {
  readonly frames: Frame[] = [];
  readonly ws: WebSocket;

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.addEventListener("message", (event) => {
      this.frames.push(JSON.parse(String(event.data)) as Frame);
    });
    ws.accept();
  }

  static async open(bot: string): Promise<Client> {
    const ticket = await call("/ws-ticket", { method: "POST", body: { bot } });
    expect(ticket.status).toBe(201);
    const { ticket: value } = await ticket.json<{ ticket: string }>();
    const response = await exports.default.fetch(
      new Request(`${ORIGIN}/v1/ws?bot=${bot}&ticket=${value}`, {
        headers: { Upgrade: "websocket" },
      }),
    );
    expect(response.status).toBe(101);
    const client = new Client(response.webSocket!);
    clients.push(client);
    await client.until(() => client.frames.some(isThreadFrame));
    return client;
  }

  send(requestId: string, text: string): string {
    const messageId = `m-${requestId}`;
    this.ws.send(
      JSON.stringify({
        type: "cf_agent_use_chat_request",
        id: requestId,
        init: {
          method: "POST",
          body: JSON.stringify({
            trigger: "submit-message",
            messages: [{ id: messageId, role: "user", parts: [{ type: "text", text }] }],
            sessionToken: OWNER.token,
          }),
        },
      }),
    );
    return messageId;
  }

  done(requestId: string): Promise<Frame> {
    return this.until(() =>
      this.frames.find(
        (frame) =>
          frame["type"] === "cf_agent_use_chat_response" &&
          frame["id"] === requestId &&
          frame["done"] === true,
      ),
    );
  }

  streamedText(requestId: string): string {
    return this.frames
      .filter(
        (f) =>
          f["type"] === "cf_agent_use_chat_response" && f["id"] === requestId && f["done"] !== true,
      )
      .map((f) => (f["body"] ? (JSON.parse(String(f["body"])) as Frame) : {}))
      .filter((chunk) => chunk["type"] === "text-delta")
      .map((chunk) => String(chunk["delta"]))
      .join("");
  }

  latestThread(): Frame[] {
    return mergedThread(this.frames) as Frame[];
  }

  async until<T>(probe: () => T | null | undefined | false, timeoutMs = 10_000): Promise<T> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const value = probe();
      if (value !== undefined && value !== null && value !== false) return value;
      if (Date.now() > deadline) throw new Error("timed out waiting for frames");
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
}

const clients: Client[] = [];

beforeAll(async () => {
  await installSecret(env.CREDENTIAL_KEK, LOCAL_KEK);
  await installSecret(env.HOSTED_DEEPSEEK_API_KEY, fakeApiKey("deepseek", "ok"));
});

beforeEach(async () => {
  await env.BOT_CONFIG.put("paused", JSON.stringify({ v: 1, paused: false }));
  await env.BOT_CONFIG.delete("hosted");
  // 本文件只验每日额度：领不到起步额度（领取 / FEFO 见 starterAllowance.integration.test.ts）。
  await server().setStarterGrantsAvailable(OWNER.userId, false);
});

afterEach(async () => {
  for (const client of clients.splice(0)) client.ws.close(1000);
  const { bots } = await (await call("/bots")).json<{ bots: { botId: string }[] }>();
  for (const bot of bots) await call(`/bots/${bot.botId}`, { method: "DELETE" });
  await disconnectCredentials(call);
  await runInDurableObject(ownerStub(), (_i, state) => {
    state.storage.sql.exec("DELETE FROM bot_allowance_buckets");
    state.storage.sql.exec("DELETE FROM bot_allowance_claims");
  });
  await env.BOT_CONFIG.delete("hosted");
});

describe("托管模型：新所有者不接 key 直接对话", () => {
  it("无凭证发消息 → 收到回复；Run 记托管路由的 provider / 模型 id 与花费，并按花费扣当日额度", async () => {
    expect(await modelAccess()).toMatchObject({
      mode: "hosted",
      usage: { usedRatio: "0", exhausted: false },
    });
    const bot = await createBot();
    const client = await Client.open(bot);
    client.send("r1", "hello there");
    expect(await client.done("r1")).toMatchObject({ outcome: "completed" });
    expect(client.streamedText("r1")).toBe("Echo: hello there");

    const [run] = await runsOf(bot);
    expect(run).toMatchObject({
      source: "user",
      status: "succeeded",
      provider: "deepseek",
      modelId: "deepseek-flash",
    });
    // 花费 = 用量 × deepseek-flash 价；free 档 $0.10 按花费扣
    const cost = expectPricedRun(run);
    expectFreeUsedRatio((await modelAccess()).usage.usedRatio, cost);
  });

  it("GET /model-access 不含美元数、provider、模型 id；重置时刻 = 下一个 UTC 0 点", async () => {
    const view = await modelAccess();
    expect(Object.keys(view).sort()).toEqual(["hostedUnavailable", "mode", "usage"]);
    expect(Object.keys(view.usage).sort()).toEqual([
      "computerRunSecondsToday",
      "exhausted",
      "history",
      "resetsAt",
      "routinesPausedUntil",
      "starterExpiresAt",
      "usedRatio",
    ]);
    const body = JSON.stringify(view);
    for (const leaked of ["deepseek", "flash", "$", "Usd", "provider", "model"]) {
      expect(body).not.toContain(leaked);
    }
    const now = new Date();
    expect(view.usage.resetsAt).toBe(
      new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1),
      ).toISOString(),
    );
  });

  it("额度用完后发消息 → done 帧拒绝码 allowance_exhausted + resetsAt；不产生 Run、消息不落线程", async () => {
    await setDailyAllowance(0);
    const bot = await createBot();
    const client = await Client.open(bot);
    client.send("r1", "hello");
    const done = await client.done("r1");
    const { usage } = await modelAccess();
    expect(done).toMatchObject({
      done: true,
      outcome: "error",
      error: true,
      body: "allowance_exhausted",
      resetsAt: usage.resetsAt,
    });
    expect(usage).toMatchObject({ usedRatio: "1", exhausted: true });
    expect(client.latestThread()).toEqual([]);
    expect(await runsOf(bot)).toEqual([]);
  });

  it("Run 中途耗尽 → 下一次模型调用前停下：已流出的回答在线程里，Run 失败原因 allowance_exhausted", async () => {
    // 额度 $0.000001：首次调用前可用 > 0 放行，调完（system prompt + tool 定义上万 token）即透支成负，第二次调用前停下。
    await setDailyAllowance(1);
    const bot = await createBot();
    const client = await Client.open(bot);
    client.send("r1", "[narrate][tool:hl__get_markets]");
    await client.done("r1");

    expect(client.streamedText("r1")).toBe(FAKE_NARRATION);
    const [run] = await runsOf(bot);
    expect(run).toMatchObject({ status: "failed", failureReason: "allowance_exhausted" });
    expect(safeBN(expectPricedRun(run)).gt("0.000001")).toBe(true);

    const reconnected = await Client.open(bot);
    const reply = reconnected.latestThread().find((message) => message["role"] === "assistant");
    expect(reply === undefined ? "" : messageText(reply)).toBe(FAKE_NARRATION);
    expect(reply?.["id"]).toBe(run?.lastMessageId);
    expect((await modelAccess()).usage).toMatchObject({ usedRatio: "1", exhausted: true });

    // 之后再发：提交前就拒，不再产生 Run
    reconnected.send("r2", "hello");
    expect(await reconnected.done("r2")).toMatchObject({ body: "allowance_exhausted" });
    expect(await runsOf(bot)).toHaveLength(1);
  });
});

describe("托管模型的平台 key 失效", () => {
  it("provider 拒平台 key → Run 记 model_error，不归成用户的 invalid_key，也不碰凭证状态", async () => {
    const bot = await createBot();
    const client = await Client.open(bot);
    client.send("r1", "[fail:invalid] hello");
    await client.done("r1");
    const [run] = await runsOf(bot);
    expect(run).toMatchObject({ status: "failed", failureReason: "model_error" });
    const me = await (await call("/me")).json<{ owner: Record<string, unknown> }>();
    expect(me.owner).toMatchObject({ keyFailures: null, modelAccess: "hosted" });
  });
});

describe("自带 key（BYOK）", () => {
  it("保存凭证即切 byok：行为与改动前一致（用自己的模型槽），不扣额度——当日额度为 0 也照常回复", async () => {
    await setDailyAllowance(0);
    const saved = await call("/credentials", {
      method: "POST",
      body: {
        provider: "deepseek",
        apiKey: fakeApiKey("deepseek", "ok"),
      },
    });
    expect(saved.status).toBe(201);
    expect((await modelAccess()).mode).toBe("byok");
    const me = await (await call("/me")).json<{ owner: { modelAccess: string } }>();
    expect(me.owner.modelAccess).toBe("byok");

    const bot = await createBot();
    const client = await Client.open(bot);
    client.send("r1", "hello there");
    expect(await client.done("r1")).toMatchObject({ outcome: "completed" });
    const [run] = await runsOf(bot);
    expect(run).toMatchObject({
      status: "succeeded",
      provider: "deepseek",
      modelId: "deepseek-v4-pro",
    });
    expectPricedRun(run);
    expect((await modelAccess()).usage.usedRatio).toBe("1");
    const used = await runInDurableObject(ownerStub(), (_i, state) =>
      state.storage.sql
        .exec<{ used: string }>("SELECT used_usd AS used FROM bot_allowance_buckets")
        .toArray(),
    );
    expect(used).toEqual([{ used: "0" }]);

    // 删凭证回 hosted
    await disconnectCredentials(call);
    expect((await modelAccess()).mode).toBe("hosted");
  });

  it("BYOK 首次模型调用也惰性建每日桶，但调用本身不扣平台额度", async () => {
    await setDailyAllowance(100_000);
    const saved = await call("/credentials", {
      method: "POST",
      body: {
        provider: "deepseek",
        apiKey: fakeApiKey("deepseek", "ok"),
      },
    });
    expect(saved.status).toBe(201);

    // 不看用量页，直接发消息：桶由模型调用的解析路径补建。
    const bot = await createBot();
    const client = await Client.open(bot);
    client.send("r1", "hello there");
    expect(await client.done("r1")).toMatchObject({ outcome: "completed" });

    const buckets = await runInDurableObject(ownerStub(), (_i, state) =>
      state.storage.sql
        .exec<{ bucket_id: string; kind: string; amount_usd: string; used_usd: string }>(
          "SELECT bucket_id, kind, amount_usd, used_usd FROM bot_allowance_buckets ORDER BY bucket_id",
        )
        .toArray(),
    );
    const today = new Date().toISOString().slice(0, 10);
    expect(buckets).toEqual([
      { bucket_id: `daily:${today}`, kind: "daily", amount_usd: "0.1", used_usd: "0" },
    ]);
    expectPricedRun((await runsOf(bot))[0]);
    expect((await modelAccess()).usage).toMatchObject({ usedRatio: "0", exhausted: false });
  });
});

// 切换接入方式（SIGLA-1948，ADR-0239 §1）：`PUT /model-access` 只改方式，凭证留着；BYOK 失效不静默回落到托管。
describe("切换接入方式：PUT /model-access", () => {
  async function saveKey(): Promise<void> {
    const saved = await call("/credentials", {
      method: "POST",
      body: {
        provider: "deepseek",
        apiKey: fakeApiKey("deepseek", "ok"),
      },
    });
    expect(saved.status).toBe(201);
  }

  function switchTo(mode: string) {
    return call("/model-access", { method: "PUT", body: { mode } });
  }

  function hostedUsed(): Promise<string[]> {
    return runInDurableObject(ownerStub(), (_i, state) =>
      state.storage.sql
        .exec<{ used: string }>("SELECT used_usd AS used FROM bot_allowance_buckets")
        .toArray()
        .map((row) => row.used),
    );
  }

  it("byok 切 hosted：凭证仍在、走托管并扣额度；再切回 byok 不需重填 key", async () => {
    await saveKey();
    const toHosted = await switchTo("hosted");
    expect(toHosted.status).toBe(200);
    expect(await toHosted.json()).toMatchObject({ mode: "hosted" });
    const kept = await (await call("/credentials")).json<{ credentials: unknown[] }>();
    expect(kept.credentials).toMatchObject([{ provider: "deepseek" }]);

    const bot = await createBot();
    const client = await Client.open(bot);
    client.send("r1", "hello there");
    expect(await client.done("r1")).toMatchObject({ outcome: "completed" });
    const [hostedRun] = await runsOf(bot);
    expect(hostedRun).toMatchObject({ modelId: "deepseek-flash" });
    const hostedRatio = (await modelAccess()).usage.usedRatio;
    expectFreeUsedRatio(hostedRatio, expectPricedRun(hostedRun));

    const toByok = await switchTo("byok");
    expect(toByok.status).toBe(200);
    expect((await modelAccess()).mode).toBe("byok");
    client.send("r2", "hello again");
    expect(await client.done("r2")).toMatchObject({ outcome: "completed" });
    const runs = await runsOf(bot);
    expect(runs.map((run) => run.modelId).sort()).toEqual(["deepseek-flash", "deepseek-v4-pro"]);
    // BYOK 那一轮不扣额度
    expect((await modelAccess()).usage.usedRatio).toBe(hostedRatio);
  });

  it("没有凭证不能切 byok：409 NO_CREDENTIAL，方式仍是 hosted", async () => {
    const response = await switchTo("byok");
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "NO_CREDENTIAL" });
    expect((await modelAccess()).mode).toBe("hosted");
  });

  it("非法请求体 → 400；GET 照旧", async () => {
    expect((await switchTo("sigla")).status).toBe(400);
    expect(
      (await call("/model-access", { method: "PUT", body: { mode: "hosted", extra: 1 } })).status,
    ).toBe(400);
    expect((await call("/model-access", { method: "POST", body: { mode: "hosted" } })).status).toBe(
      405,
    );
  });

  for (const status of ["invalid_key", "out_of_credit"] as const) {
    it(`BYOK 凭证失效（${status}）→ 聊天被拒；不扣托管额度、不自动改走托管`, async () => {
      await saveKey();
      await runInDurableObject(ownerStub(), (_i, state) => {
        setChatCredentialStatus(state.storage, status);
      });
      const bot = await createBot();
      const client = await Client.open(bot);
      client.send("r1", "hello");
      expect(await client.done("r1")).toMatchObject({ outcome: "error", body: status });
      expect(await runsOf(bot)).toEqual([]);
      expect((await modelAccess()).mode).toBe("byok");
      expect((await hostedUsed()).every((used) => used === "0")).toBe(true);

      // 一键「改用托管」后同一线程照常回复
      expect((await switchTo("hosted")).status).toBe(200);
      client.send("r2", "hello");
      expect(await client.done("r2")).toMatchObject({ outcome: "completed" });
    });
  }

  it("保存凭证 → byok；删除凭证 → hosted（含先切回 hosted 再删）", async () => {
    await saveKey();
    expect((await modelAccess()).mode).toBe("byok");
    await disconnectCredentials(call);
    expect((await modelAccess()).mode).toBe("hosted");

    await saveKey();
    expect((await switchTo("hosted")).status).toBe(200);
    // 换 key 不碰开关（ADR-0241：只有第一份凭证切 byok）
    const [{ id }] = (await (await call("/credentials")).json<{ credentials: [{ id: string }] }>())
      .credentials;
    const rotated = await call(`/credentials/${id}`, {
      method: "PUT",
      body: { apiKey: fakeApiKey("deepseek", "ok", "n3w1") },
    });
    expect(rotated.status).toBe(200);
    expect((await modelAccess()).mode).toBe("hosted");
    await disconnectCredentials(call);
    expect((await modelAccess()).mode).toBe("hosted");
  });

  it("GET /model-access 带近 7 个 UTC 日的每日额度已用比例（今天在最后），不含美元数", async () => {
    const bot = await createBot();
    const client = await Client.open(bot);
    client.send("r1", "hello there");
    await client.done("r1");
    const { usage } = (await modelAccess()) as unknown as {
      usage: { history: { day: string; usedRatio: string }[] };
    };
    const today = new Date().toISOString().slice(0, 10);
    expect(usage.history).toHaveLength(7);
    const [run] = await runsOf(bot);
    expect(usage.history.at(-1)).toMatchObject({ day: today });
    expectFreeUsedRatio(usage.history.at(-1)!.usedRatio, expectPricedRun(run));
    expect(usage.history.slice(0, 6).every((entry) => entry.usedRatio === "0")).toBe(true);
  });
});
