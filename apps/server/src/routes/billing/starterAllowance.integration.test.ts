/// <reference types="@cloudflare/vitest-pool-workers/types" />
// 起步额度领取（SIGLA-1947，ADR-0239 §7）跑在真 D1（BILLING_DB 部分唯一索引 + USER_DB 取 master）上；HL `/info` 用假 fetcher。
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { newUlid } from "@sigla/shared-kernel/server";

import { claimStarterAllowanceFor, claimStarterDepositBonusFor } from "./starterAllowance";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- Cloudflare 测试 binding 的纯类型扩展，不生成运行时 namespace
  namespace Cloudflare {
    interface Env {
      BILLING_TEST_MIGRATIONS: D1Migration[];
      USER_TEST_MIGRATIONS: D1Migration[];
    }
  }
}

const ALICE = { userId: "a1a1a1a1-0000-4000-8000-000000000001", master: "0x" + "a1".repeat(20) };
const BOB = { userId: "b2b2b2b2-0000-4000-8000-000000000002", master: "0x" + "b2".repeat(20) };

/** 假 HL：按 master 回一份 `userNonFundingLedgerUpdates`；记下每次请求体。 */
function fakeHl(ledgers: Record<string, unknown[]>) {
  const requests: unknown[] = [];
  const fetcher = (async (_url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { user: string };
    requests.push(body);
    return Response.json(ledgers[body.user] ?? []);
  }) as typeof fetch;
  return { fetcher, requests };
}

/** 一笔别人转入（spike raw：testnet internalTransfer 形状）。 */
function inbound(master: string) {
  return {
    time: 1780048233390,
    hash: "0xae2a",
    delta: {
      type: "internalTransfer",
      usdc: "1000.0",
      user: "0xe973105a27e17350500926ae664dfcfe6006d924",
      destination: master,
      fee: "1.0",
    },
  };
}

async function grantRows(userId: string) {
  return (
    await env.BILLING_DB.prepare(
      "SELECT kind, amount_usd, expires_at FROM allowance_grants WHERE user_id = ? ORDER BY kind",
    )
      .bind(userId)
      .all<{ kind: string; amount_usd: string; expires_at: string }>()
  ).results;
}

beforeAll(async () => {
  await applyD1Migrations(env.BILLING_DB, env.BILLING_TEST_MIGRATIONS);
  await applyD1Migrations(env.USER_DB, env.USER_TEST_MIGRATIONS);
  // 资料读面的关注计数在 SOCIAL_DB（SIGLA-1933）。
  await applyD1Migrations(env.SOCIAL_DB, env.SOCIAL_TEST_MIGRATIONS);
});

beforeEach(async () => {
  await env.BILLING_DB.prepare("DELETE FROM allowance_grants").run();
  await env.USER_DB.prepare("DELETE FROM users").run();
  for (const user of [ALICE, BOB]) {
    await env.USER_DB.prepare(
      "INSERT INTO users (user_id, wallet_address, created_at, updated_at) VALUES (?, ?, ?, ?)",
    )
      .bind(user.userId, user.master, "2026-10-01T00:00:00.000Z", "2026-10-01T00:00:00.000Z")
      .run();
  }
});

describe("claimStarterAllowance：每个 user_id 终身一次", () => {
  it("回执丢了带同一幂等键重试 → 仍是发给这次请求的那笔（created = true）；别的请求再领 → 原记录、created = false", async () => {
    const requestId = newUlid();
    const first = await claimStarterAllowanceFor(env, ALICE.userId, requestId, null);
    expect(first).toMatchObject({ grantId: requestId, created: true });
    expect(await claimStarterAllowanceFor(env, ALICE.userId, requestId, null)).toEqual(first);
    expect(await claimStarterAllowanceFor(env, ALICE.userId, newUlid(), null)).toEqual({
      ...first,
      created: false,
    });
    await expect(claimStarterAllowanceFor(env, BOB.userId, "not-a-ulid", null)).rejects.toThrow(
      /REQUEST_ID/,
    );
  });

  it("同一用户多次领取只建一行、每次回原记录；不同用户各自一行", async () => {
    const first = await claimStarterAllowanceFor(env, ALICE.userId, newUlid(), null);
    expect(first).toMatchObject({ kind: "starter", amountUsd: "0.5", created: true });
    expect(Date.parse(first.expiresAt) - Date.parse(first.startsAt)).toBe(7 * 86_400_000);

    const again = await claimStarterAllowanceFor(env, ALICE.userId, newUlid(), "0.8");
    expect(again).toEqual({ ...first, created: false });
    // 并发两次也只落一行
    await Promise.all([
      claimStarterAllowanceFor(env, ALICE.userId, newUlid(), null),
      claimStarterAllowanceFor(env, ALICE.userId, newUlid(), null),
    ]);
    expect(await grantRows(ALICE.userId)).toHaveLength(1);

    const bob = await claimStarterAllowanceFor(env, BOB.userId, newUlid(), "0.8");
    expect(bob).toMatchObject({ amountUsd: "0.8", created: true });
    expect(bob.grantId).not.toBe(first.grantId);
    expect(await grantRows(BOB.userId)).toHaveLength(1);
  });

  it("金额覆盖超出 $1 上限 → 回落缺省 $0.5", async () => {
    expect((await claimStarterAllowanceFor(env, ALICE.userId, newUlid(), "5")).amountUsd).toBe(
      "0.5",
    );
  });

  it("库约束：同一用户第二行 starter 被部分唯一索引拒绝；金额须为正十进制", async () => {
    await claimStarterAllowanceFor(env, ALICE.userId, newUlid(), null);
    const insert = (grantId: string, kind: string, amount: string) =>
      env.BILLING_DB.prepare(
        "INSERT INTO allowance_grants (grant_id, user_id, kind, amount_usd, currency, starts_at, expires_at, created_at) VALUES (?, ?, ?, ?, 'USD', 'a', 'b', 'a')",
      )
        .bind(grantId, ALICE.userId, kind, amount)
        .run();
    await expect(insert("01JC00000000000000000000A1", "starter", "0.5")).rejects.toThrow(/UNIQUE/);
    await expect(insert("01JC00000000000000000000A2", "promo_x", "0")).rejects.toThrow(/CHECK/);
    await expect(insert("01JC00000000000000000000A3", "promo_x", "1e3")).rejects.toThrow(/CHECK/);
    // 新运营 kind 不受终身一次约束（表结构不变即可发）
    await insert("01JC00000000000000000000A4", "promo_x", "0.2");
    await insert("01JC00000000000000000000A5", "promo_x", "0.2");
  });
});

describe("claimStarterDepositBonus：7 天窗口内入金补发等额加赠", () => {
  it("未入金 → null 不落行；入金后再领 → 一行 starter_deposit_bonus（到期 = starter 的）；重复领回原记录", async () => {
    const starter = await claimStarterAllowanceFor(env, ALICE.userId, newUlid(), null);
    const empty = fakeHl({});
    expect(await claimStarterDepositBonusFor(env, ALICE.userId, newUlid(), empty.fetcher)).toBe(
      null,
    );
    expect(empty.requests).toEqual([
      { type: "userNonFundingLedgerUpdates", user: ALICE.master, startTime: 0 },
    ]);
    expect((await grantRows(ALICE.userId)).map((row) => row.kind)).toEqual(["starter"]);

    const funded = fakeHl({ [ALICE.master]: [inbound(ALICE.master)] });
    const bonus = await claimStarterDepositBonusFor(env, ALICE.userId, newUlid(), funded.fetcher);
    expect(bonus).toMatchObject({
      kind: "starter_deposit_bonus",
      amountUsd: starter.amountUsd,
      expiresAt: starter.expiresAt,
      created: true,
    });

    const again = await claimStarterDepositBonusFor(env, ALICE.userId, newUlid(), funded.fetcher);
    expect(again).toEqual({ ...bonus, created: false });
    expect(
      await claimStarterDepositBonusFor(env, ALICE.userId, bonus!.grantId, funded.fetcher),
    ).toEqual(bonus);
    expect(funded.requests).toHaveLength(1);
    expect(await grantRows(ALICE.userId)).toEqual([
      { kind: "starter", amount_usd: "0.5", expires_at: starter.expiresAt },
      { kind: "starter_deposit_bonus", amount_usd: "0.5", expires_at: starter.expiresAt },
    ]);
  });

  it("窗口过期后入金 → 不发、不落行、不查 HL", async () => {
    await env.BILLING_DB.prepare(
      "INSERT INTO allowance_grants (grant_id, user_id, kind, amount_usd, currency, starts_at, expires_at, created_at) VALUES ('01JC00000000000000000000B1', ?, 'starter', '0.5', 'USD', '2026-10-01T00:00:00.000Z', '2026-10-08T00:00:00.000Z', '2026-10-01T00:00:00.000Z')",
    )
      .bind(BOB.userId)
      .run();
    const funded = fakeHl({ [BOB.master]: [inbound(BOB.master)] });
    expect(await claimStarterDepositBonusFor(env, BOB.userId, newUlid(), funded.fetcher)).toBe(
      null,
    );
    expect(funded.requests).toEqual([]);
    expect((await grantRows(BOB.userId)).map((row) => row.kind)).toEqual(["starter"]);
  });

  it("还没领基础起步额度 → null；HL 读失败 → 抛错（当这次判不了）", async () => {
    const funded = fakeHl({ [ALICE.master]: [inbound(ALICE.master)] });
    expect(await claimStarterDepositBonusFor(env, ALICE.userId, newUlid(), funded.fetcher)).toBe(
      null,
    );
    await claimStarterAllowanceFor(env, ALICE.userId, newUlid(), null);
    const down = (async () => new Response("busy", { status: 429 })) as unknown as typeof fetch;
    await expect(claimStarterDepositBonusFor(env, ALICE.userId, newUlid(), down)).rejects.toThrow(
      /429/,
    );
    expect((await grantRows(ALICE.userId)).map((row) => row.kind)).toEqual(["starter"]);
  });
});
