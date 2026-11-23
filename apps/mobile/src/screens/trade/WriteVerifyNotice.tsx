// verify 态提示（ADR-0204 决策 1 / 4）：写结果不明时提交已被内核锁住（未决写尝试），这里告诉用户去核实，
// 并给「核实」（有权威回读入口的面才有）「我已核实」「关闭」。下单票（perps / spot / outcome）与持仓 sheet
// （平仓 / 反手）共用 ⇒ 区块根（`screens/trade/AGENTS.md` 判据 2）。
//
// 露面与否由调用方定：sheet 面直接读写目标的锁态（关了再开照样在）；屏内表单取「本面请求过 ∧ 仍锁着」，
// 「关闭」只收起提示，锁不动——再点提交会被挡下并重新请求。
import { View } from "react-native";
import { Trans } from "@lingui/react/macro";

import { Button, Callout } from "../../ui";

export function WriteVerifyNotice({
  testID,
  onVerified,
  onClose,
  onRecover,
  isRecovering = false,
  className,
}: {
  /** 根节点；按钮派生 `${testID}-verified` / `${testID}-close` / `${testID}-recover`。 */
  readonly testID: string;
  /** 「我已核实」：调用方解除该写目标的未决尝试（`unresolved.resolve()`）并收面 / 收提示。 */
  readonly onVerified: () => void;
  readonly onClose: () => void;
  /** 「核实」：只回读原请求、永不重发（perps / spot / outcome 三张下单票有回读入口）。 */
  readonly onRecover?: () => void;
  readonly isRecovering?: boolean;
  /** 只收布局类（外边距 / 宽度）。 */
  readonly className?: string;
}) {
  return (
    <Callout
      testID={testID}
      className={className}
      tone="warning"
      icon
      alert
      title={<Trans>Order result unknown</Trans>}
      footer={
        <View className="mt-1.5 gap-2">
          {onRecover !== undefined && (
            <Button
              testID={`${testID}-recover`}
              variant="secondary"
              size="regular"
              full
              loading={isRecovering}
              disabled={isRecovering}
              onPress={onRecover}
            >
              <Trans>Check order status</Trans>
            </Button>
          )}
          <View className="flex-row gap-2">
            <Button
              testID={`${testID}-close`}
              variant="secondary"
              size="regular"
              className="flex-1"
              onPress={onClose}
            >
              <Trans context="dialog-action">Close</Trans>
            </Button>
            <Button
              testID={`${testID}-verified`}
              variant="primary"
              size="regular"
              className="flex-1"
              onPress={onVerified}
            >
              <Trans>I&apos;ve verified</Trans>
            </Button>
          </View>
        </View>
      }
    >
      <Trans>Check your open orders and trade history to confirm whether it went through.</Trans>
    </Callout>
  );
}
