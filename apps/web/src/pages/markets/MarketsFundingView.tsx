import { Trans } from "@lingui/react/macro";
import { AlertTriangle, Search } from "lucide-react";

import { useFundingComparisonRows } from "@sigla/perps";
import { projectFundingComparisonTableRows } from "@sigla/perps/shell";
import { EmptyState } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import { Skeleton } from "@sigla/uikit/ui/skeleton";

import { MarketsFundingTable } from "./MarketsFundingTable";
import { fundingRowsForCoins } from "./marketsModel";

/**
 * Funding 视图：换列不换行，跟随分类筛选（`coins` = 当前分类里的 perp coin）。
 * 单独成组件，是为了只在进入 Funding 视图时才订阅 predictedFundings。
 */
export function MarketsFundingView({ coins }: { readonly coins: ReadonlySet<string> }) {
  const funding = useFundingComparisonRows();
  // 缺省按 HL OI 降序（官方页原文）；收藏不置顶，Markets 的收藏是分类而不是排序偏好。
  const rows = projectFundingComparisonTableRows({
    rows: fundingRowsForCoins(funding.rows, coins),
    horizon: "8hour",
  });

  if (funding.isPending) {
    return (
      <div role="status" className="flex flex-col gap-1">
        {Array.from({ length: 9 }, (_, index) => (
          <Skeleton key={index} className="rounded-container h-11 w-full" />
        ))}
        <span className="sr-only">
          <Trans>Loading funding comparison</Trans>
        </span>
      </div>
    );
  }
  if (funding.isError) {
    return (
      <EmptyState
        role="alert"
        icon={<AlertTriangle />}
        className="py-16"
        action={
          <Button type="button" variant="secondary" size="small" onClick={funding.refetch}>
            <Trans>Retry</Trans>
          </Button>
        }
      >
        <Trans>Funding comparison data unavailable. Check your connection and try again.</Trans>
      </EmptyState>
    );
  }

  if (rows.length === 0) {
    return (
      <EmptyState role="status" icon={<Search />} className="py-16">
        <Trans>No funding comparison for this category</Trans>
      </EmptyState>
    );
  }
  return <MarketsFundingTable rows={rows} />;
}
