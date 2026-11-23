import {
  hasHlDeposit,
  newStarterDepositBonusGrant,
  newStarterGrant,
  starterAllowanceAmount,
  type LedgerTransfer,
} from "../domain/allowanceGrant";
import type { AllowanceGrantRepository, GrantClaim } from "../domain/allowanceGrantRepository";

// 起步额度领取（ADR-0239 §7）：所有者 DO 经 service binding RPC 调到 apps/server，这里 insert-if-absent 后回原记录（幂等）。
// 发放记录在 BILLING_DB 而不在 DO：硬删会清空 DO，记录若在 DO，删光数据就能重领。

export interface StarterAllowanceDeps {
  readonly grants: AllowanceGrantRepository;
  readonly now: () => string;
}

export interface StarterDepositBonusDeps extends StarterAllowanceDeps {
  /** 所有者的 master 地址（USER_DB `users.wallet_address`）；用户不存在 / 已注销 → null。 */
  readonly masterAddress: (userId: string) => Promise<string | null>;
  /** master 的 HL 非 funding 账本首页；网络跟部署环境走。读失败抛错。 */
  readonly ledger: (master: string) => Promise<readonly LedgerTransfer[]>;
}

/**
 * 领基础起步额度：每个 `user_id` 终身一次，已领回原记录（到期时刻不变）。`requestId` 是调用方（所有者 DO）的幂等键、即新发那笔的
 * 发放 id：回执丢了带同一个 id 重试，`created` 仍为 true；别的请求领过的原记录 `created` = false。金额覆盖只在首次领取时生效。
 */
export async function claimStarterAllowance(
  deps: StarterAllowanceDeps,
  userId: string,
  requestId: string,
  amountOverrideUsd: string | null,
): Promise<GrantClaim> {
  const existing = await deps.grants.find(userId, "starter");
  if (existing !== null) return { grant: existing, created: existing.grantId === requestId };
  return deps.grants.insertIfAbsent(
    newStarterGrant({
      grantId: requestId,
      userId,
      amountUsd: starterAllowanceAmount(amountOverrideUsd),
      now: deps.now(),
    }),
  );
}

/**
 * 领入金加赠（SIGLA-1943 裁决）：已领回原记录；还没领基础起步额度、窗口已过、master 未入金 → null 且不落行
 *（判「否」只是这次没资格，之后入金还能再领）。HL 读失败照常抛，由调用方当这次判不了。
 */
export async function claimStarterDepositBonus(
  deps: StarterDepositBonusDeps,
  userId: string,
  requestId: string,
): Promise<GrantClaim | null> {
  const existing = await deps.grants.find(userId, "starter_deposit_bonus");
  if (existing !== null) return { grant: existing, created: existing.grantId === requestId };
  const starter = await deps.grants.find(userId, "starter");
  if (starter === null || Date.parse(deps.now()) >= Date.parse(starter.expiresAt)) return null;
  const master = await deps.masterAddress(userId);
  if (master === null || !hasHlDeposit(master, await deps.ledger(master))) return null;
  // 判定那一段有 await：按判定后的时刻建行，过窗即不发。
  const bonus = newStarterDepositBonusGrant(starter, { grantId: requestId, now: deps.now() });
  return bonus === null ? null : deps.grants.insertIfAbsent(bonus);
}
