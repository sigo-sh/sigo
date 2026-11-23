// 账户切换失败反馈（SIGLA-1442 从 WalletSwitchSheet 抽出）：切换 sheet 与账户详情「切换到此账户」同走
// `accountSwitcher` 一条命令、同一道前置闸（SIGLA-1437），报错文案只此一份。
import { useLingui } from "@lingui/react/macro";

import { AccountSwitchError } from "@sigla/account/shell";

import { notify } from "../../platform/feedback/feedback";

/** 切换命令被闸拒绝 / 失败时的报错：在途写动作单独说明，其余一律「仍在原账户」。 */
export function useReportAccountSwitchRejection(): (error: unknown) => void {
  const { t } = useLingui();
  return (error: unknown) => {
    const message =
      error instanceof AccountSwitchError && error.reason === "writeInFlight"
        ? t`An order or other action is still being submitted. Switch accounts once it finishes.`
        : t`Couldn’t switch account. You’re still on the previous account.`;
    notify(message, "error", { whileSheetOpen: "show" });
  };
}
