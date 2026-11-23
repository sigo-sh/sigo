/// <reference types="@cloudflare/vitest-pool-workers/types" />
// BILLING_DB 0001 / 0003 / 0004 / 0005 / 0007 的约束级测试（SIGLA-1923「不变量清单」）：每条不变量一组「合规写入通过 + 违规写入被库拒绝」，
// 跑在真 D1（外键、部分唯一索引、触发器）上。
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";

import { FREE_PLAN_KEY } from "@sigla/billing/server";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- Cloudflare 测试 binding 的纯类型扩展，不生成运行时 namespace
  namespace Cloudflare {
    interface Env {
      BILLING_TEST_MIGRATIONS: D1Migration[];
    }
  }
}

const AT = "2026-11-03T00:00:00.000Z";
const LATER = "2026-12-03T00:00:00.000Z";
const PAY_TO = `0x${"a".repeat(40)}`;
const PAY_FROM = `0x${"b".repeat(40)}`;
const db = () => env.BILLING_DB;
let nextId = 0;
const id = (prefix: string) => `${prefix}-${String(++nextId).padStart(4, "0")}`;

async function run(sql: string, ...values: unknown[]) {
  return db()
    .prepare(sql)
    .bind(...values)
    .run();
}

async function insertPrice(
  channel: "stripe" | "apple" | "crypto",
  providerMode: "live" | "sandbox" = "live",
  planKey = "pro",
): Promise<string> {
  const priceId = id("price");
  await run(
    "INSERT INTO prices (price_id, plan_key, channel, provider_ref, interval, interval_count, amount, currency, provider_mode, created_at) VALUES (?, ?, ?, ?, 'month', 1, '9.99', ?, ?, ?)",
    priceId,
    planKey,
    channel,
    channel === "crypto" ? null : id(`${channel}-product`),
    channel === "crypto" ? "USDC" : "USD",
    providerMode,
    AT,
  );
  return priceId;
}

interface SubscriptionInput {
  readonly userId: string;
  readonly priceId: string;
  readonly channel: "stripe" | "apple" | "crypto";
  readonly providerRef?: string | null;
  readonly providerMode?: "live" | "sandbox";
  readonly status?: string;
  readonly planKey?: string;
  readonly periodStart?: string;
  readonly periodEnd?: string;
  readonly revokedAt?: string | null;
  readonly autoRenew?: 0 | 1;
}

function insertSubscription(input: SubscriptionInput) {
  const subscriptionId = id("sub");
  return {
    subscriptionId,
    result: run(
      "INSERT INTO plan_subscriptions (subscription_id, user_id, plan_key, price_id, channel, provider_ref, provider_mode, status, auto_renew, current_period_start, current_period_end, access_until, revoked_at, source_updated_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      subscriptionId,
      input.userId,
      input.planKey ?? "pro",
      input.priceId,
      input.channel,
      input.providerRef === undefined
        ? input.channel === "crypto"
          ? null
          : id("ref")
        : input.providerRef,
      input.providerMode ?? "live",
      input.status ?? "active",
      input.autoRenew ?? (input.channel === "crypto" ? 0 : 1),
      input.periodStart ?? AT,
      input.periodEnd ?? LATER,
      input.periodEnd ?? LATER,
      input.revokedAt ?? null,
      AT,
      AT,
      AT,
    ),
  };
}

function insertTransaction(
  channel: string,
  providerTxnRef: string | null,
  kind = "purchase",
  amount = "9.99",
) {
  return run(
    "INSERT INTO transactions (transaction_id, user_id, channel, provider_txn_ref, kind, amount, currency, occurred_at, recorded_at) VALUES (?, 'u', ?, ?, ?, ?, 'USD', ?, ?)",
    id("txn"),
    channel,
    providerTxnRef,
    kind,
    amount,
    AT,
    AT,
  );
}

function insertCryptoOrder(
  priceId: string,
  expectedAmount: string,
  status = "pending",
  timing: { readonly createdAt: string; readonly expiresAt: string } = {
    createdAt: AT,
    expiresAt: "2026-11-03T00:30:00.000Z",
  },
  owner: {
    readonly userId?: string;
    readonly network?: string;
    readonly operationId?: string;
  } = {},
) {
  const orderId = id("order");
  return run(
    "INSERT INTO crypto_orders (order_id, user_id, operation_id, price_id, network, asset, pay_from_address, pay_to_address, expected_amount, status, created_at, expires_at) VALUES (?, ?, ?, ?, ?, 'USDC', ?, ?, ?, ?, ?, ?)",
    orderId,
    owner.userId ?? "u",
    owner.operationId ?? orderId.padEnd(26, "0"),
    priceId,
    owner.network ?? "testnet",
    PAY_FROM,
    PAY_TO,
    expectedAmount,
    status,
    timing.createdAt,
    timing.expiresAt,
  );
}

beforeAll(async () => {
  await applyD1Migrations(db(), env.BILLING_TEST_MIGRATIONS);
});

describe("目录种子：rank 唯一、free 存在且覆盖全部权益键", () => {
  it("free 档存在，且对每个权益键都有一行额度", async () => {
    const { results } = await db()
      .prepare(
        "SELECT f.feature_key FROM features f LEFT JOIN plan_features pf ON pf.feature_key = f.feature_key AND pf.plan_key = ? WHERE pf.plan_key IS NULL",
      )
      .bind(FREE_PLAN_KEY)
      .all();
    expect(results).toEqual([]);
    const free = await db()
      .prepare("SELECT rank, grace_days FROM plans WHERE plan_key = ?")
      .bind(FREE_PLAN_KEY)
      .first();
    expect(free).toEqual({ rank: 0, grace_days: 0 });
  });

  it("free 的额度等于现有代码常量（Routine 20 / 检索 30 / 推送 30 / 回测 100 / 部署 10 / 群 1 / 频道关 / 平台额度 $0.10 / 不开高档模型 / 开云电脑）", async () => {
    const { results } = await db()
      .prepare(
        "SELECT feature_key, value FROM plan_features WHERE plan_key = 'free' ORDER BY feature_key",
      )
      .all<{ feature_key: string; value: number }>();
    expect(Object.fromEntries(results.map((row) => [row.feature_key, row.value]))).toEqual({
      "bot.computer": 1,
      "bot.custom_mcp_servers.max": 1,
      "bot.hosted_premium_model": 0,
      "bot.platform_allowance_daily": 100000,
      "bot.push_per_day": 30,
      "bot.routines.max": 20,
      "bot.search_per_day": 30,
      "social.channels.enabled": 0,
      "social.groups_owned.max": 1,
      "strategy.backtests_per_day": 100,
      "strategy.deployments.max": 10,
    });
  });

  it("0003 / 0004 托管权益：平台额度是 bot 执行的 limit、高档模型是 bot 执行的 flag（只能 0 / 1）", async () => {
    const { results } = await db()
      .prepare(
        "SELECT feature_key, kind, enforced_by FROM features WHERE feature_key IN ('bot.platform_allowance_daily', 'bot.hosted_premium_model') ORDER BY feature_key",
      )
      .all();
    expect(results).toEqual([
      { feature_key: "bot.hosted_premium_model", kind: "flag", enforced_by: "bot" },
      { feature_key: "bot.platform_allowance_daily", kind: "limit", enforced_by: "bot" },
    ]);
    expect(
      await db()
        .prepare("SELECT feature_key FROM features WHERE feature_key = 'bot.model_allowance_daily'")
        .first(),
    ).toBeNull();
    await expect(
      run(
        "INSERT INTO plan_features (plan_key, feature_key, value) VALUES ('pro', 'bot.hosted_premium_model', 2)",
      ),
    ).rejects.toThrow(/flag value must be 0 or 1/);
  });

  it("0005 云电脑权益：bot 执行的 flag（只能 0 / 1），三档都开", async () => {
    const { results } = await db()
      .prepare(
        "SELECT plan_key, value FROM plan_features WHERE feature_key = 'bot.computer' ORDER BY plan_key",
      )
      .all();
    expect(results).toEqual([
      { plan_key: "free", value: 1 },
      { plan_key: "max", value: 1 },
      { plan_key: "pro", value: 1 },
    ]);
    expect(
      await db()
        .prepare("SELECT kind, enforced_by FROM features WHERE feature_key = 'bot.computer'")
        .first(),
    ).toEqual({ kind: "flag", enforced_by: "bot" });
    await expect(
      run(
        "UPDATE plan_features SET value = 2 WHERE plan_key = 'pro' AND feature_key = 'bot.computer'",
      ),
    ).rejects.toThrow(/flag value must be 0 or 1/);
  });

  it("两个档位不能同 rank；档位键只能是小写字母与下划线", async () => {
    await expect(
      run(
        "INSERT INTO plans (plan_key, name, rank, created_at) VALUES ('team', 'Team', 10, ?)",
        AT,
      ),
    ).rejects.toThrow(/UNIQUE/);
    await expect(
      run(
        "INSERT INTO plans (plan_key, name, rank, created_at) VALUES ('Team', 'Team', 30, ?)",
        AT,
      ),
    ).rejects.toThrow(/CHECK/);
    await run(
      "INSERT INTO plans (plan_key, name, rank, created_at) VALUES ('team', 'Team', 30, ?)",
      AT,
    );
  });

  it("flag 权益只能取 0 / 1，limit 可以是 NULL（不限）", async () => {
    await run(
      "INSERT INTO plan_features (plan_key, feature_key, value) VALUES ('team', 'bot.routines.max', NULL)",
    );
    await expect(
      run(
        "INSERT INTO plan_features (plan_key, feature_key, value) VALUES ('team', 'social.channels.enabled', 2)",
      ),
    ).rejects.toThrow(/flag value/);
    await expect(
      run(
        "INSERT INTO plan_features (plan_key, feature_key, value) VALUES ('team', 'social.channels.enabled', NULL)",
      ),
    ).rejects.toThrow(/flag value/);
  });
});

describe("每用户至多一行权益", () => {
  it("同一用户第二行权益被主键拒绝", async () => {
    const insert = () =>
      run(
        "INSERT INTO entitlements (user_id, plan_key, source, source_id, access_until, version, computed_at) VALUES ('ent-user', 'pro', 'subscription', 's', ?, 1, ?)",
        LATER,
        AT,
      );
    await insert();
    await expect(insert()).rejects.toThrow(/UNIQUE|PRIMARY/);
  });

  it("version 必须为正、档位必须在目录里", async () => {
    await expect(
      run(
        "INSERT INTO entitlements (user_id, plan_key, source, source_id, version, computed_at) VALUES ('ent-2', 'pro', 'grant', 'g', 0, ?)",
        AT,
      ),
    ).rejects.toThrow(/CHECK/);
    await expect(
      run(
        "INSERT INTO entitlements (user_id, plan_key, source, source_id, version, computed_at) VALUES ('ent-3', 'gold', 'grant', 'g', 1, ?)",
        AT,
      ),
    ).rejects.toThrow(/FOREIGN KEY/);
  });
});

describe("Apple originalTransactionId 只绑一个用户", () => {
  it("同一通道凭证（同 provider_mode）第二次绑定被拒；sandbox 与 live 互不冲突", async () => {
    const live = await insertPrice("apple", "live");
    const sandbox = await insertPrice("apple", "sandbox");
    await insertSubscription({
      userId: "alice",
      priceId: live,
      channel: "apple",
      providerRef: "otx-1",
    }).result;
    await expect(
      insertSubscription({ userId: "bob", priceId: live, channel: "apple", providerRef: "otx-1" })
        .result,
    ).rejects.toThrow(/UNIQUE/);
    await insertSubscription({
      userId: "bob",
      priceId: sandbox,
      channel: "apple",
      providerRef: "otx-1",
      providerMode: "sandbox",
    }).result;
  });

  it("法币订阅必须有通道凭证，加密订阅不能有", async () => {
    const apple = await insertPrice("apple");
    const crypto = await insertPrice("crypto");
    await expect(
      insertSubscription({ userId: "carol", priceId: apple, channel: "apple", providerRef: null })
        .result,
    ).rejects.toThrow(/CHECK/);
    await expect(
      insertSubscription({ userId: "carol", priceId: crypto, channel: "crypto", providerRef: "x" })
        .result,
    ).rejects.toThrow(/CHECK/);
  });

  it("订阅的档位 / 通道 / 模式必须与所引价格一致", async () => {
    const proApple = await insertPrice("apple", "live", "pro");
    await expect(
      insertSubscription({ userId: "dave", priceId: proApple, channel: "apple", planKey: "max" })
        .result,
    ).rejects.toThrow(/FOREIGN KEY/);
    await expect(
      insertSubscription({ userId: "dave", priceId: proApple, channel: "stripe" }).result,
    ).rejects.toThrow(/FOREIGN KEY/);
    await expect(
      insertSubscription({
        userId: "dave",
        priceId: proApple,
        channel: "apple",
        providerMode: "sandbox",
      }).result,
    ).rejects.toThrow(/FOREIGN KEY/);
  });
});

describe("加密预付每用户每 provider_mode 一条未过期订阅", () => {
  it("未过期时第二条被拒；旧的过期后可以再买；另一模式互不影响", async () => {
    const live = await insertPrice("crypto", "live");
    const sandbox = await insertPrice("crypto", "sandbox");
    const first = insertSubscription({ userId: "erin", priceId: live, channel: "crypto" });
    await first.result;
    await expect(
      insertSubscription({ userId: "erin", priceId: live, channel: "crypto" }).result,
    ).rejects.toThrow(/UNIQUE/);
    await insertSubscription({
      userId: "erin",
      priceId: sandbox,
      channel: "crypto",
      providerMode: "sandbox",
    }).result;

    await run(
      "UPDATE plan_subscriptions SET status = 'expired', ended_at = ? WHERE subscription_id = ?",
      LATER,
      first.subscriptionId,
    );
    await insertSubscription({ userId: "erin", priceId: live, channel: "crypto" }).result;
  });

  it("被撤销或已结束（注销）的加密订阅不再占名额", async () => {
    const live = await insertPrice("crypto", "live");
    const revoked = insertSubscription({ userId: "ivy", priceId: live, channel: "crypto" });
    await revoked.result;
    await run(
      "UPDATE plan_subscriptions SET status = 'revoked', revoked_at = ? WHERE subscription_id = ?",
      LATER,
      revoked.subscriptionId,
    );
    const ended = insertSubscription({ userId: "ivy", priceId: live, channel: "crypto" });
    await ended.result;
    await run(
      "UPDATE plan_subscriptions SET ended_at = ? WHERE subscription_id = ?",
      LATER,
      ended.subscriptionId,
    );
    await insertSubscription({ userId: "ivy", priceId: live, channel: "crypto" }).result;
  });

  it("加密预付不能自动续费", async () => {
    const crypto = await insertPrice("crypto");
    await expect(
      insertSubscription({ userId: "frank", priceId: crypto, channel: "crypto", autoRenew: 1 })
        .result,
    ).rejects.toThrow(/CHECK/);
  });
});

describe("同一通道凭证只入账一次", () => {
  it("同通道同凭证第二笔被拒；不同通道同字面凭证不冲突", async () => {
    await insertTransaction("stripe", "in_1");
    await expect(insertTransaction("stripe", "in_1")).rejects.toThrow(/UNIQUE/);
    await insertTransaction("apple", "in_1");
  });

  it("退款 / 拒付恒为负、其余恒非负；通道入账必须带凭证", async () => {
    await insertTransaction("stripe", "ch_refund_1", "refund", "-9.99");
    await expect(insertTransaction("stripe", "ch_refund_2", "refund", "9.99")).rejects.toThrow(
      /CHECK/,
    );
    await expect(insertTransaction("stripe", "in_neg", "purchase", "-1")).rejects.toThrow(/CHECK/);
    await expect(insertTransaction("stripe", "in_bad", "purchase", "1.2.3")).rejects.toThrow(
      /CHECK/,
    );
    await expect(insertTransaction("stripe", null)).rejects.toThrow(/CHECK/);
    await insertTransaction("manual", null, "comp", "0");
  });
});

describe("同一通道事件只处理一次", () => {
  it("同通道同 event_id 第二次写入被主键拒绝（处理器据此判重放、直接 200）", async () => {
    const insert = (channel: string) =>
      run(
        "INSERT INTO provider_events (channel, event_id, event_type, payload_json, received_at) VALUES (?, 'evt_1', 'invoice.paid', '{}', ?)",
        channel,
        AT,
      );
    await insert("stripe");
    await expect(insert("stripe")).rejects.toThrow(/UNIQUE|PRIMARY/);
    await insert("apple");
  });

  it("处理时刻与结果同生同死，错误只在 failed 上出现", async () => {
    await expect(
      run(
        "INSERT INTO provider_events (channel, event_id, event_type, payload_json, received_at, processed_at) VALUES ('manual', 'evt_2', 'deactivate', '{}', ?, ?)",
        AT,
        AT,
      ),
    ).rejects.toThrow(/CHECK/);
    await expect(
      run(
        "INSERT INTO provider_events (channel, event_id, event_type, payload_json, received_at, processed_at, outcome, error) VALUES ('manual', 'evt_3', 'deactivate', '{}', ?, ?, 'applied', 'boom')",
        AT,
        AT,
      ),
    ).rejects.toThrow(/CHECK/);
  });
});

describe("加密订单：每用户每网络一张 pending 单、幂等键每用户唯一（0007）", () => {
  it("同用户同网络第二张 pending 被拒；另一网络 / 另一用户可并存；离开 pending 后释放", async () => {
    const price = await insertPrice("crypto");
    const user = { userId: "u-pending" };
    await insertCryptoOrder(price, "29", "pending", undefined, user);
    await expect(insertCryptoOrder(price, "29", "pending", undefined, user)).rejects.toThrow(
      /UNIQUE/,
    );
    await insertCryptoOrder(price, "29", "pending", undefined, { ...user, network: "mainnet" });
    await insertCryptoOrder(price, "29", "pending", undefined, { userId: "u-pending-2" });

    await run(
      "UPDATE crypto_orders SET status = 'canceled' WHERE user_id = ? AND network = 'testnet'",
      user.userId,
    );
    await insertCryptoOrder(price, "29", "pending", undefined, user);
  });

  it("同用户同 operation_id 第二行被拒（重放读首次那行）；不同用户同键互不冲突；键必须 26 位", async () => {
    const price = await insertPrice("crypto");
    const operationId = "01JZ0000000000000000000OPS";
    await insertCryptoOrder(price, "29", "canceled", undefined, { userId: "u-op", operationId });
    await expect(
      insertCryptoOrder(price, "29", "canceled", undefined, { userId: "u-op", operationId }),
    ).rejects.toThrow(/UNIQUE/);
    await insertCryptoOrder(price, "29", "canceled", undefined, { userId: "u-op-2", operationId });
    await expect(
      insertCryptoOrder(price, "29", "canceled", undefined, { userId: "u-op", operationId: "x" }),
    ).rejects.toThrow(/CHECK/);
  });

  it("到账三元组与入账两列跟随状态，不能写出矛盾行", async () => {
    const price = await insertPrice("crypto");
    await expect(insertCryptoOrder(price, "29.000001", "paid")).rejects.toThrow(/CHECK/);
    await expect(insertCryptoOrder(price, "29.000002", "credited")).rejects.toThrow(/CHECK/);
  });

  it("地址必须小写 hex", async () => {
    const price = await insertPrice("crypto");
    await expect(
      run(
        "INSERT INTO crypto_orders (order_id, user_id, operation_id, price_id, network, asset, pay_from_address, pay_to_address, expected_amount, status, created_at, expires_at) VALUES (?, 'u-hex', '01JZ0000000000000000000HEX', ?, 'testnet', 'USDC', ?, ?, '1', 'pending', ?, ?)",
        id("order"),
        price,
        `0x${"B".repeat(40)}`,
        PAY_TO,
        AT,
        LATER,
      ),
    ).rejects.toThrow(/CHECK/);
  });
});

describe("时段与过期 CHECK", () => {
  it("订阅当期末必须晚于期初", async () => {
    const stripe = await insertPrice("stripe");
    await expect(
      insertSubscription({
        userId: "gina",
        priceId: stripe,
        channel: "stripe",
        periodStart: LATER,
        periodEnd: AT,
      }).result,
    ).rejects.toThrow(/CHECK/);
  });

  it("订单过期时刻必须晚于创建时刻", async () => {
    const price = await insertPrice("crypto");
    await expect(
      insertCryptoOrder(price, "29.000003", "pending", { createdAt: AT, expiresAt: AT }),
    ).rejects.toThrow(/CHECK/);
  });

  it("revoked 状态与 revoked_at 必须一致", async () => {
    const stripe = await insertPrice("stripe");
    await expect(
      insertSubscription({ userId: "hank", priceId: stripe, channel: "stripe", status: "revoked" })
        .result,
    ).rejects.toThrow(/CHECK/);
    await expect(
      insertSubscription({ userId: "hank", priceId: stripe, channel: "stripe", revokedAt: AT })
        .result,
    ).rejects.toThrow(/CHECK/);
    await insertSubscription({
      userId: "hank",
      priceId: stripe,
      channel: "stripe",
      status: "revoked",
      revokedAt: AT,
    }).result;
  });

  it("授予的结束时刻必须晚于开始，理由不超过 200 字", async () => {
    const insertGrant = (endsAt: string | null, reason: string) =>
      run(
        "INSERT INTO entitlement_grants (grant_id, user_id, plan_key, starts_at, ends_at, reason, granted_by, created_at) VALUES (?, 'u', 'pro', ?, ?, ?, 'ops', ?)",
        id("grant"),
        AT,
        endsAt,
        reason,
        AT,
      );
    await insertGrant(null, "beta");
    await expect(insertGrant(AT, "beta")).rejects.toThrow(/CHECK/);
    await expect(insertGrant(LATER, "x".repeat(201))).rejects.toThrow(/CHECK/);
  });
});
