// 观察点库（SIG-211，spec §14.9，ADR-0337 决定 9）——`/{locale}/strategies/observations`，策略列表页头的 Observations 进入。
// 所有者级、只放自定义观察点（内置的不在这里），名下各条策略都能取用。版式：左列表（名字 + 白话一行，尾部「N strategies」，有策略能
// 更新到新版的标「Update available」）、右详情（说明 / Gives / Reads / Latest + Used by）。新建 / 修改只经 AI：页头 New with AI、
// 详情 Edit with AI 都回 Bot 对话；代码只读，收进详情 ⋯ → View code。说明一律收进 ⓘ（本页只一个）。稿 `web-observations` 只当参考
//（ADR-0359）。
import { useLingui } from "@lingui/react/macro";
import { Link, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { Bot, ChevronLeft, Eye } from "lucide-react";

import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import {
  useCustomObservations,
  type CustomObservationListItem,
  type StrategyOwnerSession,
} from "@sigla/strategy";
import { observationHasUpdate, observationStrategyCount } from "@sigla/strategy/shell";
import { ListRow, PageHeader, Panel } from "@sigla/uikit";
import { Badge } from "@sigla/uikit/ui/badge";
import { Button } from "@sigla/uikit/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@sigla/uikit/ui/empty";
import { Skeleton } from "@sigla/uikit/ui/skeleton";

import { useOpenLoginDialog } from "@/platform/auth/loginDialogStore";
import { useBotOwnerSession } from "@/platform/bot/useBotOwnerSession";
import { InfoTip } from "@/platform/strategy/StrategyBadges";

import { StrategyErrorView, StrategyGuestView, StrategyLoadingView } from "../StrategyChrome";
import { ObservationDetail } from "./ObservationDetail";
import { StrategyCount } from "./ObservationParts";

const DEMAND = ACTIVE_MARKET_DATA_DEMAND;

function BackToStrategies() {
  const { t } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  return (
    <Button asChild variant="ghost" size="small" iconOnly>
      <Link
        to="/$locale/strategies"
        params={{ locale }}
        aria-label={t`Back to strategies`}
        title={t`Strategies`}
      >
        <ChevronLeft aria-hidden="true" />
      </Link>
    </Button>
  );
}

/** 新建只经 AI：去 Bot 首页（进最近用的 Bot），描述想看的信号。 */
function NewWithAi({ variant }: { readonly variant: "primary" | "secondary" }) {
  const { t } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  return (
    <Button asChild variant={variant} leftIcon={<Bot aria-hidden="true" />}>
      <Link to="/$locale/bot" params={{ locale }} data-testid="observation-new-with-ai">
        {t`New with AI`}
      </Link>
    </Button>
  );
}

export function ObservationsPage() {
  const { t } = useLingui();
  const { session } = useBotOwnerSession();
  const openLogin = useOpenLoginDialog();
  return (
    <main className="flex min-h-0 flex-1 flex-col overflow-y-auto" data-testid="observations-page">
      <div className="bg-card sticky top-0 z-5">
        <PageHeader
          leading={<BackToStrategies />}
          title={
            <span className="flex items-center gap-1.5">
              {t`Observations`}
              <InfoTip
                label={t`About observations`}
                title={t`Your observations`}
                points={[
                  t`Signals AI wrote from your own trading ideas. Any of your strategies can use them.`,
                  t`Each strategy version keeps the copy it was saved with. Updating to a newer one saves a new version.`,
                ]}
              />
            </span>
          }
          actions={session ? <NewWithAi variant="secondary" /> : null}
        />
      </div>
      {session === undefined ? (
        <StrategyLoadingView />
      ) : session === null ? (
        <StrategyGuestView onLogin={() => openLogin()} />
      ) : (
        <ObservationsContent session={session} />
      )}
    </main>
  );
}

function ObservationsContent({ session }: { readonly session: StrategyOwnerSession }) {
  const { t } = useLingui();
  const { id } = useSearch({ from: "/$locale/strategies_/observations" });
  const navigate = useNavigate({ from: "/$locale/strategies/observations" });
  const observations = useCustomObservations(session, DEMAND);

  if (observations.isError && observations.data === undefined) {
    return (
      <StrategyErrorView
        title={t`Couldn’t load your observations`}
        onRetry={() => void observations.refetch()}
      />
    );
  }
  if (observations.data === undefined) {
    return (
      <div
        className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] items-start gap-4 px-6 pt-4 pb-8"
        data-testid="observations-loading"
      >
        <Skeleton className="h-64 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }
  const items = observations.data;
  if (items.length === 0) return <ObservationsEmpty />;
  const selected = items.find((item) => item.id === id) ?? items[0]!;
  const select = (item: CustomObservationListItem) =>
    void navigate({ search: { id: item.id }, replace: true });

  return (
    <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] items-start gap-4 px-6 pt-4 pb-8">
      <Panel
        flush
        title={t`Your observations`}
        actions={<span className="text-muted-foreground text-label">{items.length}</span>}
        data-testid="observations-list"
      >
        <div className="flex flex-col gap-0.5 p-1">
          {items.map((item) => (
            <ObservationRow
              key={item.id}
              item={item}
              selected={item.id === selected.id}
              onSelect={() => select(item)}
            />
          ))}
        </div>
      </Panel>
      <ObservationDetail key={selected.id} session={session} item={selected} />
    </div>
  );
}

function ObservationRow({
  item,
  selected,
  onSelect,
}: {
  readonly item: CustomObservationListItem;
  readonly selected: boolean;
  readonly onSelect: () => void;
}) {
  const { t } = useLingui();
  return (
    <ListRow
      asChild
      selected={selected}
      className="text-left"
      title={item.name}
      description={item.description}
      trailing={
        <>
          {observationHasUpdate(item) ? <Badge color="orange">{t`Update available`}</Badge> : null}
          <StrategyCount count={observationStrategyCount(item)} />
        </>
      }
    >
      {/* eslint-disable-next-line no-restricted-syntax -- ListRow asChild 要一个空的可点元素承接整行样式（见 ListRow 注释）；uikit Button 自带高度与内边距，会和行样式打架 */}
      <button
        type="button"
        aria-label={item.name}
        aria-pressed={selected}
        onClick={onSelect}
        data-testid="observation-row"
      />
    </ListRow>
  );
}

function ObservationsEmpty() {
  const { t } = useLingui();
  return (
    <div className="flex flex-1 items-center justify-center p-6" data-testid="observations-empty">
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Eye />
          </EmptyMedia>
          <EmptyTitle>{t`No custom observations yet`}</EmptyTitle>
          <EmptyDescription>{t`Describe a signal you watch and AI turns it into one.`}</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <NewWithAi variant="primary" />
        </EmptyContent>
      </Empty>
    </div>
  );
}
