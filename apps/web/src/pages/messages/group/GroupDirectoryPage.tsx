// 群目录（ADR-0284 §5，SIGLA-2301；照稿 `web-group-directory*`，SIGLA-2319）：我的市场 / 官方 / 热门市场 / 社区四区，
// 空分区整段不出；四区全空且没有自选 / 持仓时整页空态。带 `q` 时同一页展示群搜索的完整结果（统一搜索 Groups 分组的 See all 进这里）。
// 「我的市场」= 自选 + 持仓对应的自动群（含虚群），走批量市场群接口；其余三区由服务端一次给出。排序 / 去重在内核 `groupDirectoryViewOf`。
import { useMemo, type ReactNode } from "react";
import { msg, ph } from "@lingui/core/macro";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { Link, useParams, useSearch } from "@tanstack/react-router";
import { ChevronRight, UsersRound } from "lucide-react";

import { useMasterAddress } from "@sigla/account";
import { usePerpSelectorEntries, usePerpsOpenPositions } from "@sigla/perps";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import {
  useDmInbox,
  useDmSession,
  useGroupDirectory,
  useGroupSearch,
  useMarketGroups,
  type GroupDiscoveryEntry,
  type GroupListAvatarView,
  type MarketGroupSummary,
} from "@sigla/social";
import {
  groupDirectoryViewOf,
  groupDiscoveryActivityOf,
  groupDiscoveryAvatarOf,
  groupDiscoveryJoined,
  groupDiscoveryOfficialChip,
  groupSearchQueryTooShort,
  marketGroupSummaryAvatarOf,
} from "@sigla/social/shell";
import { useSpotSelectorEntries, useSpotTokenSymbolByIndex } from "@sigla/spot";
import { PageHeader } from "@sigla/uikit";
import { cn } from "@sigla/uikit/lib/utils";
import { Button } from "@sigla/uikit/ui/button";

import { SidebarGroupAvatar } from "@/layout/sidebar/SidebarGroupAvatar";
import { useMinuteNow, useShortAge } from "@/platform/social/shortAge";

/** 「我的市场」一次最多问 20 个（ADR-0284 §5）。 */
const MY_MARKETS_LIMIT = 20;

const ROW_CLASS =
  "hover:bg-fill rounded-control text-foreground flex items-center gap-3 px-3 py-2.5 transition-colors";
const CHIP_CLASS = "text-caption bg-fill-2 rounded-control shrink-0 px-1.5";

/** 一行的内容（链接由调用方包）：头像 + 群名 + Official / Joined 字样 + 副行 + chevron。 */
function RowBody({
  avatar,
  name,
  officialChip,
  joined,
  meta,
  online,
}: {
  readonly avatar: GroupListAvatarView;
  readonly name: string;
  readonly officialChip: boolean;
  readonly joined: boolean;
  readonly meta: ReactNode;
  /** 在线数（只有「我的市场」有）；null = 不显示。 */
  readonly online: number | null;
}) {
  const { i18n } = useLingui();
  return (
    <>
      <SidebarGroupAvatar view={avatar} size={36} badgeSize={14} ringClassName="ring-card" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="text-body truncate font-medium">{name}</span>
          {officialChip && (
            <span className={cn(CHIP_CLASS, "text-info font-medium")}>
              <Trans>Official</Trans>
            </span>
          )}
          {joined && (
            <span className={cn(CHIP_CLASS, "text-muted-foreground")}>
              <Trans>Joined</Trans>
            </span>
          )}
        </span>
        <span className="text-caption text-muted-foreground flex min-w-0 items-center gap-1.5 overflow-hidden whitespace-nowrap">
          <span className="truncate">{meta}</span>
          {online !== null && (
            <>
              <span aria-hidden>·</span>
              <span className="bg-long size-1.5 shrink-0 rounded-full" aria-hidden />
              <span>{i18n._(msg({ message: `${ph({ count: online })} online` }))}</span>
            </>
          )}
        </span>
      </span>
      <ChevronRight className="text-muted-foreground size-4 shrink-0" aria-hidden />
    </>
  );
}

function MembersLabel({ count }: { readonly count: number }) {
  return <Plural value={count} one="# member" other="# members" />;
}

/** 目录分区行：成员数 · 近 24h 消息数；搜索结果行：来源 · 成员数 · 近 24h 消息数（为 0 给最后活跃）。 */
function GroupRow({
  group,
  locale,
  withOrigin,
  inboxGroupIds,
}: {
  readonly group: GroupDiscoveryEntry;
  readonly locale: string;
  readonly withOrigin: boolean;
  readonly inboxGroupIds: ReadonlySet<string>;
}) {
  const { i18n } = useLingui();
  const nowMs = useMinuteNow();
  const shortAge = useShortAge();
  const activity = groupDiscoveryActivityOf(group);
  const parts: ReactNode[] = [];
  if (withOrigin)
    parts.push(
      group.origin === "asset" ? (
        <Trans key="origin">Market</Trans>
      ) : group.origin === "outcome" ? (
        <Trans key="origin" context="market-kind">
          Outcome
        </Trans>
      ) : (
        <Trans key="origin">Community</Trans>
      ),
    );
  parts.push(<MembersLabel key="members" count={group.memberCount} />);
  if (activity.kind === "messages24h")
    parts.push(
      <Plural
        key="activity"
        value={activity.count}
        one="# message · 24h"
        other="# messages · 24h"
      />,
    );
  else if (withOrigin)
    parts.push(
      <span key="activity">
        {i18n._(msg({ message: `Active ${ph({ time: shortAge(activity.at, nowMs) })} ago` }))}
      </span>,
    );
  return (
    <Link
      to="/$locale/groups/$groupId"
      params={{ locale, groupId: group.groupId }}
      className={ROW_CLASS}
      data-testid={`group-directory-row-${group.groupId}`}
    >
      <RowBody
        avatar={groupDiscoveryAvatarOf(group)}
        name={group.name}
        officialChip={groupDiscoveryOfficialChip(group)}
        joined={groupDiscoveryJoined(group, inboxGroupIds)}
        meta={parts.flatMap((part, index) => (index === 0 ? [part] : [" · ", part]))}
        online={null}
      />
    </Link>
  );
}

/** 我的市场行：虚群 = 「No one yet · Join first」；已落地 = 成员数 · 在线数。 */
function MarketRow({
  summary,
  joined,
  locale,
}: {
  readonly summary: MarketGroupSummary;
  readonly joined: boolean;
  readonly locale: string;
}) {
  const virtual = summary.state === "virtual";
  const body = (
    <RowBody
      avatar={marketGroupSummaryAvatarOf(summary)}
      name={summary.name ?? summary.market}
      officialChip={false}
      joined={joined}
      meta={
        virtual ? (
          <Trans>No one yet · Join first</Trans>
        ) : (
          <MembersLabel count={summary.memberCount} />
        )
      }
      online={virtual || summary.state === "archived" ? null : summary.onlineCount}
    />
  );
  return summary.groupId === null ? (
    <Link
      to="/$locale/groups/market/$market"
      params={{ locale, market: summary.market }}
      className={ROW_CLASS}
      data-testid={`group-directory-market-${summary.market}`}
    >
      {body}
    </Link>
  ) : (
    <Link
      to="/$locale/groups/$groupId"
      params={{ locale, groupId: summary.groupId }}
      className={ROW_CLASS}
      data-testid={`group-directory-market-${summary.market}`}
    >
      {body}
    </Link>
  );
}

/** 一个分区；空分区整段不画（稿：空分区不出、也不写空文案）。 */
function Section({
  title,
  children,
}: {
  readonly title: string | null;
  readonly children: ReactNode[];
}) {
  if (children.length === 0) return null;
  return (
    <section aria-label={title ?? undefined} className="flex flex-col gap-1">
      {title !== null && (
        <h2 className="text-label text-muted-foreground px-3 pb-1 font-normal">{title}</h2>
      )}
      {children}
    </section>
  );
}

/** 我的市场：自选 + 持仓（perp 收藏、spot 收藏、perp 持仓），解析成市场引用后批量查群。 */
function useMyMarkets(): readonly string[] {
  const masterAddress = useMasterAddress();
  const perps = usePerpSelectorEntries(ACTIVE_MARKET_DATA_DEMAND, {
    tokenSymbolByIndex: useSpotTokenSymbolByIndex(ACTIVE_MARKET_DATA_DEMAND),
  });
  const spot = useSpotSelectorEntries(ACTIVE_MARKET_DATA_DEMAND);
  const positions = usePerpsOpenPositions(masterAddress, ACTIVE_MARKET_DATA_DEMAND).data;
  return useMemo(() => {
    const markets: string[] = [];
    const add = (market: string) => {
      if (markets.includes(market) || markets.length >= MY_MARKETS_LIMIT) return;
      markets.push(market);
    };
    for (const position of positions ?? []) add(`perp:${position.market.coin}`);
    for (const entry of perps.entries)
      if (entry.facets.isFavorite) add(`perp:${entry.market.coin}`);
    for (const entry of spot.entries)
      if (entry.facets.isFavorite) add(`spot:${entry.market.tokenId}`);
    return markets;
  }, [positions, perps.entries, spot.entries]);
}

export function GroupDirectoryPage() {
  const { t, i18n } = useLingui();
  const { q } = useSearch({ from: "/$locale/groups_/discover" });
  const { locale } = useParams({ from: "/$locale" });
  const query = q?.trim() ?? "";
  const searching = query !== "" && !groupSearchQueryTooShort(query);
  const search = useGroupSearch(query, searching);
  const directory = useGroupDirectory(!searching);
  const myMarkets = useMyMarkets();
  const markets = useMarketGroups(myMarkets, !searching);
  const session = useDmSession();
  const inbox = useDmInbox(session, ACTIVE_MARKET_DATA_DEMAND);
  const joinedGroupIds = new Set(
    inbox.groups
      .map((group) => group.groupId)
      .filter((groupId): groupId is string => typeof groupId === "string"),
  );
  const view = groupDirectoryViewOf({
    myMarkets,
    summaries: markets.items,
    directory: directory.directory,
  });
  const resultsFor = i18n._(msg({ message: `Results for “${ph({ query })}”` }));

  return (
    <main data-template="index" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <PageHeader
        title={searching ? t`Groups` : t`Discover groups`}
        subtitle={searching ? resultsFor : undefined}
      />
      {!searching && view.empty ? (
        <div
          data-testid="group-directory-empty"
          className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center"
        >
          <span className="bg-fill-2 text-muted-foreground flex size-12 items-center justify-center rounded-full">
            <UsersRound className="size-5.5" aria-hidden />
          </span>
          <span className="text-body text-foreground">
            <Trans>No groups to show yet.</Trans>
          </span>
          <span className="text-caption text-muted-foreground max-w-[360px]">
            <Trans>Favorite or trade a market to see its group here.</Trans>
          </span>
          <Button asChild type="button" size="small" variant="outline">
            <Link to="/$locale/markets" params={{ locale }}>
              <Trans>Browse markets</Trans>
            </Link>
          </Button>
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="flex max-w-[760px] min-w-0 flex-col gap-6 px-6 pt-4 pb-8">
            {searching ? (
              <>
                <div className="flex items-center gap-2">
                  <span className="text-label text-muted-foreground flex-1">
                    {search.items.length > 0 && (
                      <Plural value={search.items.length} one="# group" other="# groups" />
                    )}
                  </span>
                  <Link
                    to="/$locale/groups/discover"
                    params={{ locale }}
                    className="text-label text-primary"
                    data-testid="group-directory-browse-all"
                  >
                    <Trans>Browse all groups</Trans>
                  </Link>
                </div>
                <Section title={null}>
                  {search.items.map((group) => (
                    <GroupRow
                      key={group.groupId}
                      group={group}
                      locale={locale}
                      inboxGroupIds={joinedGroupIds}
                      withOrigin
                    />
                  ))}
                </Section>
                {search.status !== "ready" && search.status !== "error" && (
                  <p className="text-body text-muted-foreground px-3 py-2">
                    <Trans>Searching…</Trans>
                  </p>
                )}
                {search.status === "ready" && search.items.length === 0 && (
                  <p className="text-body text-muted-foreground px-3 py-2">
                    <Trans>No groups found</Trans>
                  </p>
                )}
                {search.status === "error" && (
                  <p className="text-body text-muted-foreground px-3 py-2">
                    <Trans>Couldn’t load groups. Try again.</Trans>
                  </p>
                )}
              </>
            ) : (
              <>
                <Section title={t`My markets`}>
                  {view.myMarkets.map((summary) => (
                    <MarketRow
                      key={summary.market}
                      summary={summary}
                      joined={summary.groupId !== null && joinedGroupIds.has(summary.groupId)}
                      locale={locale}
                    />
                  ))}
                </Section>
                <Section title={t`Official`}>
                  {view.official.map((group) => (
                    <GroupRow
                      key={group.groupId}
                      inboxGroupIds={joinedGroupIds}
                      group={group}
                      locale={locale}
                      withOrigin={false}
                    />
                  ))}
                </Section>
                <Section title={t`Popular markets`}>
                  {view.hot.map((group) => (
                    <GroupRow
                      key={group.groupId}
                      inboxGroupIds={joinedGroupIds}
                      group={group}
                      locale={locale}
                      withOrigin={false}
                    />
                  ))}
                </Section>
                <Section title={t`Community`}>
                  {view.community.map((group) => (
                    <GroupRow
                      key={group.groupId}
                      inboxGroupIds={joinedGroupIds}
                      group={group}
                      locale={locale}
                      withOrigin={false}
                    />
                  ))}
                </Section>
                {directory.status === "error" && (
                  <p className="text-body text-muted-foreground px-3 py-2">
                    <Trans>Couldn’t load the group directory. Try again.</Trans>
                    <Button type="button" size="small" variant="link" onClick={directory.reload}>
                      <Trans>Try again</Trans>
                    </Button>
                  </p>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </main>
  );
}
