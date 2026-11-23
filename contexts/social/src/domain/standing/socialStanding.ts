import { groupTrustTierOf, type GroupTrustTier } from "../group/groupTrustTier";
import type { UserId } from "../social.types";

// 社交身份（Social Standing，SIG-23 / SIG-30）：Worker 侧对「这个人在社交面上是谁」的唯一判据。
// HL 成交是三值事实——「未知」（读失败 / 未配置）不是「无」：放权门槛把未知按无成交算（fail closed，
// ADR-0282 §3 / ADR-0252 §4），运营台如实显示未知。见 `contexts/social/CONTEXT.md`「社交身份」。

/** HL 成交事实：有 / 无 / 未知（读失败或 HL 未配置）。 */
export type HlTradingFact = "traded" | "never" | "unknown";

/** 一个用户的社交身份（不含 HL 成交——那条按需另查，`tradingOf`）。 */
export interface SocialStanding {
  readonly userId: UserId;
  /** 注册时刻；无用户行（不存在 / 已注销）= null。 */
  readonly registeredAtMs: number | null;
  /** 当前用户名的取得时刻；没有用户名 = null。 */
  readonly usernameAcquiredAt: string | null;
  /** 此刻是否处于社交撤权中（到期惰性判）。 */
  readonly suspended: boolean;
  /** 撤权到期时刻；null = 无期限或未撤权。 */
  readonly suspendedUntil: string | null;
  /** 是否已同意当前版本社区规则。 */
  readonly termsAccepted: boolean;
  /** 官方账号（`badge = official`）：展示与保护词豁免，不是运营权限。 */
  readonly officialAccount: boolean;
}

/** 领票 / 加入 / 建群时 Worker 算好的成员快照（信任档 24 小时有效，撤权与同意每次覆盖）。 */
export interface GroupMemberSnapshotInput {
  readonly trustTier: GroupTrustTier;
  readonly snapshotAtMs: number;
  readonly suspended: boolean;
  /** 撤权到期时刻（SIGLA-2345）；省略 / null = 无期限。 */
  readonly suspendedUntil?: string | null;
  readonly termsAccepted: boolean;
  /** 运营账号（`badge = official`）：建群时的群名保护词豁免（ADR-0284 §5）。省略 = 不是运营。 */
  readonly operator?: boolean;
}

interface TrustInput {
  readonly registeredAtMs: number | null;
  readonly trading: HlTradingFact;
  readonly nowMs: number;
}

/** 放权用的信任档：成交未知按无成交算（fail closed，ADR-0282 §3）。 */
export function gateTrustTier(input: TrustInput): GroupTrustTier {
  return groupTrustTierOf({
    registeredAtMs: input.registeredAtMs,
    hasTraded: input.trading === "traded",
    nowMs: input.nowMs,
  });
}

/** 观测用的信任档（运营台）：成交未知时不猜，如实返回 `"unknown"`。 */
export function observedTrustTier(input: TrustInput): GroupTrustTier | "unknown" {
  return input.trading === "unknown" ? "unknown" : gateTrustTier(input);
}

/** 社交身份 + 成交事实 → 群成员快照。`operator` 沿用现状语义：官方账号（badge），不是运营人员目录。 */
export function memberSnapshotFrom(
  standing: SocialStanding,
  trading: HlTradingFact,
  nowMs: number,
): GroupMemberSnapshotInput {
  return {
    trustTier: gateTrustTier({ registeredAtMs: standing.registeredAtMs, trading, nowMs }),
    snapshotAtMs: nowMs,
    suspended: standing.suspended,
    suspendedUntil: standing.suspendedUntil,
    termsAccepted: standing.termsAccepted,
    operator: standing.officialAccount,
  };
}
