import BigNumber from "bignumber.js";

import { liveCapitalCheck } from "../../../domain/calculators/liveStartInputs";
import { runConfigContentKey } from "../../../domain/entities/strategy";
import { newRiskBlockedBy } from "../../../domain/live/delegation";
import type { RunConfig } from "../../../domain/value-objects/runConfig";
import type { LiveStartReason, LiveStartWarning } from "../startLive";
import {
  LiveAccountReadBusyError,
  type LiveAccountState,
  type LiveDeploymentDeps,
  type LivePreflightAccountCache,
  type LiveReadiness,
} from "./liveTrading";

const PREFLIGHT_ACCOUNT_TTL_MS = 10_000;

// 每个所有者 DO 只保留最近一份账户读数。启动取走它，其余规则仍重新判定。
export function createLivePreflightAccountCache(): LivePreflightAccountCache {
  let entry:
    | {
        readonly key: string;
        readonly readAt: number;
        readonly account: LiveAccountState;
      }
    | undefined;
  // 已开始的旧预检不能把后来已经作废的读数放回缓存。
  let invalidatedAt = -Infinity;
  return {
    get(key, now, consume) {
      const cached = entry;
      if (consume) {
        entry = undefined;
        invalidatedAt = now;
      }
      if (cached?.key !== key) return null;
      const age = now - cached.readAt;
      return age >= 0 && age < PREFLIGHT_ACCOUNT_TTL_MS ? cached.account : null;
    },
    clear(readAt) {
      if (entry !== undefined && entry.readAt <= readAt) entry = undefined;
      invalidatedAt = Math.max(invalidatedAt, readAt);
    },
    save(key, readAt, account) {
      if (readAt >= invalidatedAt && (entry === undefined || readAt >= entry.readAt))
        entry = { key, readAt, account };
    },
  };
}

function readinessReasons(state: LiveReadiness, now: number): LiveStartReason[] {
  const reasons: LiveStartReason[] = [];
  if (state.policy.mode !== "auto")
    reasons.push({
      code: "approval_not_auto",
      message: "Set the owner approval mode to auto on your phone first",
    });
  const blockedBy = newRiskBlockedBy(state.delegation, now);
  if (blockedBy === "delegation_inactive")
    reasons.push({
      code: "delegation_inactive",
      message: "Activate or renew the delegation on your phone first",
    });
  // 离到期不到 24 小时：一启动就会被暂停（SIGLA-2050）
  if (blockedBy === "delegation_expiring")
    reasons.push({
      code: "delegation_expiring",
      message: "The delegation expires within 24 hours; renew it on your phone first",
    });
  if (state.masterAddress === null)
    reasons.push({
      code: "master_address_missing",
      message: "The delegation has no master account",
    });
  if (state.policy.killSwitch)
    reasons.push({ code: "kill_switch", message: "Turn off Stop bot trading on your phone first" });
  return reasons;
}

/**
 * Bot 风控与 HL 账户各自读权威源，能判定的原因一次返回；连同读到的状态（读不到为 null）一并交出，开实盘检查拿它出数字
 *（SIGLA-2053）。
 */
export async function livePreflight(
  live: LiveDeploymentDeps,
  config: RunConfig,
  now: () => number,
  scope: {
    readonly versionId: string;
    readonly maxDrawdownPct: string | null;
    readonly starting?: "check" | "write";
  },
): Promise<{
  readonly reasons: LiveStartReason[];
  readonly warnings: LiveStartWarning[];
  /** 委托绑定的主账户：启动后存进部署，每分钟对账拿它直接读 HL（SIGLA-2045）。 */
  readonly masterAddress: string | null;
  readonly readiness: LiveReadiness | null;
  readonly account: LiveAccountState | null;
}> {
  const reasons: LiveStartReason[] = [];
  const warnings: LiveStartWarning[] = [];
  const readiness = await live.gateway.readiness(live.owner).catch(() => null);
  if (readiness === null) {
    reasons.push({ code: "bot_unavailable", message: "Bot is not ready; try again later" });
    return { reasons, warnings, masterAddress: null, readiness, account: null };
  }
  const readAt = now();
  reasons.push(...readinessReasons(readiness, readAt));
  const sameNetwork = readiness.network === live.network;
  if (!sameNetwork)
    reasons.push({
      code: "network_mismatch",
      message: "The Bot delegation network does not match this deployment environment",
    });
  const key = JSON.stringify([
    readiness.masterAddress?.toLowerCase(),
    scope.versionId,
    scope.maxDrawdownPct === null ? null : new BigNumber(scope.maxDrawdownPct).toFixed(),
    runConfigContentKey({
      ...config,
      initialCapital: new BigNumber(config.initialCapital).toFixed(),
    }),
  ]);
  const fresh =
    readiness.masterAddress === null || !sameNetwork
      ? { account: null }
      : await readAccount(live, readiness.masterAddress, config.coin);
  const cached = live.preflightAccounts;
  const fallback =
    scope.starting !== undefined && fresh.reason?.retryAfter !== undefined
      ? (cached?.get(key, now(), scope.starting === "write") ?? null)
      : null;
  if (scope.starting === "write" || fresh.reason?.retryAfter === undefined) cached?.clear(readAt);
  const account = fresh.account ?? fallback;
  if (account === null && fresh.reason !== undefined) reasons.push(fresh.reason);
  const funds = liveCapitalCheck(config.initialCapital, config.leverage, {
    availableUsdc: account?.availableUsdc ?? null,
    maxOrderNotionalUsd: readiness.policy.maxOrderNotionalUsd,
    maxDailyNotionalUsd: readiness.policy.maxDailyNotionalUsd,
  });
  if (funds.orderNotionalExceeded)
    reasons.push({
      code: "order_notional_exceeded",
      message:
        "Initial capital times leverage exceeds the owner order notional limit; raise it on your phone first",
    });
  if (readiness.policy.maxLeverage !== null && config.leverage > readiness.policy.maxLeverage)
    reasons.push({
      code: "leverage_exceeded",
      message: "Leverage exceeds the owner limit; raise it on your phone first",
    });
  if (funds.dailyNotionalLow)
    warnings.push({
      code: "daily_notional_low",
      message:
        "One round trip per day may exceed the daily notional limit; raise it on your phone first",
    });
  if (account !== null) {
    if (account.positions.some((position) => !new BigNumber(position.size).isZero()))
      reasons.push({
        code: "position_exists",
        message: "Close the master account position on this coin first",
      });
    if (account.openOrders.length > 0)
      reasons.push({
        code: "open_orders_exist",
        message: "Cancel the master account open orders on this coin first",
      });
    if (funds.insufficientUsdc)
      reasons.push({
        code: "insufficient_usdc",
        message: "Available USDC is below initial capital; fund the master account first",
      });
  }
  if (scope.starting !== "write" && fresh.account !== null && reasons.length === 0)
    cached?.save(key, readAt, fresh.account);
  return { reasons, warnings, masterAddress: readiness.masterAddress, readiness, account };
}

/** 主账户在该币上的状态；读不到或可用余额不是数，记 `account_unavailable` 并返回 null。 */
async function readAccount(
  live: LiveDeploymentDeps,
  masterAddress: string,
  coin: string,
): Promise<{ readonly account: LiveAccountState | null; readonly reason?: LiveStartReason }> {
  try {
    const account = await live.accounts.read(masterAddress, coin);
    if (new BigNumber(account.availableUsdc).isFinite()) return { account };
    return {
      account: null,
      reason: {
        code: "account_unavailable",
        message: "Available USDC could not be read; try again later",
      },
    };
  } catch (error) {
    if (error instanceof LiveAccountReadBusyError) {
      return {
        account: null,
        reason: {
          code: "account_unavailable",
          message: "The master account read is temporarily rate limited; try again later",
          retryAfter: error.retryAfter,
        },
      };
    }
    return {
      account: null,
      reason: {
        code: "account_unavailable",
        message: "The master account could not be read; try again later",
      },
    };
  }
}
