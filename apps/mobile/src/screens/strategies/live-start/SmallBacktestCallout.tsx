// 开实盘所用回测样本偏少的提示（SIGLA-2271，后端判定）：开实盘确认步与 Bot 的开实盘确认卡共用。只提示，不拦。
import { Plural, Trans, useLingui } from "@lingui/react/macro";

import { Callout } from "../../../ui";

export function SmallBacktestCallout({
  days,
  tradeCount,
  testID,
}: {
  /** 回测数据段天数（只计满一天的）。 */
  readonly days: number;
  /** 回测的已平仓交易笔数。 */
  readonly tradeCount: number;
  readonly testID: string;
}) {
  const { t } = useLingui();
  return (
    <Callout tone="warning" title={t`Small backtest sample`} testID={testID}>
      <Trans>
        This backtest only covers <Plural value={days} one="# day" other="# days" /> and{" "}
        <Plural value={tradeCount} one="# trade" other="# trades" />, so its results have limited
        value.
      </Trans>
    </Callout>
  );
}
