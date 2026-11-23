// 起步额度（SIGLA-1947，ADR-0239 §7）：新所有者首次用托管时经 server RPC 领起步额度、据回执建 starter 桶，按先到期先扣排在
// 当日每日额度之后；硬删后再领只回原记录；server 不可达不挡首聊；7 天窗口内 master 入金后补发等额加赠。
// server 由 tests/fakeServer.js 顶替（发放账本替身 + 入金开关）；真 BILLING_DB / HL 判据在 apps/server 的集成测试。
// 每个场景一位全新所有者（fakeServer 的「1」「2」「3」账户，别的测试文件不碰），因为账本替身跨用例保留。
import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { fakeApiKey } from "@sigla/model-access/testing";
import { safeBN } from "@sigla/shared-kernel/server";

import { LOCAL_KEK } from "../tests/testing/ownerKit";
import type { BotOwner } from "./owner/BotOwner";

const ORIGIN = "https://bot.testnet.sigla.pro";

interface Owner {
  readonly token: string;
  readonly userId: string;
}

const NEW_OWNER: Owner = {
  token: "1".repeat(43),
  userId: "11111111-1111-4111-8111-111111111111",
};
const DELETED_OWNER: Owner = {
  token: "2".repeat(43),
  userId: "22222222-2222-4222-8222-222222222222",
};
const LOST_RECEIPT_OWNER: Owner = {
  token: "4".repeat(43),
  userId: "44444444-4444-4444-8444-444444444444",
};
const OUTAGE_OWNER: Owner = {
  token: "3".repeat(43),
  userId: "33333333-3333-4333-8333-333333333333",
};

type Frame = Record<string, unknown>;

interface FakeServerControls {
  setStarterGrantsAvailable(userId: string, available: boolean): Promise<void>;
  setDeposited(userId: string, deposited: boolean): Promise<void>;
  dropNextStarterReceipt(userId: string): Promise<void>;
  starterGrantsOf(userId: string): Promise<{ kind: string; grantId: string; expiresAt: string }[]>;
}

function server(): FakeServerControls {
  return env.SERVER as unknown as FakeServerControls;
}

type BucketRow = {
  bucket_id: string;
  kind: string;
  amount_usd: string;
  used_usd: string;
  starts_at: string;
  expires_at: string;
  source_ref: string | null;
};

function call(owner: Owner, path: string, init: { method?: string; body?: unknown } = {}) {
  return exports.default.fetch(
    new Request(ORIGIN + "/v1" + path, {
      method: init.method ?? "GET",
      headers: {
        Authorization: `Bearer ${owner.token}`,
        ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    }),
  );
}

function ownerStub(owner: Owner) {
  return env.BOT_OWNER.getByName(owner.userId) as unknown as DurableObjectStub<BotOwner>;
}

function bucketsOf(owner: Owner): Promise<BucketRow[]> {
  return runInDurableObject(ownerStub(owner), (_i, state) =>
    state.storage.sql
      .exec<BucketRow>(
        "SELECT bucket_id, kind, amount_usd, used_usd, starts_at, expires_at, source_ref FROM bot_allowance_buckets ORDER BY expires_at, starts_at, bucket_id",
      )
      .toArray(),
  );
}

/** 该所有者全部 Run 的花费合计（美元，十进制字符串）。 */
function runCostOf(owner: Owner): Promise<string> {
  return runInDurableObject(ownerStub(owner), (_i, state) =>
    state.storage.sql
      .exec<{ cost: string | null }>("SELECT cost_estimate_usd AS cost FROM bot_runs")
      .toArray()
      .reduce((sum, row) => sum.plus(safeBN(row.cost ?? "0")), safeBN("0"))
      .toString(),
  );
}

/** 让退避 / 节流到期（等价于过了 1 / 10 分钟），不改真时钟。 */
function elapseClaimRetry(owner: Owner): Promise<void> {
  return runInDurableObject(ownerStub(owner), (_i, state) => {
    state.storage.sql.exec(
      "UPDATE bot_allowance_claims SET next_attempt_at = '2000-01-01T00:00:00.000Z' WHERE grant_id IS NULL",
    );
  });
}

async function modelAccess(owner: Owner): Promise<{
  usage: { usedRatio: string; exhausted: boolean; starterExpiresAt: string | null };
}> {
  const response = await call(owner, "/model-access");
  expect(response.status).toBe(200);
  return response.json();
}

async function installSecret(binding: unknown, value: string): Promise<void> {
  const admin = await (
    binding as Record<string, () => Promise<{ create(value: string): Promise<string> }>>
  )["SecretsStoreSecret::admin_api"]!();
  await admin.create(value).catch(() => undefined);
}

/** 建一个 bot、开一条 WS、发一条消息，等到 done 帧。 */
async function chat(owner: Owner, requestId: string, text = "hello there"): Promise<Frame> {
  let botId = (await (await call(owner, "/bots")).json<{ bots: { botId: string }[] }>()).bots[0]
    ?.botId;
  if (botId === undefined) {
    const created = await call(owner, "/bots", { method: "POST", body: { name: "Scout" } });
    expect(created.status).toBe(201);
    botId = (await created.json<{ bot: { botId: string } }>()).bot.botId;
  }
  const ticket = await call(owner, "/ws-ticket", { method: "POST", body: { bot: botId } });
  const { ticket: value } = await ticket.json<{ ticket: string }>();
  const response = await exports.default.fetch(
    new Request(`${ORIGIN}/v1/ws?bot=${botId}&ticket=${value}`, {
      headers: { Upgrade: "websocket" },
    }),
  );
  if (response.webSocket === null)
    throw new Error(`ws ${response.status} ticket ${ticket.status} ${await response.text()}`);
  const ws = response.webSocket;
  const frames: Frame[] = [];
  ws.addEventListener("message", (event) => frames.push(JSON.parse(String(event.data)) as Frame));
  ws.accept();
  sockets.push(ws);
  ws.send(
    JSON.stringify({
      type: "cf_agent_use_chat_request",
      id: requestId,
      init: {
        method: "POST",
        body: JSON.stringify({
          trigger: "submit-message",
          messages: [{ id: `m-${requestId}`, role: "user", parts: [{ type: "text", text }] }],
          sessionToken: owner.token,
        }),
      },
    }),
  );
  const deadline = Date.now() + 10_000;
  for (;;) {
    const done = frames.find(
      (frame) =>
        frame["type"] === "cf_agent_use_chat_response" &&
        frame["id"] === requestId &&
        frame["done"] === true,
    );
    if (done !== undefined) return done;
    if (Date.now() > deadline) throw new Error("timed out waiting for done");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

const sockets: WebSocket[] = [];

beforeAll(async () => {
  await installSecret(env.CREDENTIAL_KEK, LOCAL_KEK);
  await installSecret(env.HOSTED_DEEPSEEK_API_KEY, fakeApiKey("deepseek", "ok"));
});

beforeEach(async () => {
  await env.BOT_CONFIG.put("paused", JSON.stringify({ v: 1, paused: false }));
  // 每日额度 $0.000001：一次调用（system prompt + tool 定义上万 token）就把它扣穿，余下落到起步额度上——FEFO 看得见。
  await env.BOT_CONFIG.put("hosted", JSON.stringify({ v: 1, dailyAllowanceMicroUsd: 1 }));
});

afterEach(async () => {
  for (const ws of sockets.splice(0)) ws.close(1000);
  await env.BOT_CONFIG.delete("hosted");
});

describe("新所有者首次用托管：每日额度 + 起步额度两桶，先扣每日、再扣起步", () => {
  it("首聊后有 daily 与 starter 两桶；花费先把每日额度扣到见底、余下扣起步额度；未入金不补发加赠", async () => {
    expect(await chat(NEW_OWNER, "r1")).toMatchObject({ outcome: "completed" });

    const [grant] = await server().starterGrantsOf(NEW_OWNER.userId);
    expect(await server().starterGrantsOf(NEW_OWNER.userId)).toHaveLength(1);
    const buckets = await bucketsOf(NEW_OWNER);
    expect(buckets.map((bucket) => bucket.kind)).toEqual(["daily", "starter"]);
    const [daily, starter] = buckets;
    // 每日 $0.000001 扣满，花费余下的落到起步额度
    const cost = await runCostOf(NEW_OWNER);
    expect(safeBN(cost).gt("0.000001")).toBe(true);
    expect(daily).toMatchObject({ amount_usd: "0.000001", used_usd: "0.000001" });
    expect(starter).toMatchObject({
      bucket_id: `starter:${grant!.grantId}`,
      amount_usd: "0.5",
      used_usd: safeBN(cost).minus("0.000001").toString(),
      expires_at: grant!.expiresAt,
      source_ref: grant!.grantId,
    });
    expect((await modelAccess(NEW_OWNER)).usage).toMatchObject({
      exhausted: false,
      starterExpiresAt: grant!.expiresAt,
    });
  });

  it("入金后：节流期内不重问；过了节流的下一次 GET /model-access 多出加赠桶（金额、到期同起步额度），FEFO 顺序不变", async () => {
    await server().setDeposited(NEW_OWNER.userId, true);
    await modelAccess(NEW_OWNER);
    expect((await bucketsOf(NEW_OWNER)).filter((bucket) => bucket.kind === "starter")).toHaveLength(
      1,
    );

    await elapseClaimRetry(NEW_OWNER);
    await modelAccess(NEW_OWNER);
    const grants = await server().starterGrantsOf(NEW_OWNER.userId);
    expect(grants.map((grant) => grant.kind)).toEqual(["starter", "starter_deposit_bonus"]);
    const [starterGrant, bonusGrant] = grants;
    expect(bonusGrant!.expiresAt).toBe(starterGrant!.expiresAt);
    const buckets = await bucketsOf(NEW_OWNER);
    expect(buckets.map((bucket) => bucket.bucket_id)).toEqual([
      expect.stringMatching(/^daily:/),
      `starter:${starterGrant!.grantId}`,
      `starter_deposit_bonus:${bonusGrant!.grantId}`,
    ]);
    expect(buckets[2]).toMatchObject({ kind: "starter", amount_usd: "0.5", used_usd: "0" });

    // 再聊一次：每日额度已见底，花费落在先发的起步额度上，加赠桶不动
    expect(await chat(NEW_OWNER, "r2")).toMatchObject({ outcome: "completed" });
    const after = await bucketsOf(NEW_OWNER);
    expect(safeBN(after[1]!.used_usd).gt(buckets[1]!.used_usd)).toBe(true);
    expect(after[2]!.used_usd).toBe("0");
    // 领到了就不再问
    await elapseClaimRetry(NEW_OWNER);
    await modelAccess(NEW_OWNER);
    expect(await server().starterGrantsOf(NEW_OWNER.userId)).toHaveLength(2);
  });
});

describe("删除全部 Bot 数据后不能重领", () => {
  it("硬删后再次首聊：领取回原记录（到期时刻不变），桶记作已用尽，不发新额度", async () => {
    expect(await chat(DELETED_OWNER, "r1")).toMatchObject({ outcome: "completed" });
    const [grant] = await server().starterGrantsOf(DELETED_OWNER.userId);

    for (const ws of sockets.splice(0)) ws.close(1000);
    expect((await call(DELETED_OWNER, "/owner/data", { method: "DELETE" })).status).toBe(204);
    // 硬删后实例自重置，等它回到全新所有者（同 ownerPurge.integration.test.ts）
    await new Promise((resolve) => setTimeout(resolve, 1_500));

    expect(await chat(DELETED_OWNER, "r2")).toMatchObject({ outcome: "completed" });
    expect(await server().starterGrantsOf(DELETED_OWNER.userId)).toEqual([grant]);
    const starter = (await bucketsOf(DELETED_OWNER)).find((bucket) => bucket.kind === "starter");
    expect(starter).toMatchObject({
      bucket_id: `starter:${grant!.grantId}`,
      expires_at: grant!.expiresAt,
      amount_usd: "0.5",
    });
    // 原额度不复活：已用 ≥ 金额（重领那一刻记满，之后的花费透支在它上面），加赠标注也不显示
    expect(safeBN(starter!.used_usd).gte(starter!.amount_usd)).toBe(true);
    expect((await modelAccess(DELETED_OWNER)).usage.starterExpiresAt).toBe(null);
  });
});

describe("server 不可达不挡首聊", () => {
  it("领取 RPC 失败 → 首聊只用每日额度照常完成；恢复后（过了退避）下一次即领到", async () => {
    await server().setStarterGrantsAvailable(OUTAGE_OWNER.userId, false);
    await env.BOT_CONFIG.put("hosted", JSON.stringify({ v: 1, dailyAllowanceMicroUsd: 100000 }));
    expect(await chat(OUTAGE_OWNER, "r1")).toMatchObject({ outcome: "completed" });
    expect((await bucketsOf(OUTAGE_OWNER)).map((bucket) => bucket.kind)).toEqual(["daily"]);
    expect((await modelAccess(OUTAGE_OWNER)).usage.starterExpiresAt).toBe(null);

    await server().setStarterGrantsAvailable(OUTAGE_OWNER.userId, true);
    await elapseClaimRetry(OUTAGE_OWNER);
    const { usage } = await modelAccess(OUTAGE_OWNER);
    const [grant] = await server().starterGrantsOf(OUTAGE_OWNER.userId);
    expect(usage.starterExpiresAt).toBe(grant!.expiresAt);
    expect((await bucketsOf(OUTAGE_OWNER)).map((bucket) => bucket.kind)).toEqual([
      "daily",
      "starter",
    ]);
  });
});

describe("回执丢失不等于重领", () => {
  it("server 落了行、回执没到 → 过了退避带同一幂等键重领：仍是这笔、额度完整可用", async () => {
    await server().dropNextStarterReceipt(LOST_RECEIPT_OWNER.userId);
    await modelAccess(LOST_RECEIPT_OWNER);
    const [grant] = await server().starterGrantsOf(LOST_RECEIPT_OWNER.userId);
    expect(grant).toBeDefined();
    expect((await bucketsOf(LOST_RECEIPT_OWNER)).map((bucket) => bucket.kind)).toEqual(["daily"]);

    await elapseClaimRetry(LOST_RECEIPT_OWNER);
    const { usage } = await modelAccess(LOST_RECEIPT_OWNER);
    expect(usage.starterExpiresAt).toBe(grant!.expiresAt);
    const starter = (await bucketsOf(LOST_RECEIPT_OWNER)).find(
      (bucket) => bucket.kind === "starter",
    );
    expect(starter).toMatchObject({ bucket_id: `starter:${grant!.grantId}`, used_usd: "0" });
  });
});
