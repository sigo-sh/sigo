// Referrals 屏 / sheet / Join 落地页共用的文案：HL `setReferrer` 三条已知拒绝各一条独立译文，其余原文透传（同 web `JoinErrorMessage`）。
import { useLingui } from "@lingui/react/macro";

import { classifySetReferrerError } from "@sigla/referrals/shell";

/** 提交结果回调里用（拒绝原文在 `setReferrer` 回包里才拿到）：返回按当前语言出文案的函数。 */
export function useSetReferrerErrorText(): (error: string) => string {
  const { t } = useLingui();
  return (error) => {
    switch (classifySetReferrerError(error)) {
      case "selfRefer":
        return t`You cannot use your own referral code.`;
      case "referrerAlreadySet":
        return t`A referral code is already set for this account.`;
      case "codeNotRegistered":
        return t`This referral code is not registered.`;
      case "unknown":
        return error;
    }
  };
}
