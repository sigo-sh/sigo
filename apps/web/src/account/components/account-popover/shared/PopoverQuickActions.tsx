/**
 * 账户弹层的共用快捷入口（jojo 稿 Trade.dc.html:103-112、:130 起的菜单区）：Ready 与
 * NeedsApproval 两态同一套——资金卡（Deposit 主操作 / Withdraw 并排）+ 菜单里的 Settings 行。
 * 提现由主钱包签名（不经 agent），未开启交易时同样可用。
 */
import type { JSX } from "react";
import { Trans } from "@lingui/react/macro";
import { Settings } from "lucide-react";

import { FlatButton } from "@sigla/uikit/ui/flat";

import type { AccountSettingsLink } from "../CTAReady";
import { POPOVER_MENU_ROW_CLASS } from "./PopoverFrame";

export function PopoverFundsCard({
  onOpenDeposit,
  onOpenWithdraw,
}: {
  readonly onOpenDeposit: () => void;
  readonly onOpenWithdraw: () => void;
}): JSX.Element {
  return (
    <div className="border-border rounded-container border p-3">
      <div className="grid grid-cols-2 gap-2">
        <FlatButton
          type="button"
          variant="primary"
          size="small"
          className="w-full"
          data-testid="account-popover-deposit"
          onClick={onOpenDeposit}
        >
          <Trans>Deposit</Trans>
        </FlatButton>
        <FlatButton
          type="button"
          variant="secondary"
          size="small"
          className="w-full"
          data-testid="account-popover-withdraw"
          onClick={onOpenWithdraw}
        >
          <Trans>Withdraw</Trans>
        </FlatButton>
      </div>
    </div>
  );
}

export function PopoverSettingsRow({
  SettingsLink,
}: {
  readonly SettingsLink: AccountSettingsLink;
}): JSX.Element {
  return (
    <FlatButton asChild variant="ghost" size="small" className={POPOVER_MENU_ROW_CLASS}>
      <SettingsLink data-testid="account-popover-settings">
        <Settings className="size-3.5" />
        <Trans>Settings</Trans>
      </SettingsLink>
    </FlatButton>
  );
}
