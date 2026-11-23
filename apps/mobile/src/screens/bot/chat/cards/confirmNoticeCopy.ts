// 确认卡「为何要你确认」的文案（SIGLA-1835 / SIGLA-1997）：五类写卡共用一份，理由由 `confirmNoticeOf` 归一。
import { useLingui } from "@lingui/react/macro";

import type { OrderApprovalCard } from "@sigla/trade-execution";

type ConfirmNotice = NonNullable<OrderApprovalCard["confirmNotice"]>;

export function useConfirmNoticeText(): (notice: ConfirmNotice) => string {
  const { t } = useLingui();
  return (notice) => {
    switch (notice) {
      case "delegation_inactive":
        return t`Bot trading is off. Turn it on on your phone, then confirm.`;
      case "task_untrusted":
        return t`This routine’s task came from a chat that read third-party text. Edit the task in the routine’s settings to allow automatic orders again.`;
      case "channel_entry":
        return t`Started from Telegram, so confirm this here in the app.`;
      case "custom_endpoint":
        return t`A custom endpoint model replied in this chat, so every order here needs your confirmation.`;
      case "budget_exhausted":
        return t`This routine used up its auto-trading budget.`;
    }
  };
}
