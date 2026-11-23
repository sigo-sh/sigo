/// <reference types="@cloudflare/vitest-pool-workers/types" />
// 加密预付通道（SIGLA-1932，ADR-0236 修订 2026-11-03）在真 D1 上的用例级测试：下单幂等、旧 pending 取消、到账一个 batch 入账、
// 重放不重复入账、多付 / 少付 / 晚到款 / 无匹配、期内升级折算、cron 过期与 90 天清理、账本断点。
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  createD1CryptoPrepayStore,
  maintainCryptoOrders,
  placeCryptoOrder,
  settleCryptoTransfer,
  syncCryptoLedger,
  type CryptoPrepayConfig,
  type SettleCryptoTransferDeps,
} from "@sigla/billing/server";
import { newUlid, type Ulid } from "@sigla/shared-kernel/server";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- Cloudflare 测试 binding 的纯类型扩展，不生成运行时 namespace
  namespace Cloudflare {
    interface Env {
      BILLING_TEST_MIGRATIONS: D1Migration[];
    }
  }
}

const PAY_TO = `0x${"c".repeat(40)}`;
const CONFIG: CryptoPrepayConfig = { network: "testnet", payTo: PAY_TO };
const db = () => env.BILLING_DB;

let clock = "2026-11-17T00:00:00.000Z";
let seq = 0;
const nextHash = () => `0x${(++seq).toString(16).padStart(64, "0")}`;
const wallet = (n: number) => `0x${n.toString(16).padStart(40, "0")}`;

/** 每个用例一个新用户：付款人地址 ↔ user_id 一一对应。 */
let users = new Map<string, string>();
function newUser(): { readonly userId: string; readonly wallet: string } {
  const userId = `user-${++seq}`;
  const address = wallet(seq);
  users.set(address, userId);
  return { userId, wallet: address };
}

function deps(): SettleCryptoTransferDeps {
  return {
    store: createD1CryptoPrepayStore(db()),
    now: () => clock,
    newId: newUlid,
    userIdForWallet: (address) => Promise.resolve(users.get(address) ?? null),
  };
}

async function rows<T>(sql: string, ...values: unknown[]): Promise<T[]> {
  return (
    await db()
      .prepare(sql)
      .bind(...values)
      .all<T>()
  ).results;
}

async function insertPrice(planKey: string, amount: string, providerMode = "sandbox") {
  const priceId = `price-${planKey}-${++seq}`;
  await db()
    .prepare(
      "INSERT INTO prices (price_id, plan_key, channel, provider_ref, interval, interval_count, amount, currency, provider_mode, created_at) VALUES (?, ?, 'crypto', NULL, 'month', 1, ?, 'USDC', ?, ?)",
    )
    .bind(priceId, planKey, amount, providerMode, clock)
    .run();
  return priceId;
}

function order(user: { userId: string; wallet: string }, priceId: string, operationId = newUlid()) {
  return placeCryptoOrder(deps(), CONFIG, {
    userId: user.userId,
    walletAddress: user.wallet,
    priceId,
    operationId: operationId as Ulid,
  });
}

function pay(from: string, amount: string, paidAt = clock, hash = nextHash()) {
  return settleCryptoTransfer(deps(), CONFIG, { hash, paidAt, from, amount });
}

let PRO: string;
let MAX: string;

beforeAll(async () => {
  await applyD1Migrations(db(), env.BILLING_TEST_MIGRATIONS);
  PRO = await insertPrice("pro", "30");
  MAX = await insertPrice("max", "90");
});

beforeEach(() => {
  clock = "2026-11-17T00:00:00.000Z";
  users = new Map();
});

describe("下单（约定 9 幂等）", () => {
  it("同一 operationId 重放返回首次回执、不建第二张单；并发重放也只有一张且仍是 pending", async () => {
    const user = newUser();
    const operationId = newUlid();
    const first = await order(user, PRO, operationId);
    expect(first.created).toBe(true);
    expect(first.receipt).toMatchObject({
      expectedAmount: "30",
      payToAddress: PAY_TO,
      network: "testnet",
      status: "pending",
      expiresAt: "2026-11-17T00:30:00.000Z",
    });

    clock = "2026-11-17T00:01:00.000Z";
    const [a, b] = await Promise.all([
      order(user, MAX, operationId),
      order(user, MAX, operationId),
    ]);
    expect(a).toEqual({ receipt: first.receipt, created: false });
    expect(b).toEqual({ receipt: first.receipt, created: false });
    expect(await rows("SELECT status FROM crypto_orders WHERE user_id = ?", user.userId)).toEqual([
      { status: "pending" },
    ]);
  });

  it("同用户同网络再下单：旧 pending 变 canceled，新单 pending", async () => {
    const user = newUser();
    const old = await order(user, PRO);
    const fresh = await order(user, MAX);
    expect(fresh.receipt.expectedAmount).toBe("90");
    expect(
      await rows<{ order_id: string; status: string }>(
        "SELECT order_id, status FROM crypto_orders WHERE user_id = ? ORDER BY created_at, order_id",
        user.userId,
      ),
    ).toEqual(
      expect.arrayContaining([
        { order_id: old.receipt.orderId, status: "canceled" },
        { order_id: fresh.receipt.orderId, status: "pending" },
      ]),
    );
  });

  it("价格不存在 / 下架 / provider_mode 与网络不符都拒", async () => {
    const user = newUser();
    await expect(order(user, "nope")).rejects.toMatchObject({ code: "PRICE_NOT_FOUND" });
    const live = await insertPrice("pro", "30", "live");
    await expect(order(user, live)).rejects.toMatchObject({ code: "PRICE_NOT_AVAILABLE" });
  });
});

describe("到账入账", () => {
  it("实收 = 应付：一个 batch 写订单 / 账本 / 订阅 / 权益；同一 tx 重放不重复入账", async () => {
    const user = newUser();
    const { receipt } = await order(user, PRO);
    clock = "2026-11-17T00:10:00.000Z";
    const hash = nextHash();
    expect(await pay(user.wallet, "30", clock, hash)).toBe("credited");
    expect(await pay(user.wallet, "30", clock, hash)).toBe("replayed");

    const [o] = await rows<Record<string, unknown>>(
      "SELECT status, paid_tx_hash, paid_amount, paid_at, credited_subscription_id FROM crypto_orders WHERE order_id = ?",
      receipt.orderId,
    );
    expect(o).toMatchObject({
      status: "credited",
      paid_tx_hash: hash,
      paid_amount: "30",
      paid_at: clock,
    });
    const txs = await rows<Record<string, unknown>>(
      "SELECT kind, amount, currency, period_start, period_end FROM transactions WHERE user_id = ?",
      user.userId,
    );
    expect(txs).toEqual([
      {
        kind: "purchase",
        amount: "30",
        currency: "USDC",
        period_start: clock,
        period_end: "2026-12-17T00:10:00.000Z",
      },
    ]);
    expect(
      await rows(
        "SELECT plan_key, source, source_id, access_until, version FROM entitlements WHERE user_id = ?",
        user.userId,
      ),
    ).toEqual([
      {
        plan_key: "pro",
        source: "subscription",
        source_id: o?.["credited_subscription_id"],
        access_until: "2026-12-17T00:10:00.000Z",
        version: 1,
      },
    ]);
    expect(
      await rows(
        "SELECT event_type, outcome FROM provider_events WHERE channel = 'crypto' AND event_id = ?",
        hash,
      ),
    ).toEqual([{ event_type: "transfer.credited", outcome: "applied" }]);
  });

  it("batch 原子：事件行已在（并发另一次已落）时整批回滚，不留订阅 / 账本", async () => {
    const user = newUser();
    await order(user, PRO);
    const hash = nextHash();
    await db()
      .prepare(
        "INSERT INTO provider_events (channel, event_id, event_type, payload_json, received_at) VALUES ('crypto', ?, 'race', '{}', ?)",
      )
      .bind(hash, clock)
      .run();
    // 绕过 hasEvent 预检，直接走写路径：模拟两次处理并发通过了预检。
    const store = createD1CryptoPrepayStore(db());
    const racing: SettleCryptoTransferDeps = {
      ...deps(),
      store: { ...store, hasEvent: () => Promise.resolve(false) },
    };
    expect(
      await settleCryptoTransfer(racing, CONFIG, {
        hash,
        paidAt: clock,
        from: user.wallet,
        amount: "30",
      }),
    ).toBe("replayed");
    expect(await rows("SELECT 1 FROM plan_subscriptions WHERE user_id = ?", user.userId)).toEqual(
      [],
    );
    expect(await rows("SELECT 1 FROM transactions WHERE user_id = ?", user.userId)).toEqual([]);
    expect(await rows("SELECT status FROM crypto_orders WHERE user_id = ?", user.userId)).toEqual([
      { status: "pending" },
    ]);
  });

  it("多付照常入账（不退、不记溢出），账本记实收", async () => {
    const user = newUser();
    await order(user, PRO);
    expect(await pay(user.wallet, "31.5")).toBe("credited");
    expect(await rows("SELECT amount FROM transactions WHERE user_id = ?", user.userId)).toEqual([
      { amount: "31.5" },
    ]);
  });

  it("少付：underpaid 终态，不建订阅、不给权益，账本照记实收", async () => {
    const user = newUser();
    const { receipt } = await order(user, PRO);
    expect(await pay(user.wallet, "29.999999")).toBe("underpaid");
    expect(
      await rows(
        "SELECT status, paid_amount FROM crypto_orders WHERE order_id = ?",
        receipt.orderId,
      ),
    ).toEqual([{ status: "underpaid", paid_amount: "29.999999" }]);
    expect(await rows("SELECT 1 FROM plan_subscriptions WHERE user_id = ?", user.userId)).toEqual(
      [],
    );
    expect(await rows("SELECT 1 FROM entitlements WHERE user_id = ?", user.userId)).toEqual([]);
    expect(
      await rows(
        "SELECT kind, amount, subscription_id FROM transactions WHERE user_id = ?",
        user.userId,
      ),
    ).toEqual([{ kind: "purchase", amount: "29.999999", subscription_id: null }]);
  });

  it("晚到款：订单已 expired，转账晚于过期 + 容忍期仍入账，时段自 paid_at 起算", async () => {
    const user = newUser();
    const { receipt } = await order(user, PRO);
    clock = "2026-11-17T02:00:00.000Z";
    expect((await maintainCryptoOrders(deps())).expired).toBeGreaterThanOrEqual(1);
    const paidAt = "2026-11-17T01:00:00.000Z";
    expect(await pay(user.wallet, "30", paidAt)).toBe("credited");
    expect(
      await rows("SELECT status, paid_at FROM crypto_orders WHERE order_id = ?", receipt.orderId),
    ).toEqual([{ status: "credited", paid_at: paidAt }]);
    expect(
      await rows(
        "SELECT current_period_start, current_period_end FROM plan_subscriptions WHERE user_id = ?",
        user.userId,
      ),
    ).toEqual([{ current_period_start: paidAt, current_period_end: "2026-12-17T01:00:00.000Z" }]);
    const [event] = await rows<{ event_type: string }>(
      "SELECT event_type FROM provider_events WHERE channel = 'crypto' AND payload_json LIKE ?",
      `%${receipt.orderId}%`,
    );
    expect(event?.event_type).toBe("transfer.credited_late");
  });

  it("无匹配：付款人没单 / 付款人不是用户 → 只记 ignored 事件，不建订单", async () => {
    const user = newUser();
    const hash = nextHash();
    expect(await pay(user.wallet, "30", clock, hash)).toBe("unmatched");
    const stranger = nextHash();
    expect(await pay(wallet(0xdead), "30", clock, stranger)).toBe("unknown_payer");
    expect(
      await rows(
        "SELECT event_id, event_type, outcome FROM provider_events WHERE channel = 'crypto' AND event_id IN (?, ?) ORDER BY event_type",
        hash,
        stranger,
      ),
    ).toEqual([
      { event_id: stranger, event_type: "unknown_payer", outcome: "ignored" },
      { event_id: hash, event_type: "unmatched", outcome: "ignored" },
    ]);
    expect(await rows("SELECT 1 FROM crypto_orders WHERE user_id = ?", user.userId)).toEqual([]);
  });

  it("期内升级：旧档剩余价值按新档日价折天，旧订阅 ended_at = paid_at，权益变 max", async () => {
    const user = newUser();
    await order(user, PRO);
    expect(await pay(user.wallet, "30")).toBe("credited"); // pro：11-17 → 12-17，日价 1
    clock = "2026-11-27T00:00:00.000Z"; // 剩 20 天 = 20 价值
    await order(user, MAX);
    expect(await pay(user.wallet, "90")).toBe("credited"); // max：日价 90 / 30 = 3 → 折 6 天
    const subs = await rows<Record<string, unknown>>(
      "SELECT plan_key, ended_at, current_period_start, current_period_end FROM plan_subscriptions WHERE user_id = ? ORDER BY created_at",
      user.userId,
    );
    expect(subs).toEqual([
      {
        plan_key: "pro",
        ended_at: clock,
        current_period_start: "2026-11-17T00:00:00.000Z",
        current_period_end: "2026-12-17T00:00:00.000Z",
      },
      {
        plan_key: "max",
        ended_at: null,
        current_period_start: clock,
        current_period_end: "2027-01-02T00:00:00.000Z", // 12-27 + 6 天
      },
    ]);
    expect(
      await rows("SELECT plan_key, version FROM entitlements WHERE user_id = ?", user.userId),
    ).toEqual([{ plan_key: "max", version: 2 }]);
    expect(
      await rows(
        "SELECT kind FROM transactions WHERE user_id = ? ORDER BY occurred_at",
        user.userId,
      ),
    ).toEqual([{ kind: "purchase" }, { kind: "upgrade" }]);
  });

  it("同档续期：原行延长，新时段接在当期末之后", async () => {
    const user = newUser();
    await order(user, PRO);
    await pay(user.wallet, "30");
    clock = "2026-12-01T00:00:00.000Z";
    await order(user, PRO);
    expect(await pay(user.wallet, "30")).toBe("credited");
    expect(
      await rows(
        "SELECT current_period_start, current_period_end, access_until FROM plan_subscriptions WHERE user_id = ?",
        user.userId,
      ),
    ).toEqual([
      {
        current_period_start: "2026-12-17T00:00:00.000Z",
        current_period_end: "2027-01-17T00:00:00.000Z",
        access_until: "2027-01-17T00:00:00.000Z",
      },
    ]);
  });
});

describe("cron：过期翻转与 90 天清理", () => {
  it("pending 过期 → expired；expired / canceled 超 90 天删行，已入账的永不删", async () => {
    const user = newUser();
    const credited = await order(user, PRO);
    await pay(user.wallet, "30");
    const canceled = await order(user, PRO);
    const pending = await order(user, PRO);
    clock = "2026-11-17T00:31:00.000Z";
    expect((await maintainCryptoOrders(deps())).expired).toBeGreaterThanOrEqual(1);
    expect(
      await rows("SELECT status FROM crypto_orders WHERE order_id = ?", pending.receipt.orderId),
    ).toEqual([{ status: "expired" }]);

    clock = "2027-02-15T00:20:00.000Z"; // 过期（11-17 00:30）后 90 天未满
    await maintainCryptoOrders(deps());
    expect(await rows("SELECT 1 FROM crypto_orders WHERE user_id = ?", user.userId)).toHaveLength(
      3,
    );
    clock = "2027-02-15T00:31:00.000Z";
    expect((await maintainCryptoOrders(deps())).purged).toBeGreaterThanOrEqual(2);
    const left = await rows<{ order_id: string }>(
      "SELECT order_id FROM crypto_orders WHERE user_id = ?",
      user.userId,
    );
    expect(left.map((row) => row.order_id)).toEqual([credited.receipt.orderId]);
    expect(canceled.receipt.orderId).not.toBe(credited.receipt.orderId);
  });
});

describe("账本轮询断点", () => {
  it("逐页入账、断点推进到末条 time；同一页重读由事件去重", async () => {
    const user = newUser();
    await order(user, PRO);
    const t0 = Date.parse("2026-11-17T00:05:00.000Z");
    const transfer = {
      hash: nextHash(),
      paidAt: new Date(t0).toISOString(),
      from: user.wallet,
      amount: "30",
    };
    const starts: number[] = [];
    const ledger = {
      ...deps(),
      ledgerPage: (startTimeMs: number) => {
        starts.push(startTimeMs);
        return Promise.resolve({ transfers: [transfer], rowCount: 1, lastTimeMs: t0 });
      },
      pageLimit: 500,
    };
    expect(await syncCryptoLedger(ledger, CONFIG)).toMatchObject({ credited: 1 });
    expect(await syncCryptoLedger(ledger, CONFIG)).toMatchObject({ credited: 0, replayed: 1 });
    expect(starts[0]).toBe(Date.parse(clock) - 86_400_000);
    expect(starts[1]).toBe(t0);
    expect(
      await rows(
        "SELECT cursor FROM provider_sync_cursors WHERE source = ?",
        `hl-ledger:testnet:${PAY_TO}`,
      ),
    ).toEqual([{ cursor: String(t0 + 1) }]); // 第二轮整页停在同一毫秒：+1 防原地打转
  });
});
