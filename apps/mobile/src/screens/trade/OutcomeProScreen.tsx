// Outcome「Pro」交易屏（SIGLA-2166）：原「结果」tab 根页面的双栏交易面（盘口 + 结果 / 侧选择 +
// 下单卡 + 持仓 / 挂单面板）降级为独立路由，从详情页顶部的 Pro 入口 push 进入。
//
// 设计依据 `mobile-outcome-pro.dc.html`；屏体复用 `OutcomeTradeSurface`（功能与原交易面一致），
// 本屏只补 push 屏的导航栏（系统返回）与高度预算宿主。
import { useLingui } from "@lingui/react/macro";

import { ScreenDemandBoundary } from "../../platform/navigation/ScreenDemandBoundary";
import { ScreenErrorBoundary } from "../../platform/navigation/ScreenErrorBoundary";
import { Header, Screen } from "../../ui";
import { useBookColumnBudget } from "./market-data/order-book/useBookColumnBudget";
import { OutcomeTradeSurface } from "./OutcomeTradeSurface";

export function OutcomeProScreen() {
  const { t } = useLingui();
  const budget = useBookColumnBudget();
  return (
    <ScreenErrorBoundary scope="outcome-pro">
      <ScreenDemandBoundary>
        <Screen surface="plain">
          <Header title={t`Pro`} border={false} />
          {/* Pro 是 push 屏，不是 tab 根：把「二次点 Trade tab 回顶」的槽让给 Browse，别在这里抢。 */}
          <OutcomeTradeSurface budget={budget} tabScrollToTop={null} />
        </Screen>
      </ScreenDemandBoundary>
    </ScreenErrorBoundary>
  );
}
