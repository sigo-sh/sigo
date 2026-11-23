// 消息请求的防垃圾规则（ADR-0252 §3 / §4，SIGLA-2138）：发请求门槛、日额度、待处理上限与「可能是垃圾」分格。
// 纯函数，事实由服务端读齐（用户名年龄 / 账户年龄来自 USER_DB，成交来自 HL，举报数来自 SOCIAL_DB）：
// 判定在服务端（切入点 1），客户端只按结果提示。

/** 发请求门槛：用户名设置满 24 小时，或该 HL 账户有过成交（二选一，ADR-0252 §4）。 */
export const DM_REQUEST_USERNAME_AGE_MS = 24 * 3_600_000;
/** 注册满 7 天 = 老账户；未满按 5 个 / 天收紧额度，也进「可能是垃圾」判据。 */
export const DM_NEW_ACCOUNT_MS = 7 * 86_400_000;
/** 每人每天最多 20 个新请求（注册 7 天内 5 个）。 */
export const DM_REQUEST_DAILY_LIMIT = 20;
export const DM_REQUEST_NEW_ACCOUNT_DAILY_LIMIT = 5;
/** 每个收件人最多保留 500 条待处理；超出折叠最旧（进垃圾格，不丢行）。 */
export const DM_PENDING_REQUEST_CAP = 500;
/** 同一发送者被 3 个及以上用户举报过（未处置）即按「被多人举报」判垃圾。 */
export const DM_REPORT_SPAM_THRESHOLD = 3;

export interface DmRequestGateFacts {
  /** 当前用户名的取得时刻（USER_DB username_registry.acquired_at）；null = 没有当前用户名。 */
  readonly usernameAcquiredAt: string | null;
  /** 该 HL 账户有过成交（HL 为权威源；服务端只在用户名不满 24 小时时才去问）。 */
  readonly hasTraded: boolean;
  readonly nowMs: number;
}

/**
 * 门槛：用户名设置满 24 小时，或该 HL 账户有过成交。事实读不到按「不满足」——门槛 fail closed。
 * 只对新请求生效：已有会话按成员状态答，不重判（ADR-0252 §2）。
 */
export function dmRequestGateSatisfied(facts: DmRequestGateFacts): boolean {
  if (facts.hasTraded) return true;
  if (facts.usernameAcquiredAt === null) return false;
  const acquiredMs = Date.parse(facts.usernameAcquiredAt);
  return Number.isFinite(acquiredMs) && facts.nowMs - acquiredMs >= DM_REQUEST_USERNAME_AGE_MS;
}

export interface DmRequestQuotaFacts {
  /** Sigla 账户创建时刻（USER_DB users.created_at）。 */
  readonly accountCreatedAt: string | null;
  readonly nowMs: number;
}

/** 日额度：注册 7 天内 5 个，之后 20 个。读不到创建时刻按新账户收紧。 */
export function dmRequestDailyLimit(facts: DmRequestQuotaFacts): number {
  if (facts.accountCreatedAt === null) return DM_REQUEST_NEW_ACCOUNT_DAILY_LIMIT;
  const createdMs = Date.parse(facts.accountCreatedAt);
  if (!Number.isFinite(createdMs)) return DM_REQUEST_NEW_ACCOUNT_DAILY_LIMIT;
  return facts.nowMs - createdMs < DM_NEW_ACCOUNT_MS
    ? DM_REQUEST_NEW_ACCOUNT_DAILY_LIMIT
    : DM_REQUEST_DAILY_LIMIT;
}

/** 「可能是垃圾」的判据标签：被多人举报 > 带链接 > 新账户（按可信度排序，取最强的一条）。 */
export const DM_REQUEST_SPAM_SIGNALS = ["reported", "link", "new_account"] as const;
export type DmRequestSpamSignal = (typeof DM_REQUEST_SPAM_SIGNALS)[number];

export interface DmRequestSpamFacts {
  readonly accountCreatedAt: string | null;
  readonly nowMs: number;
  /** 未处置的用户举报数达到阈值。 */
  readonly reportedByOthers: boolean;
  /** 请求那条消息里带外链。 */
  readonly containsLink: boolean;
}

/** 新账户 / 带链接 / 被多人举报的请求进「可能是垃圾」格；都不满足 → null（进请求箱）。 */
export function dmRequestSpamSignal(facts: DmRequestSpamFacts): DmRequestSpamSignal | null {
  if (facts.reportedByOthers) return "reported";
  if (facts.containsLink) return "link";
  return isNewAccount(facts.accountCreatedAt, facts.nowMs) ? "new_account" : null;
}

function isNewAccount(accountCreatedAt: string | null, nowMs: number): boolean {
  if (accountCreatedAt === null) return true;
  const createdMs = Date.parse(accountCreatedAt);
  return !Number.isFinite(createdMs) || nowMs - createdMs < DM_NEW_ACCOUNT_MS;
}

/** 正文里是否有外链（只认显式 scheme 与 www.——保守判定，误判宁少不多）。 */
const EXTERNAL_LINK = /(?:https?:\/\/|www\.)[^\s]+/i;

export function containsExternalLink(body: string): boolean {
  return EXTERNAL_LINK.test(body);
}

/**
 * 待处理行（收件人还没接受的请求）该进的格：垃圾信号 → spam，否则 requests。
 * 已接受的会话恒 primary（垃圾信号只描述「第一次开口」那一条）。
 */
export function requestFolderOf(
  memberStatus: "request" | "accepted",
  spam: boolean,
): "primary" | "requests" | "spam" {
  if (memberStatus !== "request") return "primary";
  return spam ? "spam" : "requests";
}
