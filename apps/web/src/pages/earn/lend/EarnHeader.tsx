import type { ReactNode } from "react";
import type { MessageDescriptor } from "@lingui/core";
import { Trans } from "@lingui/react/macro";

import type { EarnHeaderActions, EarnHeaderDisabledReasons } from "@sigla/lending";
import { Button } from "@sigla/uikit/ui/button";

import { disabledReasonMessage } from "./earnActionReason";
import { DisabledReasonTooltip } from "./EarnTableCells";

interface EarnHeaderProps {
  /** 投影未就绪 ⇒ undefined，四按钮 fail closed。 */
  readonly actions: EarnHeaderActions | undefined;
  /** 四动作需说明的禁用原因（`useEarnTablesModel` 给出）；投影未就绪 ⇒ undefined。 */
  readonly disabledReasons: EarnHeaderDisabledReasons | undefined;
  readonly portfolioMargin: boolean;
  /** 签名门。 */
  readonly writeDisabled: boolean;
  /** 无可预选 token ⇒ undefined（置灰）。 */
  readonly onSupply: (() => void) | undefined;
  readonly onWithdraw: (token: number) => void;
  /** 无可预选 Quote Reserve ⇒ undefined（置灰）。 */
  readonly onBorrow: (() => void) | undefined;
  readonly onRepay: (token: number) => void;
}

function HeaderButton({
  testId,
  outline,
  disabled,
  reason,
  onClick,
  children,
}: {
  readonly testId: string;
  readonly outline: boolean;
  readonly disabled: boolean;
  readonly reason: MessageDescriptor | undefined;
  readonly onClick: (() => void) | undefined;
  readonly children: ReactNode;
}) {
  const button = (
    <Button
      type="button"
      data-testid={testId}
      variant={outline ? "outline" : "secondary"}
      disabled={disabled || onClick === undefined}
      className="disabled:pointer-events-none"
      onClick={onClick}
    >
      {children}
    </Button>
  );
  return (
    <DisabledReasonTooltip reason={disabled ? reason : undefined}>{button}</DisabledReasonTooltip>
  );
}

export function EarnHeader({
  actions,
  disabledReasons,
  portfolioMargin,
  writeDisabled,
  onSupply,
  onWithdraw,
  onBorrow,
  onRepay,
}: EarnHeaderProps) {
  const withdrawToken = actions?.withdraw.enabled ? actions.withdraw.token : undefined;
  // 两条 Repay 路由（borrowLend / Portfolio Margin 卖币还款）由页面按账户模式分派弹窗。
  const repayToken = actions?.repay.enabled ? actions.repay.token : undefined;
  const buttons = (
    <div className="flex flex-wrap gap-2">
      <HeaderButton
        testId="earn-global-supply"
        outline={false}
        disabled={writeDisabled || actions?.supply.enabled !== true}
        reason={disabledReasonMessage(disabledReasons?.supply)}
        onClick={onSupply}
      >
        <Trans>Supply</Trans>
      </HeaderButton>
      <HeaderButton
        testId="earn-global-withdraw"
        outline
        disabled={writeDisabled || withdrawToken === undefined}
        reason={disabledReasonMessage(disabledReasons?.withdraw)}
        onClick={withdrawToken === undefined ? undefined : () => onWithdraw(withdrawToken)}
      >
        <Trans>Withdraw</Trans>
      </HeaderButton>
      <HeaderButton
        testId="earn-global-borrow"
        outline
        disabled={writeDisabled || actions?.borrow.enabled !== true}
        reason={disabledReasonMessage(disabledReasons?.borrow)}
        onClick={onBorrow}
      >
        <Trans>Borrow</Trans>
      </HeaderButton>
      <HeaderButton
        testId="earn-global-repay"
        outline
        disabled={writeDisabled || repayToken === undefined}
        reason={disabledReasonMessage(disabledReasons?.repay)}
        onClick={repayToken === undefined ? undefined : () => onRepay(repayToken)}
      >
        <Trans>Repay</Trans>
      </HeaderButton>
    </div>
  );

  return (
    <header className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
      <p
        data-testid="earn-page-explanation"
        className="text-muted-foreground text-body leading-5 md:max-w-[720px]"
      >
        {portfolioMargin ? (
          <Trans>
            Supplying and borrowing happen automatically on Portfolio Margin mode. Quote assets like
            USDC or USDT that are not being utilized are supplied and earn interest. Trades that
            require additional quote assets will borrow against collateral like HYPE or BTC. Borrows
            pay interest, and collateral remains locked until the borrows are repaid.
          </Trans>
        ) : (
          <Trans>
            Supply quote assets like USDC or USDT to earn interest or supply assets like HYPE or BTC
            as collateral to borrow against. Quote asset suppliers earn yield paid by borrowers.
            Borrowers pay interest, and collateral remains locked until the borrows are repaid.
          </Trans>
        )}
      </p>
      {buttons}
    </header>
  );
}
