/**
 * HL `setReferrer` 的三条拒绝文案归类（SIGLA-1389）。ACL 层透传 HL 原文串，这里只做归类，
 * 本地化文案归壳；未识别的串归 `unknown` 由壳原文透传。
 * 原文口径取官方前端 / API 返回：`Cannot self-refer` / `Referrer already set` / `Referral code not registered`。
 * @see https://hyperliquid.gitbook.io/hyperliquid-docs/referrals
 */
export type SetReferrerErrorKind =
  "selfRefer" | "referrerAlreadySet" | "codeNotRegistered" | "unknown";

export function classifySetReferrerError(message: string): SetReferrerErrorKind {
  const normalized = message.toLowerCase();
  if (normalized.includes("cannot self-refer")) return "selfRefer";
  if (normalized.includes("referrer already set")) return "referrerAlreadySet";
  if (normalized.includes("referral code not registered")) return "codeNotRegistered";
  return "unknown";
}
