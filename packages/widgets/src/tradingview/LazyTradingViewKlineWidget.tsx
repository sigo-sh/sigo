import { lazy, Suspense } from "react";

import { ChartErrorBoundary } from "./ChartErrorBoundary";
import { TradingViewLoading } from "./Loading";
import type { TradingViewKlineWidgetProps } from "./TradingViewKlineWidget";

const TradingViewKlineWidgetImpl = lazy(() =>
  import("./TradingViewKlineWidget").then((m) => ({ default: m.TradingViewKlineWidget })),
);

/**
 * ⚠️ 必须挂在**已定位且有高度**的容器里：加载占位与错误降级卡都是 `absolute inset-0`，
 * 容器不 `relative` 会让它们逃到最近的定位祖先/视口上去。
 */
export function LazyTradingViewKlineWidget(props: TradingViewKlineWidgetProps) {
  return (
    <ChartErrorBoundary>
      <Suspense fallback={<TradingViewLoading />}>
        <TradingViewKlineWidgetImpl {...props} />
      </Suspense>
    </ChartErrorBoundary>
  );
}
