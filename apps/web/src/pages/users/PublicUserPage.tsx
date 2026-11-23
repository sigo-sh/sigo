// 个人主页（SIGLA-2089，ADR-0247）：左栏资料卡、右栏交易表现，本人与他人共用一页。
//   · 本人：编辑资料 + 分享；交易表现恒可见，未公开标「仅你可见」。
//   · 他人：关注 / 问 Bot / 更多；对方未公开显示占位（不读 HL）。
// 地址只在「公开」（或本人）时才有；交易表现由 `ProfileTrading` 按地址直读 HL。
import { useEffect } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { Link, useNavigate, useParams } from "@tanstack/react-router";

import type { Address } from "@sigla/shared-kernel";
import { Skeleton } from "@sigla/uikit/ui/skeleton";
import { usePublicUserProfile, useUserProfile, useUserSession } from "@sigla/users";

import { isTestnet } from "@/platform/shell/env";
import { publicUserSource } from "@/platform/users/publicUserSource";
import { recordRecentTrader } from "@/platform/users/recentTradersStore";

import { ProfileActions } from "./profile/ProfileActions";
import { ProfileCard } from "./profile/ProfileCard";
import { ProfileTrading } from "./profile/ProfileTrading";
import { PublicUserFailure } from "./PublicUserFailure";

export function PublicUserPage() {
  if (!isTestnet)
    return (
      <main className="flex flex-col items-start gap-4 p-4">
        <p role="alert" data-testid="public-user-environment-error">
          <Trans>Public profiles are only available on testnet.</Trans>
        </p>
        <Link to="/">
          <Trans>Back</Trans>
        </Link>
      </main>
    );
  return <PublicUserContent />;
}

function PublicUserContent() {
  const { t } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const { userId = "" } = useParams({ strict: false });
  const navigate = useNavigate();
  const source = publicUserSource();
  const query = usePublicUserProfile(source, userId);
  const snapshot = useUserSession();
  const own = useUserProfile();
  const user = query.data;
  const isSelf =
    snapshot.sessionPresent &&
    snapshot.apiOrigin === source.apiOrigin &&
    snapshot.userId === userId;
  // 本人恒见地址与数据（读自己的资料，含开关）；他人以 server 是否下发地址为准（ADR-0247 决策 3）。
  const address = (isSelf ? own.profile?.walletAddress : user?.walletAddress) as
    Address | undefined;
  const statsPublic = isSelf ? own.profile?.showTradingStats === true : address !== undefined;
  const bio = isSelf ? (own.profile?.bio ?? null) : (user?.bio ?? null);
  const showTrading = address !== undefined && (isSelf || statsPublic);

  // 进入他人主页即记一条「最近看过」（本机、去重、最多 10；自己不算）。
  const recentUserId = user?.userId;
  const recentUsername = user?.username;
  const recentDisplayName = user?.displayName;
  const recentAvatar = user?.avatar;
  useEffect(() => {
    if (isSelf || recentUserId === undefined) return;
    void recordRecentTrader({
      userId: recentUserId,
      address: address ?? null,
      username: recentUsername ?? null,
      displayName: recentDisplayName ?? null,
      leaderboardName: null,
      avatar: recentAvatar ?? null,
    });
  }, [address, recentAvatar, recentDisplayName, isSelf, recentUserId, recentUsername]);

  return (
    <main
      data-testid="public-user-page"
      className="mx-auto flex w-full max-w-[1160px] flex-col items-start gap-8 px-(--page-x) py-8 lg:flex-row"
    >
      {query.isPending && (
        <p role="status" data-testid="public-user-loading">
          <Trans>Loading profile…</Trans>
        </p>
      )}
      {query.isError && (
        <PublicUserFailure
          error={query.error}
          onRetry={() => {
            void query.refetch();
          }}
        />
      )}
      {user && !query.isError && (
        <>
          <ProfileCard
            user={user}
            bio={bio}
            address={statsPublic ? address : undefined}
            actions={
              <ProfileActions
                key={user.userId}
                userId={user.userId}
                username={user.username}
                apiOrigin={source.apiOrigin}
                address={isSelf ? undefined : address}
              />
            }
          />
          <section aria-label={t`Trading performance`} className="min-w-0 flex-1 self-stretch">
            {showTrading ? (
              <ProfileTrading
                address={address}
                isSelf={isSelf}
                onlyYou={isSelf && !statsPublic}
                onChatWithBot={() => void navigate({ to: "/$locale/bot", params: { locale } })}
              />
            ) : isSelf ? (
              // 本人资料没读到（未就绪 / 出错）时不能冒充「对方未公开」：读档中给加载态，出错留空（刷新会重读）。
              own.loading ? (
                <Skeleton data-testid="profile-trading-loading" className="h-64 w-full" />
              ) : null
            ) : (
              <div
                data-testid="profile-stats-locked"
                className="bg-fill rounded-container flex flex-col items-center gap-2 px-6 py-12 text-center"
              >
                <span className="text-headline font-semibold">
                  <Trans>Trading stats are private</Trans>
                </span>
                <span className="text-body text-muted-foreground">
                  <Trans>@{user.username} keeps their wallet and positions to themselves.</Trans>
                </span>
              </div>
            )}
          </section>
        </>
      )}
    </main>
  );
}
