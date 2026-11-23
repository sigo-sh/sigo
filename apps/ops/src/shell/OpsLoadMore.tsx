/** 分页列表底部的「已显示 N / 共 M · Load more」（review B7：队列不在第一页截断）。全部加载完不渲染。 */
import { Button } from "@sigla/uikit/ui/button";

export function OpsLoadMore({
  shown,
  total,
  loading,
  onLoadMore,
}: {
  readonly shown: number;
  readonly total: number;
  readonly loading: boolean;
  readonly onLoadMore: () => void;
}) {
  if (shown >= total) return null;
  return (
    <div className="px-page-x flex items-center gap-3 pt-3">
      <span className="text-caption text-muted-foreground">
        Showing {shown} of {total}
      </span>
      <Button type="button" variant="outline" size="small" loading={loading} onClick={onLoadMore}>
        Load more
      </Button>
    </div>
  );
}
