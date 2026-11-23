import {
  claimStarterAllowance,
  claimStarterDepositBonus,
  createD1AllowanceGrantRepository,
  fetchHlDepositLedger,
  type GrantClaim,
  type StarterAllowanceDeps,
} from "@sigla/billing/server";
import type { StarterGrantReceipt } from "@sigla/bot/server";
import { isUlid } from "@sigla/shared-kernel/server";
import { createD1UserRepository } from "@sigla/users/server";

import type { Env } from "../../bindings";
import { avatarUrlResolver } from "../users/avatarStorage";
import { followCountSource } from "../users/followCounts";

// 起步额度领取（ADR-0239 §7，SIGLA-1947）：`SessionRpc` 的两个方法在这里装配 billing 用例。发放记录在 BILLING_DB；
// 入金加赠的判据读所有者 master（USER_DB）在 HL 的非 funding 账本（网络 = 本 Worker 的 HYPERLIQUID_API_URL）。
// 库 / 配置缺失一律抛错：bot 侧当「这次领不到」，先用每日额度、过会儿再领（不挡对话）。

function grantDeps(env: Env): StarterAllowanceDeps {
  if (!env.BILLING_DB) throw new Error("BILLING_DB_UNAVAILABLE");
  return {
    grants: createD1AllowanceGrantRepository(env.BILLING_DB.withSession("first-primary")),
    now: () => new Date().toISOString(),
  };
}

/** 幂等键即新发那笔的 grant_id（BILLING_DB 约定 ULID）：调用方给的不是 ULID 直接拒。 */
function requireUlid(requestId: string): string {
  if (!isUlid(requestId)) throw new Error("STARTER_REQUEST_ID_INVALID");
  return requestId;
}

export async function claimStarterAllowanceFor(
  env: Env,
  userId: string,
  requestId: string,
  amountOverrideUsd: string | null,
): Promise<StarterGrantReceipt> {
  return receiptOf(
    await claimStarterAllowance(grantDeps(env), userId, requireUlid(requestId), amountOverrideUsd),
  );
}

export async function claimStarterDepositBonusFor(
  env: Env,
  userId: string,
  requestId: string,
  fetcher: typeof fetch = fetch,
): Promise<StarterGrantReceipt | null> {
  const apiUrl = env.HYPERLIQUID_API_URL;
  if (!apiUrl) throw new Error("HYPERLIQUID_API_URL missing");
  if (!env.USER_DB) throw new Error("USER_DB_UNAVAILABLE");
  const users = createD1UserRepository(
    env.USER_DB.withSession("first-primary"),
    avatarUrlResolver(env),
    followCountSource(env),
  );
  const claim = await claimStarterDepositBonus(
    {
      ...grantDeps(env),
      masterAddress: async (userId) => (await users.findUser(userId))?.walletAddress ?? null,
      ledger: (master) => fetchHlDepositLedger(apiUrl, master, fetcher),
    },
    userId,
    requireUlid(requestId),
  );
  return claim === null ? null : receiptOf(claim);
}

function receiptOf({ grant, created }: GrantClaim): StarterGrantReceipt {
  return {
    grantId: grant.grantId,
    kind: grant.kind,
    amountUsd: grant.amountUsd,
    startsAt: grant.startsAt,
    expiresAt: grant.expiresAt,
    created,
  };
}
