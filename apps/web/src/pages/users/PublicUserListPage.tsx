import { Trans } from "@lingui/react/macro";
import { Link, Navigate, useParams } from "@tanstack/react-router";

import { Button } from "@sigla/uikit/ui/button";
import { Empty, EmptyDescription } from "@sigla/uikit/ui/empty";
import { usePublicUserFollows, type FollowDirection } from "@sigla/users";

import { PublicUserAvatar } from "@/account";
import { useLocalizedPath } from "@/platform/routing/useLocalizedPath";
import { isTestnet } from "@/platform/shell/env";
import { publicUserSource } from "@/platform/users/publicUserSource";

import { PublicUserFailure } from "./PublicUserFailure";

export function PublicUserListPage() {
  const { userId = "", direction } = useParams({ strict: false });
  const localize = useLocalizedPath();
  if (!isTestnet) return <Navigate to="/" />;
  if (direction !== "following" && direction !== "followers")
    return (
      <PublicUserFailure
        kind="not-found"
        onRetry={() => {
          window.location.href = localize("/");
        }}
      />
    );
  return (
    <PublicUserListContent key={`${userId}:${direction}`} userId={userId} direction={direction} />
  );
}

function PublicUserListContent({
  userId,
  direction,
}: {
  userId: string;
  direction: FollowDirection;
}) {
  const { locale } = useParams({ from: "/$locale" });
  const query = usePublicUserFollows(publicUserSource(), userId, direction);
  const items = query.data?.items ?? [];
  return (
    <main
      data-testid="public-user-list-page"
      className="mx-auto flex w-full max-w-[640px] flex-col gap-4 p-4"
    >
      <h1 className="text-headline font-medium">
        {direction === "following" ? <Trans>Following</Trans> : <Trans>Followers</Trans>}
      </h1>
      <Button variant="secondary" asChild>
        <Link
          to="/$locale/users/$userId"
          params={{ locale, userId }}
          data-testid="public-user-list-profile"
        >
          <Trans>View Profile</Trans>
        </Link>
      </Button>
      <Button
        variant="secondary"
        data-testid="public-user-list-refresh"
        loading={query.isRefetching}
        onClick={() => {
          void query.refresh();
        }}
      >
        <Trans>Refresh</Trans>
      </Button>
      {query.isPending && (
        <p role="status" data-testid="public-user-list-loading">
          <Trans>Loading users…</Trans>
        </p>
      )}
      {query.isError && !query.isFetchNextPageError && (
        <PublicUserFailure
          error={query.error}
          onRetry={() => {
            void query.refresh();
          }}
        />
      )}
      {!query.isError && query.data && items.length === 0 && (
        <Empty data-testid="public-user-list-empty">
          <EmptyDescription>
            <Trans>No users yet.</Trans>
          </EmptyDescription>
        </Empty>
      )}
      <ul className="flex flex-col gap-2" aria-busy={query.isFetching}>
        {items.map(({ user }) => (
          <li key={user.userId}>
            <Link
              to="/$locale/users/$userId"
              params={{ locale, userId: user.userId }}
              data-testid={`public-user-list-${user.userId}`}
              className="bg-card hover:bg-fill-2 focus-visible:ring-ring rounded-container flex min-w-0 items-center gap-3 p-4 focus-visible:ring-2"
            >
              <PublicUserAvatar avatar={user.avatar} />
              <div className="min-w-0 flex-1">
                <p className="font-medium break-words">{user.displayName ?? user.username}</p>
                <p className="text-muted-foreground break-all">{`@${user.username}`}</p>
              </div>
            </Link>
          </li>
        ))}
      </ul>
      {query.isFetchNextPageError && (
        <p role="alert" data-testid="public-user-list-page-error">
          <Trans>Couldn’t load more users. Try again.</Trans>
        </p>
      )}
      {query.hasNextPage && (
        <Button
          variant="secondary"
          data-testid="public-user-list-more"
          loading={query.isFetchingNextPage}
          disabled={query.isRefetching}
          onClick={() => {
            void query.loadMore();
          }}
        >
          {query.isFetchNextPageError ? <Trans>Retry</Trans> : <Trans>Load more</Trans>}
        </Button>
      )}
      {query.data && items.length > 0 && !query.hasNextPage && (
        <p role="status" data-testid="public-user-list-end">
          <Trans>You’ve reached the end.</Trans>
        </p>
      )}
    </main>
  );
}
