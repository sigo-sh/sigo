import { Skeleton } from "@sigla/uikit/ui/skeleton";

/**
 * 充提表单骨架：USDC route 解析完之前占位（见 `isRouteResolving`）。
 * 形状按真实表单的块序排（资产 / 网络 / 金额 well / summary / CTA），高度与之同量级，
 * 换成真表单时由 AutoHeight 平滑收尾——宁可骨架，也不先铺一张按占位 route 画的错表单。
 */
export function FundingFormSkeleton() {
  return (
    <div className="flex flex-col gap-2.5" aria-busy="true" data-testid="funding-form-skeleton">
      <Skeleton className="rounded-container h-11" />
      <Skeleton className="h-3 w-28" />
      <Skeleton className="rounded-container h-9" />
      <Skeleton className="rounded-container h-27" />
      <div className="flex flex-col gap-2 pt-3">
        <Skeleton className="h-4" />
        <Skeleton className="h-4" />
        <Skeleton className="h-4 w-2/3" />
      </div>
      <Skeleton className="rounded-container mt-1 h-10" />
    </div>
  );
}
