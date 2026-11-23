// Portfolio 数据区块的状态门：错误 → 重试；加载中且空 → 骨架；空 → 空态；否则渲染内容。
import type { ReactNode } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { AlertTriangle, Inbox, RefreshCw } from "lucide-react";

import { EmptyState } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import { Skeleton } from "@sigla/uikit/ui/skeleton";

function PortfolioDataSkeleton() {
  const { t } = useLingui();
  return (
    <div aria-busy="true" aria-label={t`Loading`} className="flex flex-col gap-2.5 p-4">
      {[0, 1, 2, 3, 4].map((row) => (
        <Skeleton key={row} className="h-9 w-full" />
      ))}
    </div>
  );
}

export function PortfolioDataState({
  isLoading,
  isError,
  isEmpty,
  onRetry,
  children,
}: {
  readonly isLoading: boolean;
  readonly isError: boolean;
  readonly isEmpty: boolean;
  readonly onRetry?: (() => void) | undefined;
  readonly children: ReactNode;
}): ReactNode {
  if (isError && isEmpty) {
    return (
      <EmptyState
        role="alert"
        icon={<AlertTriangle />}
        className="min-h-[380px]"
        action={
          onRetry && (
            <Button
              type="button"
              variant="secondary"
              size="small"
              leftIcon={<RefreshCw className="size-4" />}
              onClick={onRetry}
            >
              <Trans>Retry</Trans>
            </Button>
          )
        }
      >
        <Trans>Unable to load your portfolio. Something went wrong fetching this data.</Trans>
      </EmptyState>
    );
  }

  if (isLoading && isEmpty) {
    return <PortfolioDataSkeleton />;
  }

  if (isEmpty) {
    return (
      <EmptyState icon={<Inbox />} className="min-h-[380px]">
        <Trans>No data yet</Trans>
      </EmptyState>
    );
  }

  return children;
}
