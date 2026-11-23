// 账户摘要指标释义文案（SIGLA-502）—— 与 web `AccountModeSummaryContent` 的 tooltip **逐字同 msgid**：
// 同一个共享投影的同一个指标，两壳不该各写一版释义。
// 独立成文件是因为它既喂行上的 `accessibilityHint`、又喂 sheet 正文，两个消费者都不是组件。
import { useLingui } from "@lingui/react/macro";

export type AccountSummaryInfoMetric =
  | "account-ratio"
  | "cross-margin-ratio"
  | "maintenance-margin"
  | "unified-leverage"
  | "portfolio-leverage"
  | "cross-leverage"
  | "borrow-cap-used";

/** 指标 → 释义（标题另由调用点给：同一段释义在不同模式下挂的行名不同）。 */
export function useAccountSummaryInfoText(): (metric: AccountSummaryInfoMetric) => string {
  const { t } = useLingui();
  return (metric) => {
    switch (metric) {
      case "account-ratio":
        return t`Represents the risk of portfolio liquidation. When the value is greater than 95%, your portfolio may be liquidated.`;
      case "cross-margin-ratio":
        return t`Maintenance Margin / Portfolio Value. Your cross positions will be liquidated if Margin Ratio reaches 100%.`;
      case "maintenance-margin":
        return t`The minimum portfolio value required to keep your cross positions open`;
      case "unified-leverage":
        return t`Unified Account Leverage = Total Cross Positions Value / Total Collateral Balance.`;
      case "portfolio-leverage":
        return t`Portfolio Account Leverage = Total Cross Positions Value / LTV-adjusted Portfolio Value.`;
      case "cross-leverage":
        return t`Cross Account Leverage = Total Cross Positions Value / Cross Account Value.`;
      case "borrow-cap-used":
        return t`When this value is 100%, further collateral will not contribute to portfolio margin`;
    }
  };
}
