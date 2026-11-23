/**
 * 下单票 verify 态的解除入口（ADR-0204 决策 3 及其修订）：票据写目标结果不明时提交被内核锁住，
 * 解除只走这两颗按钮——「核实订单状态」= 主动按原 cloid 回读（永不重发，得出结论即走受理收尾）；
 * 「我已核实」= 用户自行查过，解除未决尝试。perps / spot / outcome 三张票共用 ⇒ 住区块根。
 */
import type { JSX } from "react";
import { Trans } from "@lingui/react/macro";

import { Button } from "@sigla/uikit/ui/button";

export function OrderRecoveryActions({
  testIdPrefix,
  isRecovering,
  disabled,
  onRecover,
  onVerified,
}: {
  /** testid：`<prefix>-recover` / `<prefix>-verified`。 */
  readonly testIdPrefix: string;
  /** 重查在途：「核实」转圈，「我已核实」禁用（结论未出前不让用户抢先解锁）。 */
  readonly isRecovering: boolean;
  /** 提交在途：两颗都禁用。 */
  readonly disabled: boolean;
  readonly onRecover: () => void;
  readonly onVerified: () => void;
}): JSX.Element {
  return (
    <div className="flex gap-2">
      <Button
        className="flex-1"
        data-testid={`${testIdPrefix}-recover`}
        disabled={disabled}
        loading={isRecovering}
        variant="outline"
        onClick={onRecover}
      >
        <Trans>Check order status</Trans>
      </Button>
      <Button
        className="flex-1"
        data-testid={`${testIdPrefix}-verified`}
        disabled={disabled || isRecovering}
        variant="secondary"
        onClick={onVerified}
      >
        <Trans>I&apos;ve verified</Trans>
      </Button>
    </div>
  );
}
