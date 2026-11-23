// 本地钱包金库的签名策略拒签（父票 SIGLA-1492 决策 8）→ 用户可读文案。正常流程不会走到：出现即说明要签的内容被篡改
// 或构建有误，原生没有亮确认面、一签未出。重试必然再被拒，所以不说「请重试」，只说清楚「被拦下、什么都没发出」。
import type { I18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import { isSigningPolicyRejected } from "@sigla/account/shell";

export function describeSigningPolicyRejection(i18n: I18n, error: unknown): string | null {
  if (!isSigningPolicyRejected(error)) return null;
  return i18n._(
    msg({
      message:
        "Your wallet's security policy blocked this request, so nothing was signed or sent. Please contact support if this keeps happening.",
      comment:
        "Shown when the on-device wallet refuses to sign because the request does not match its built-in security rules (e.g. unexpected recipient or fee). Nothing was signed.",
    }),
  );
}
