import { LogoLoading } from "@sigla/uikit/ui/logo-loading";

export function TradingViewLoading() {
  return (
    <div
      className="bg-card absolute inset-0 z-[2] flex h-full items-center justify-center"
      data-testid="chart-loading"
    >
      <LogoLoading />
    </div>
  );
}
