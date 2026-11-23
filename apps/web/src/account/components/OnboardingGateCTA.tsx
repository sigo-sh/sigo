/**
 * OnboardingGateCTA —— 下单门的全宽上下文 CTA（未就绪时替掉买/卖双列）。
 *
 * 由 Account 门裁决（`TradingIntentGate`）的 kind 驱动（go-forward 门控抽象）：
 * - Resolving         → 中性加载态（master·agent 解析在飞，不闪烁，ADR-0013）
 * - NotReady          → 「请连接钱包」，点击打开 Sigla Connect Wallet（与顶栏同一入口）
 * - WrongRole         → 请切换 master 钱包
 * - NeedsEnableTrading → 开启交易（连签 agent + builder fee；含 pending / error 文案）
 * - Ready             → 不在此渲染（由面板显示买/卖）
 */
import type { JSX } from "react";
import { Trans } from "@lingui/react/macro";

import type { EnableTradingFlow, TradingGateKind } from "@sigla/account";
import { Button } from "@sigla/uikit/ui/button";

// jojo 稿 Trade.dc.html:643：`Button default lg` 全宽（与它顶替的买/卖按钮同 40 高），字走 lg 默认 14 / 500。
const SHELL = "w-full";

export function OnboardingGateCTA({
  gate,
  enableTrading,
  onPress,
}: {
  gate: TradingGateKind;
  /** 授权 UI 消费连签流程（ADR-0108 决策 2）；此处只取 pending 驱动按钮进度。 */
  enableTrading: EnableTradingFlow;
  /** 唯一动作入口——门自己知道该开连接钱包还是说明窗，CTA 不再分两个回调（ADR-0108 决策 1）。 */
  onPress: () => void;
}): JSX.Element | null {
  switch (gate) {
    case "Resolving":
      // 解析在飞：中性加载，不给任何可点动作，避免闪「请连接钱包」/「开启交易」/买卖。
      return (
        <Button
          size="large"
          type="button"
          disabled
          loading
          variant="secondary"
          data-testid="gate-resolving"
          className={SHELL}
        />
      );
    case "NotReady":
      return (
        <Button
          variant="secondary"
          size="large"
          type="button"
          data-testid="gate-connect"
          className={SHELL}
          onClick={onPress}
        >
          <Trans>Log in</Trans>
        </Button>
      );
    case "WrongRole":
      return (
        <Button
          size="large"
          type="button"
          disabled
          variant="secondary"
          data-testid="gate-wrong-role"
          className={SHELL}
        >
          <Trans>Switch to your master wallet</Trans>
        </Button>
      );
    case "NeedsEnableTrading":
      return (
        <Button
          variant="secondary"
          size="large"
          type="button"
          loading={enableTrading.isPending}
          data-testid="gate-enable-trading"
          className={SHELL}
          onClick={onPress}
        >
          {enableTrading.isPending ? <Trans>Enabling…</Trans> : <Trans>Enable Trading</Trans>}
        </Button>
      );
    case "Ready":
      return null;
  }
}
