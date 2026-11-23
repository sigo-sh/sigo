/**
 * `/join/<code>` 邀请落地页的纯判定（SIGLA-1389）。壳只学「现在该展示哪一态」，不自己拼读模型三态 + 门。
 * 官方是登录后自动提交 `setReferrer`；Sigla 改为落地页一个明确的 Accept 按钮（`setReferrer` 不可改，
 * 写动作只由明确用户意图触发），所以本判定里没有「自动提交」这一态。
 * @see https://hyperliquid.gitbook.io/hyperliquid-docs/referrals
 */
import type { EnterCodeAvailability } from "./Referral";
import { isSubmittableReferralCode, nextReferralCodeInput } from "./referralCode";

export type JoinInviteView =
  /** URL 里的 code 不合法（含非字母数字 / 超长 / 空）：不展示、不可接受。 */
  | { readonly kind: "invalidCode" }
  | { readonly kind: "signedOut" }
  /** 已登录但读模型还没回来：不展示可接受态，免得在未知 cumVlm 下放行。 */
  | { readonly kind: "loading" }
  | { readonly kind: "bound"; readonly code: string }
  | { readonly kind: "volumeLocked" }
  | { readonly kind: "needsEnableTrading" }
  | { readonly kind: "acceptable" };

/** URL 路径里的 code → 规范化（大写）；不合法返回 `undefined`。 */
export function normalizeJoinCode(raw: string): string | undefined {
  const upper = nextReferralCodeInput("", raw);
  return isSubmittableReferralCode(upper) && upper.length === raw.length ? upper : undefined;
}

/**
 * 优先级：code 非法 → 未登录 → 读模型未到 → 已绑定 / 受限（读模型直接判定，**不发请求**）→
 * 需 Enable Trading → 可接受。已绑定 / 受限压过 Enable Trading：既然写不了，就不该引导用户去授权。
 */
export function resolveJoinInviteView(input: {
  readonly code: string | undefined;
  readonly signedIn: boolean;
  readonly availability: EnterCodeAvailability | undefined;
  readonly needsEnableTrading: boolean;
}): JoinInviteView {
  if (input.code === undefined) return { kind: "invalidCode" };
  if (!input.signedIn) return { kind: "signedOut" };
  if (input.availability === undefined) return { kind: "loading" };
  if (input.availability.kind === "bound") return { kind: "bound", code: input.availability.code };
  if (input.availability.kind === "volumeLocked") return { kind: "volumeLocked" };
  if (input.needsEnableTrading) return { kind: "needsEnableTrading" };
  return { kind: "acceptable" };
}
