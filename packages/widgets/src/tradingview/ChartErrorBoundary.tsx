/**
 * 图表局部错误边界（SIGLA-82）：TradingView vendor 在渲染/effect 期抛错
 * （典型 "Value is null"）只允许降级图表区，**不许冒泡到页面级 ErrorBoundary 崩整页**——
 * 图表是装饰性投影，交易页其余面（下单区/持仓表/盘口）必须保持可用。
 */
import { ErrorBoundary, type FallbackProps } from "react-error-boundary";
import { Trans } from "@lingui/react/macro";

import { Button } from "@sigla/uikit/ui/button";

function ChartErrorFallback({ resetErrorBoundary }: FallbackProps) {
  return (
    <div
      className="bg-card text-muted-foreground text-body-lg absolute inset-0 z-[2] flex h-full flex-col items-center justify-center gap-3"
      data-testid="chart-error-fallback"
    >
      <p>
        <Trans>Chart failed to load.</Trans>
      </p>
      <Button variant="outline" size="small" onClick={resetErrorBoundary}>
        <Trans>Reload chart</Trans>
      </Button>
    </div>
  );
}

function logChartError(error: Error): void {
  console.warn("[tradingview] chart crashed, degraded to local fallback", error);
}

export function ChartErrorBoundary({ children }: { readonly children: React.ReactNode }) {
  // reset 即整棵子树重挂（boundary 出错时已卸载子树），widget 从头构造 = 用户手动重试。
  return (
    <ErrorBoundary FallbackComponent={ChartErrorFallback} onError={logChartError}>
      {children}
    </ErrorBoundary>
  );
}
