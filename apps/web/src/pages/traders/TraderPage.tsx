// 交易员页（SIGLA-2110 / ADR-0251）：任意 HL 地址都有页面，与 mobile `/traders/<address>` 对称。
// `/traders/<address>` 先做地址身份反查：命中公开交易表现的用户 → replace 到 `/users/<userId>`；
// 否则渲染匿名页头（标题 = Leaderboard 名，没有则短地址；Not on Sigla；可复制地址；上榜排名；首笔成交月份）。
// 交易数据由客户端按地址直读 HL；server 只回答「这个地址可以显示成谁」。
// 匿名页不受个人主页能力开关限制（mainnet / 桌面可见）；身份层（关注、用户资料）仍由 `/users` 屏把关。
import { useEffect } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { useParams } from "@tanstack/react-router";

import { useLeaderboardTraderRank } from "@sigla/leaderboard";
import { useFirstFillAt } from "@sigla/perps";
import {
  ACTIVE_MARKET_DATA_DEMAND,
  isValidAddress,
  normalizeAddress,
  shortenAddress,
  type Address,
} from "@sigla/shared-kernel";
import { usePublicUserByAddress } from "@sigla/users";

import { useNavigate } from "@/platform/routing/useNavigate";
import { publicUserSource } from "@/platform/users/publicUserSource";
import { recordRecentTrader } from "@/platform/users/recentTradersStore";

import { ProfileTrading } from "../users/profile/ProfileTrading";
import { TraderActions } from "./profile/TraderActions";
import { TraderCard } from "./profile/TraderCard";
import { TraderLinkErrorPage } from "./TraderLinkErrorPage";

const DEMAND = ACTIVE_MARKET_DATA_DEMAND;

export function TraderPage() {
  const { address = "" } = useParams({ strict: false });
  if (!isValidAddress(address)) return <TraderLinkErrorPage />;
  return <TraderContent address={normalizeAddress(address)} />;
}

function TraderContent({ address }: { readonly address: Address }) {
  const navigate = useNavigate();
  const lookup = usePublicUserByAddress(publicUserSource(), address);
  const userId = lookup.data?.userId;

  // 命中公开用户：同一个交易员只有个人主页这一张脸。
  useEffect(() => {
    if (userId === undefined) return;
    navigate(`/users/${userId}`, { replace: true });
  }, [navigate, userId]);

  if (lookup.isPending || userId !== undefined) {
    return (
      <main
        data-testid="trader-page"
        className="mx-auto flex w-full max-w-[1160px] flex-col items-start gap-8 px-(--page-x) py-8 lg:flex-row"
      >
        <p role="status" data-testid="trader-loading" className="text-label text-muted-foreground">
          <Trans>Loading trader…</Trans>
        </p>
      </main>
    );
  }

  // 反查失败也按匿名地址展示：不把网络错误伪装成「这个地址是某人」。
  return <AnonymousTraderPage address={address} />;
}

function AnonymousTraderPage({ address }: { readonly address: Address }) {
  const { t } = useLingui();
  const navigate = useNavigate();
  const firstFill = useFirstFillAt(address, DEMAND);
  const ranked = useLeaderboardTraderRank(address);
  const title = ranked?.row.displayName ?? shortenAddress(address);

  // 进入匿名交易员页即记一条「最近看过」（本机、去重、最多 10）；榜单名到齐后合并更新。
  const leaderboardName = ranked?.row.displayName ?? null;
  useEffect(() => {
    void recordRecentTrader({
      userId: null,
      address,
      username: null,
      displayName: null,
      leaderboardName,
      avatar: null,
    });
  }, [address, leaderboardName]);

  return (
    <main
      data-testid="trader-page"
      className="mx-auto flex w-full max-w-[1160px] flex-col items-start gap-8 px-(--page-x) py-8 lg:flex-row"
    >
      <TraderCard
        address={address}
        title={title}
        rank={ranked?.rank}
        firstTradeAt={firstFill.data ?? undefined}
        actions={<TraderActions address={address} />}
      />
      <section aria-label={t`Trading performance`} className="min-w-0 flex-1 self-stretch">
        <ProfileTrading
          address={address}
          isSelf={false}
          onlyYou={false}
          emptyVariant="address"
          onChatWithBot={() => navigate("/bot")}
        />
      </section>
    </main>
  );
}
