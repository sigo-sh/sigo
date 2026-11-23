/**
 * CTAEnableTrading —— NeedsApproval 态的「开启交易」合并 CTA。
 *
 * 单一动作（CONTEXT「Enable Trading」+ ADR-0006）：一颗按钮经 useEnableTrading().run()
 * 按当前 `NeedsApproval.missing` 连签 agent+fee（或仅 fee），三态进度 + 按钱包类型区分文案。
 *
 * ⚠️ HL 前置：approveAgent 要求账户已存在（须先充值）；若 run() 报 must-deposit，
 * needsDeposit 置真 → 由 EnableTradingExplainer 引导先充值。见
 * https://hyperliquid.gitbook.io/hyperliquid-docs/onboarding/how-to-start-trading。
 */
import { useLingui } from "@lingui/react";
import { Trans } from "@lingui/react/macro";

import { useEnableTrading, useRequestEnableTrading, type SessionState } from "@sigla/account";
import { FlatButton } from "@sigla/uikit/ui/flat";

import { enableTradingButtonLabel } from "../../enableTradingButtonLabel";
import { Logout } from "../Logout";
import type { AccountSettingsLink } from "./CTAReady";
import { PopoverFrame } from "./shared/PopoverFrame";
import { PopoverFundsCard, PopoverSettingsRow } from "./shared/PopoverQuickActions";

interface Props {
  state: Extract<SessionState, { kind: "NeedsApproval" }>;
  logout: () => Promise<void>;
  onOpenDeposit: () => void;
  onOpenWithdraw: () => void;
  SettingsLink: AccountSettingsLink;
}

/**
 * jojo 稿 Trade.dc.html:103-128：与 Ready 同一套资金卡 + 菜单，交易状态行换成「Trading not
 * enabled」卡。must-deposit 等失败分支的引导在点按钮后弹出的 EnableTradingExplainer 里呈现，
 * 这里不再单列 Deposit USDC 按钮（资金卡的 Deposit 恒在）。
 */
export function CTAEnableTrading({
  state,
  logout,
  onOpenDeposit,
  onOpenWithdraw,
  SettingsLink,
}: Props) {
  const { i18n } = useLingui();
  const requestEnableTrading = useRequestEnableTrading();
  const enableTrading = useEnableTrading();
  const stepCount = enableTrading.steps.length;

  return (
    <PopoverFrame
      address={state.masterAddress}
      statusDot="yellow"
      menu={<PopoverSettingsRow SettingsLink={SettingsLink} />}
      footer={<Logout onClick={logout} />}
    >
      <PopoverFundsCard onOpenDeposit={onOpenDeposit} onOpenWithdraw={onOpenWithdraw} />

      <div className="border-border rounded-container flex flex-col gap-2 border p-3">
        <div className="text-label flex flex-col gap-0.5 leading-4">
          <span className="text-foreground font-medium">
            <Trans>Trading not enabled</Trans>
          </span>
          <span className="text-muted-foreground text-pretty">
            <Trans>One-time {stepCount}-step authorization before your first order.</Trans>
          </span>
        </div>
        <FlatButton
          size="small"
          data-testid="account-popover-enable-trading"
          loading={enableTrading.isPending}
          className="w-full"
          onClick={requestEnableTrading}
        >
          {enableTradingButtonLabel(
            enableTrading.step,
            enableTrading.phase,
            enableTrading.signsSilently,
            enableTrading.steps,
            i18n,
          )}
        </FlatButton>
      </div>
    </PopoverFrame>
  );
}
