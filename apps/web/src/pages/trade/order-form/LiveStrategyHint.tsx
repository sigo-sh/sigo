// 交易页的实盘策略提示（SIGLA-2055，稿 `web-trade` 的 strategyHint，spec §11.5）：该币有实盘部署在跑（运行中 + 暂停中）时
// 提示手动交易会干扰策略，不拦截下单；web 交易页没有 Strategy 面，提示里直接链到部署页。
import { Trans } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";
import { Info } from "lucide-react";

import { useActiveCoin } from "@sigla/perps";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { useLiveDeploymentOn, type ActiveLiveDeployment } from "@sigla/strategy";
import { cn } from "@sigla/uikit";

import { useBotOwnerSession } from "@/platform/bot/useBotOwnerSession";

/** 下单表单顶部的提示条；该币没有实盘部署在跑时不画。 */
export function LiveStrategyHint({
  deployment,
  className,
}: {
  readonly deployment: ActiveLiveDeployment | null;
  readonly className?: string | undefined;
}) {
  const { locale } = useParams({ from: "/$locale" });
  if (deployment === null) return null;
  const { coin } = deployment;
  return (
    <div
      role="note"
      data-testid="trade-live-strategy-hint"
      className={cn(
        "bg-warning/12 rounded-control text-label flex items-start gap-2 px-2.5 py-2 leading-4",
        className,
      )}
    >
      <Info className="text-warning mt-px size-3.5 shrink-0" strokeWidth={1.5} aria-hidden="true" />
      <span className="text-foreground min-w-0 flex-1">
        <Trans>A live strategy is running on {coin}. Manual trades can interfere with it.</Trans>{" "}
        <Link
          to="/$locale/strategies/$scriptId/deployments/$deploymentId"
          params={{ locale, scriptId: deployment.scriptId, deploymentId: deployment.deploymentId }}
          className="text-info whitespace-nowrap hover:underline"
        >
          <Trans>View deployment</Trans>
        </Link>
      </span>
    </div>
  );
}

/** 绑定件：取名下活跃的实盘部署，按当前币挑出来（下单表单之外装配，表单的集成测试不必注入策略运行时）。 */
export function LiveStrategyHintBinding({
  className,
}: {
  readonly className?: string | undefined;
}) {
  const coin = useActiveCoin();
  const { session } = useBotOwnerSession();
  const deployment = useLiveDeploymentOn(session, ACTIVE_MARKET_DATA_DEMAND, coin);
  return <LiveStrategyHint deployment={deployment} className={className} />;
}
