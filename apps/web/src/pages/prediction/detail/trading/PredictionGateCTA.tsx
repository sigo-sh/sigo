/**
 * PredictionGateCTA —— prediction 下单门的全宽 CTA（未就绪时替掉 Buy 按钮）。
 *
 * 由 `usePredictionOrderTicket` 的成品 primary action 驱动；壳不再理解 account 的通用 5 态门。
 *
 * 🔴 原先「刻意不做说明窗」的决策已被**翻转**（ADR-0067 Addendum）：那条决策自留了「真有用户困惑
 * 再加」的逃生口，而点一下就无预告地弹钱包签名正是那个困惑。setup 的全部说明、进度、错误都进
 * `EnableTradingModal`，本 CTA 回到一个干净的按钮（底下不再挂 gas 说明与错误文案）。
 *
 * 弹窗**不挂在这里**——它由 `PredictionTicket` 在 CTA 分支之外渲染，否则门一变 Ready 就会把正在
 * 用的弹窗连同本组件一起卸载（Addendum 2）。本组件只负责「开窗」这一下。
 */
import type { JSX } from "react";
import { Trans } from "@lingui/react/macro";

import type { PredictionOrderTicketPrimaryAction } from "@sigla/prediction";
import { cn } from "@sigla/uikit/lib/utils";
import { Button } from "@sigla/uikit/ui/button";

const SHELL = "h-12 w-full rounded-container text-title font-bold";
const PRIMARY = "bg-foreground text-primary-foreground hover:bg-foreground/90";

interface PredictionGateCTAProps {
  readonly action: PredictionOrderTicketPrimaryAction;
  readonly onConnect: () => void;
}

export function PredictionGateCTA({
  action,
  onConnect,
}: PredictionGateCTAProps): JSX.Element | null {
  switch (action.kind) {
    case "submit":
      return null;
    case "resolving":
      return (
        <Button size="large" type="button" disabled loading variant="secondary" className={SHELL} />
      );
    case "connect":
      return (
        <Button
          size="large"
          type="button"
          className={cn(SHELL, PRIMARY)}
          onClick={onConnect}
          data-testid="prediction-gate-connect"
        >
          <Trans>Connect your wallet</Trans>
        </Button>
      );
    case "unavailable":
      return (
        <Button
          size="large"
          type="button"
          variant="secondary"
          className={SHELL}
          onClick={action.retry}
        >
          <Trans>Retry</Trans>
        </Button>
      );
    case "setup":
      return (
        <Button
          size="large"
          type="button"
          className={cn(SHELL, PRIMARY)}
          onClick={action.open}
          data-testid="prediction-gate-enable-trading"
        >
          <Trans>Enable Trading</Trans>
        </Button>
      );
  }
}
