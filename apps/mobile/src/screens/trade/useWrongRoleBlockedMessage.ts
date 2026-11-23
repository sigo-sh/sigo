import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { useOptionalAccountContext } from "@sigla/account";

/**
 * WrongRole 门挡下写动作时的 toast 文案。多签用户（SIGLA-1391）无「切回主钱包」可做——
 * 所有动作须走 HL 多签信封，Sigla 暂不支持，故单给一句。
 * 刻意用 null 安全读 context：无 Provider（单测 / 未接线面）退回原「切主钱包」文案。
 */
export function useWrongRoleBlockedMessage(): string {
  const { i18n } = useLingui();
  const state = useOptionalAccountContext()?.state;
  if (state?.kind === "WrongRole" && state.role === "multiSig") {
    return i18n._(
      msg`This account is a Hyperliquid multi-sig user. Sigla does not support multi-sig trading yet.`,
    );
  }
  return i18n._(msg`Switch to your primary wallet before placing an order`);
}
