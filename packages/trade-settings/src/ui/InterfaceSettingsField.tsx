/**
 * 界面设置——隐藏余额（隐私模式）、Verbose Errors、盘口档位变化动画、K 线成交 B/S 标记开关（「设置」tab）。
 * 开启后账户权益 / 余额 / 持仓名义价值 / 保证金 / PnL / ROE / 分配金额渲染为 ••••••、颜色中性化
 * （不泄露方向）；价格 / 数量 / 杠杆倍数 / 账户风险率不受影响（ADR-0137 全仓唯一隐私眼睛）。
 */
import type { JSX } from "react";
import { Trans } from "@lingui/react/macro";

import {
  setAnimateOrderBook,
  setDisplayVerboseErrors,
  setHideBalances,
  setShowBuysAndSellsOnChart,
  useAnimateOrderBook,
  useDisplayVerboseErrors,
  useHideBalances,
  useShowBuysAndSellsOnChart,
} from "../store/tradeSettingsStore";
import { SettingsList, SettingsSection } from "./SettingsSection";
import { SettingToggleRow } from "./SettingToggleRow";

export function InterfaceSettingsField(): JSX.Element {
  const hideBalances = useHideBalances();
  const displayVerboseErrors = useDisplayVerboseErrors();
  const animateOrderBook = useAnimateOrderBook();
  const showBuysAndSellsOnChart = useShowBuysAndSellsOnChart();

  return (
    <SettingsSection title={<Trans>Interface</Trans>}>
      <SettingsList>
        <SettingToggleRow
          label={<Trans>Hide Balances</Trans>}
          description={<Trans>Account and position amounts shown as ••••••</Trans>}
          checked={hideBalances}
          onCheckedChange={setHideBalances}
        />
        <SettingToggleRow
          label={<Trans>Display Verbose Errors</Trans>}
          description={
            <Trans>Show sanitized technical details for signing and funding failures</Trans>
          }
          checked={displayVerboseErrors}
          testId="display-verbose-errors-toggle"
          onCheckedChange={setDisplayVerboseErrors}
        />
        <SettingToggleRow
          label={<Trans>Animate Order Book</Trans>}
          description={<Trans>Flash order book rows when size or total changes</Trans>}
          checked={animateOrderBook}
          testId="animate-order-book-toggle"
          onCheckedChange={setAnimateOrderBook}
        />
        <SettingToggleRow
          label={<Trans>Show Buys and Sells on Chart</Trans>}
          description={<Trans>Mark your fills on the price chart</Trans>}
          checked={showBuysAndSellsOnChart}
          testId="show-buys-sells-on-chart-toggle"
          onCheckedChange={setShowBuysAndSellsOnChart}
        />
      </SettingsList>
    </SettingsSection>
  );
}
