import { useEffect, useRef, type ReactElement } from "react";
import { Trans, useLingui } from "@lingui/react/macro";

import { Button } from "@sigla/uikit/ui/button";
import { Skeleton } from "@sigla/uikit/ui/skeleton";

interface ActivityPaginationProps {
  readonly hasNextPage: boolean;
  readonly isFetchingNextPage: boolean;
  readonly isError: boolean;
  readonly onLoadNextPage: () => void;
}

export function ActivityPagination({
  hasNextPage,
  isFetchingNextPage,
  isError,
  onLoadNextPage,
}: ActivityPaginationProps): ReactElement {
  const { t } = useLingui();
  const sentinelRef = useActivityInfiniteScroll({
    hasNextPage,
    isFetchingNextPage,
    isError,
    onLoadNextPage,
  });

  if (!hasNextPage) {
    return (
      <p className="text-muted-foreground text-caption m-0 py-3 text-center font-semibold">
        <Trans>You&apos;re all caught up.</Trans>
      </p>
    );
  }

  if (isError) {
    return (
      <div className="flex flex-col items-center gap-2 py-3" data-testid="activity-next-error">
        <p role="alert" className="text-destructive text-label m-0 text-center">
          <Trans>Couldn&apos;t load more activity.</Trans>
        </p>
        <Button type="button" variant="outline" size="small" onClick={onLoadNextPage}>
          <Trans>Retry</Trans>
        </Button>
      </div>
    );
  }

  return (
    <div
      ref={sentinelRef}
      className="flex h-8 items-center justify-center"
      data-testid="prediction-activity-sentinel"
    >
      {isFetchingNextPage && (
        <>
          <span role="status" aria-label={t`Loading more activity…`} className="sr-only">
            <Trans>Loading more activity…</Trans>
          </span>
          <Skeleton
            aria-hidden="true"
            className="h-3 w-1/2"
            data-testid="prediction-activity-next-loading"
          />
        </>
      )}
    </div>
  );
}

function useActivityInfiniteScroll({
  hasNextPage,
  isFetchingNextPage,
  isError,
  onLoadNextPage,
}: ActivityPaginationProps) {
  const sentinelRef = useRef<HTMLDivElement>(null);
  const isBlockedRef = useRef(isFetchingNextPage || isError);
  const isIntersectingRef = useRef(false);
  const onLoadNextPageRef = useRef(onLoadNextPage);

  useEffect(() => {
    isBlockedRef.current = isFetchingNextPage || isError;
    onLoadNextPageRef.current = onLoadNextPage;
  }, [isError, isFetchingNextPage, onLoadNextPage]);

  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (sentinel === null || !hasNextPage || isError) return;
    const observer = new IntersectionObserver((entries) => {
      isIntersectingRef.current = entries.some((entry) => entry.isIntersecting);
      if (isIntersectingRef.current && !isBlockedRef.current) {
        isBlockedRef.current = true;
        onLoadNextPageRef.current();
      }
    });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasNextPage, isError]);

  useEffect(() => {
    if (hasNextPage && !isFetchingNextPage && !isError && isIntersectingRef.current) {
      isBlockedRef.current = true;
      onLoadNextPageRef.current();
    }
  }, [hasNextPage, isError, isFetchingNextPage]);
  return sentinelRef;
}
