import { useState, type ReactElement, type ReactNode } from "react";
import { Trans } from "@lingui/react/macro";
import { Clock, Droplets, TrendingUp } from "lucide-react";

import {
  useEventBySlug,
  useLiveProbability,
  usePriceHistories,
  type EventDetailView,
  type PriceHistoryInterval,
} from "@sigla/prediction";
import {
  chartTokenIds,
  formatChancePercent,
  formatEndDate,
  formatVolume,
  priceHistoryDelta,
  projectDetailView,
  projectHoldersColumns,
  projectHoldersSettlement,
  projectMarketLifecycle,
  projectProbabilitySeries,
} from "@sigla/prediction/shell";
import { cn } from "@sigla/uikit";
import { Badge } from "@sigla/uikit/ui/badge";
import { LogoLoading } from "@sigla/uikit/ui/logo-loading";
import { ToggleGroup, ToggleGroupItem } from "@sigla/uikit/ui/toggle-group";

import { useLocaleLang } from "@/platform/i18n/localeStore";

import { useCategoryLabels } from "../categoryCopy";
import { PredictionNav } from "../PredictionNav";
import { PredThumb } from "../PredThumb";
import { ChartBox, ChartEmpty, ChartPending } from "./chart/ChartBox";
import { ProbabilityChart } from "./chart/ProbabilityChart";
import { DiscussionBlock } from "./discussion/DiscussionBlock";
import { MarketClosedCard } from "./MarketClosedCard";
import { OutcomeList } from "./OutcomeList";
import {
  DEFAULT_TIMEFRAME,
  formatDelta,
  outcomeSideLabel,
  stalePanelClass,
  TIMEFRAMES,
} from "./predictionDetailViewModel";
import { PredictionTicket, type TicketSide } from "./trading/PredictionTicket";
import { UpDownDetailBody } from "./UpDownDetailBody";

interface PredictionDetailPageProps {
  readonly eventSlug: string;
}

/**
 * PredictionDetailPage — `/prediction/{eventSlug}` 详情页（ADR-0065 决策 5，PRD 面详规 B）。
 *
 * 概率历史图（CLOB `/prices-history` 真实数据 + 时间框切换）+ 可选 outcome 列表 + 下单票据。
 * 票据 = **Phase-2a 草稿面**（估算真实、但不提交/不签名，见 `PredictionTicket`）。冷启动 loading 不白屏、
 * 未命中渲空态。讨论区 Phase-2 省略。
 *
 * **三态分辨**（Addendum 12）——这一处是「切窗不再整页 Loading」的落地点：
 * - `isLoading`（没有任何数据）→ 整页 spinner。**只有首次进页会走到这里**。
 * - `isPlaceholderData`（屏上是上一窗的数据）→ 照常渲 body，但整块标成在刷新且不可交互
 *   （`stalePanelClass`）。
 * - `data === null`（真的没这个 event）→ 空态。keepPreviousData 之后这一支要与上面两支分清：
 *   它是**取回来了、就是没有**，不是「还没取」。
 */
export function PredictionDetailPage({ eventSlug }: PredictionDetailPageProps): ReactElement {
  const locale = useLocaleLang();
  const { data: event, isLoading, isPlaceholderData } = useEventBySlug(eventSlug, locale);
  const detail = event ? projectDetailView(event) : null;

  return (
    <main className="bg-background min-h-[calc(100vh-var(--app-header-h,0px))] overflow-auto">
      <div className="mx-auto flex max-w-[1300px] flex-col gap-4 px-[22px] py-5 pb-[60px]">
        {/* 三面共享的固定顶部 chrome（ADR-0065 A-15）——A-14 时这里只挂分类条，结果它在列表页落
            `top:151`、本页落 `top:74`，点一下跳 77px。
            **必须在下面三态分支之外**——它是删掉返回按钮后本页唯一的出口，
            not-found / 加载态下也得在，否则那两态是死路。
            `"none"` = 一个都不高亮：详情页不属于任何分类。 */}
        <PredictionNav activeCategory="none" />
        {isLoading ? (
          /* `data-testid` 是**判据本身**，不是顺手加的：本页范围内 `LogoLoading` 有两处
             （这里 + 盘口 ladder 的冷启动），而「切窗不许出整页 loading」必须只认这一处
             ——按 `role="status"` 泛匹配会把盘口那份合法的冷启动一起算进来（e2e 当场红过）。 */
          <div
            className="flex min-h-[50vh] items-center justify-center"
            data-testid="detail-page-loading"
          >
            <LogoLoading />
          </div>
        ) : detail ? (
          detail.kind === "updown" ? (
            /* 🔴 锚（选中哪个窗）的真相源是 **URL 的 eventSlug**，不是 `detail.slug`：
               placeholder 期间 `detail` 还是上一窗，跟着它走的话切换条要等 ~300ms 才移动选中态
               ——而那正是用户刚点的那个控件。见 `UpDownDetailBody` 的 `anchorSlug`。 */
            <UpDownDetailBody detail={detail} anchorSlug={eventSlug} stale={isPlaceholderData} />
          ) : (
            <PredictionDetailBody detail={detail} stale={isPlaceholderData} />
          )
        ) : (
          <div className="text-muted-foreground text-body-lg py-[80px] text-center">
            <Trans>Market not found.</Trans>
          </div>
        )}
      </div>
    </main>
  );
}

/**
 * 详情主体——只在 detail 非空时挂载，故数据 hook 恒拿到真实 headline token（无空 token 订阅）。
 *
 * `stale` = 屏上这份 detail 属于上一个 event（切详情页时的 placeholder 半拍）。binary 页**没有
 * 切换条**这种页内导航控件 ⇒ 整块（含标题）一起标，不留例外。
 */
function PredictionDetailBody({
  detail,
  stale,
}: {
  readonly detail: EventDetailView;
  readonly stale: boolean;
}): ReactElement {
  const locale = useLocaleLang();
  const [timeframe, setTimeframe] = useState<PriceHistoryInterval>(DEFAULT_TIMEFRAME);
  /** 与一级导航条同一份文案（`categoryCopy` 因此上提到区块根，ADR-0065 A-16.5）。 */
  const categoryLabels = useCategoryLabels();
  /**
   * 用户点选的那一侧（token）。**null = 没点过 → 跟随 headline 的 Yes 侧**——不把 prop 拷进 state，
   * 故 event 重取（价变 / 候选换序）不会留下陈旧选中；选中的 token 若真的没了也自动回落 headline。
   */
  const [pickedTokenId, setPickedTokenId] = useState<string | null>(null);
  const pickedRow =
    pickedTokenId === null
      ? null
      : (detail.outcomes.find(
          (row) => row.yes.tokenId === pickedTokenId || row.no.tokenId === pickedTokenId,
        ) ?? null);
  const activeRow = pickedRow ?? detail.headline;
  const activeTokenId =
    pickedRow !== null && pickedTokenId !== null ? pickedTokenId : detail.headline.yes.tokenId;

  // 一发批量拿全部要画的腿（binary = Yes 一条；multi = 剔已结算后 top 4）——非 N 次并发。
  // `isLoading` 是**空点集分辨不出**的那件事：没它就只能把加载中渲成「没有历史」（A-17）。
  const { series: histories, isLoading: historiesLoading } = usePriceHistories(
    chartTokenIds(detail),
    timeframe,
  );
  const liveHeadline = useLiveProbability(detail.headline.yes.tokenId);
  const headlineChance = liveHeadline ?? detail.headline.yes.price;

  const series = projectProbabilitySeries(detail, histories);
  // headline 行恒是 series[0]（chartRows 保序）；用它算区间涨跌。
  const headlineHistory = series[0]?.points ?? null;
  const deltaLabel = headlineHistory ? formatDelta(priceHistoryDelta(headlineHistory)) : null;
  const positive = headlineChance.gte(0.5);
  const endLabel = formatEndDate(detail.endDateIso, locale);
  /**
   * 票据两侧的名字走**与行内按钮同一条拼装**（`outcomeSideLabel`）——三档行上线后，同一场比赛会有
   * 4~8 条让分候选，它们的侧名逐字相同（`Spirit` / `MOUZ`）；票据只印裸侧名的话，用户在签名前
   * **无从确认签的是哪一条线**。侧线值本身由 domain 算完（`DetailOutcomeSide.line`），这里只取串。
   *
   * ⚠️ 这是本票对「下单票据零改动」的**一处有意偏离**：票据组件本身不动（它本就 label-agnostic），
   * 改的是壳喂给它的 label。
   */
  /**
   * tone 走 `activeRow.isYesNo`：真 Yes/No（含足球三向 ML 的 Yes/No 腿）固定不随冷暖轴翻转；
   * game 三档行的 moneyline 两队盘 / spread / total（两侧是队名或线值，非真 Yes/No）跟随
   * ——**不能只看 `.yes`/`.no` 字段名就假定要固定色**（ADR-0139 §10 / SIGLA-804）。
   */
  const ticketSides: readonly [TicketSide, TicketSide] = [
    {
      tokenId: activeRow.yes.tokenId,
      label: outcomeSideLabel(activeRow.tier, activeRow.yes),
      price: activeRow.yes.price,
      tone: activeRow.isYesNo ? "yes" : "long",
    },
    {
      tokenId: activeRow.no.tokenId,
      label: outcomeSideLabel(activeRow.tier, activeRow.no),
      price: activeRow.no.price,
      tone: activeRow.isYesNo ? "no" : "short",
    },
  ];

  /**
   * 侧栏该给票据还是结束卡（Addendum 11）。判据挂在**选中腿**上而非事件上——multi 事件里单条腿可以
   * 先结算（World Cup 淘汰候选 `closed:true` 而事件仍开着），官网实拍也是「结束卡跟着选中腿走」。
   *
   * 🔴 **刻意不订盘口**：普通盘上「盘口已死、`closed` 未翻」那段间隔从未被观测到，为它订一份
   * `/book` 要让**每个**详情页多付 REST + WS + `/trades` 播种三发（ADR-0065 A-11.2）。
   */
  const lifecycle = projectMarketLifecycle({
    isResolved: activeRow.isResolved,
    sides: ticketSides,
  });

  const staleClass = stalePanelClass(stale);
  const categoryLabel = detail.categoryKey === null ? null : categoryLabels[detail.categoryKey];
  /** 拆出来当具名占位符：`<Trans>{chanceText} chance</Trans>` 的 msgid 才是可读的。 */
  const chanceText = formatChancePercent(headlineChance);

  return (
    <div
      className={cn("flex flex-wrap items-start gap-4", staleClass)}
      aria-busy={stale || undefined}
    >
      {/* main column */}
      <div className="flex min-w-[340px] flex-1 flex-col gap-3.5">
        {/*
          顶卡：标题 + 图 + meta 全在这一张卡里（ADR-0065 A-16.2）。标题行从卡外收进来、
          下面那张独立的 `Volume / Liquidity / Ends` stat 卡随之删除——它的内容成了卡底那行 meta。
        */}
        <section
          className="bg-card rounded-container flex flex-col gap-2.5 px-[18px] py-4"
          data-testid="detail-chart-card"
        >
          <div className="flex items-start gap-3.5">
            <PredThumb imageUrl={detail.imageUrl} />
            <div className="min-w-0 flex-1">
              {/* 命中不了任何一级面 → 不渲徽标（A-16.5：不回落编造一个分类） */}
              {categoryLabel !== null && (
                <Badge color="brand" className="mb-1.5">
                  {categoryLabel}
                </Badge>
              )}
              <h2 className="text-foreground text-headline m-0 leading-[1.25] font-extrabold tracking-[-0.02em]">
                {detail.title}
              </h2>
            </div>
          </div>
          <div className="bg-border mt-0.5 mb-1 h-px" />

          {/*
            headline 只有 binary 出（A-16.3）：multi 的 top 候选读数已经在图例行 / 末端标签里，
            顶上再摆一个大字 = 同一份读数的重复——官方与稿在这一点上一致。
          */}
          {detail.kind === "binary" && (
            <div className="flex items-baseline gap-2.5">
              <span
                className={cn(
                  "text-headline font-extrabold tracking-[-0.02em] tabular-nums",
                  positive ? "text-long" : "text-short",
                )}
              >
                <Trans>{chanceText} chance</Trans>
              </span>
              {deltaLabel && (
                <span
                  className={cn(
                    "text-label font-mono font-bold tabular-nums",
                    deltaLabel.positive ? "text-long" : "text-short",
                  )}
                >
                  {deltaLabel.text}
                </span>
              )}
            </div>
          )}

          {/*
            图区**三态**（A-17）——与本页顶上那处 event 三态同一条纪律，这里原先漏了网：
            - `historiesLoading` = 首份还没到 → 转圈。
            - 有线 → 图。
            - 其余 = 取回来了、就是没有 → 空态文案。
            外框 `ChartBox` 恒高 ⇒ 三态之间与切时间框都不改变卡高（大佬报的跳动就在这）。
          */}
          <ChartBox>
            {historiesLoading ? (
              <ChartPending />
            ) : series.length > 0 ? (
              <ProbabilityChart series={series} positive={positive} />
            ) : (
              <ChartEmpty>
                <Trans>No price history available.</Trans>
              </ChartEmpty>
            )}
          </ChartBox>

          {/* 卡底：左 meta、右时间框（稿把段控从卡顶右挪到了这里） */}
          <div className="flex flex-wrap items-center gap-4 pt-0.5">
            <div className="text-muted-foreground text-label flex flex-wrap items-center gap-4 font-semibold">
              <MetaItem
                icon={<TrendingUp className="size-3.5" />}
                value={formatVolume(detail.volume)}
              >
                <Trans>Vol.</Trans>
              </MetaItem>
              <MetaItem
                icon={<Droplets className="size-3.5" />}
                value={formatVolume(detail.liquidity)}
              >
                <Trans>Liquidity</Trans>
              </MetaItem>
              {endLabel !== null && (
                <MetaItem
                  icon={<Clock className="size-3.5" />}
                  label={<Trans>Ends</Trans>}
                  value={endLabel}
                />
              )}
            </div>
            <ToggleGroup
              className="ml-auto"
              type="single"
              value={timeframe}
              onValueChange={(v) => v && setTimeframe(v as PriceHistoryInterval)}
              size="sm"
            >
              {TIMEFRAMES.map((tf) => (
                <ToggleGroupItem key={tf.interval} value={tf.interval}>
                  {tf.label}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </div>
        </section>

        <OutcomeList
          outcomes={detail.outcomes}
          activeTokenId={activeTokenId}
          onSelectSide={setPickedTokenId}
        />

        {/* discussion：照稿放在**主列内、outcomes 之下 / Rules 卡之上**（R-A4，稿
            `prediction-detail.jsx:1284-1286`）。Load more 与 WS 顶插会把下面的 Resolution 卡往下推
            ——PRD R5 显式接受，不加任何补偿。 */}
        <DiscussionBlock
          activityScope={
            stale
              ? null
              : {
                  eventId: detail.eventId,
                  eventSlug: detail.slug,
                  allowedConditionIds: detail.outcomes.map((outcome) => outcome.conditionId),
                  allowedAssetIds: [...detail.outcomeTokenIndex.keys()],
                  markets: detail.outcomes.map((row) => ({
                    id: row.marketId,
                    label: row.label,
                    assetIds: [row.yes.tokenId, row.no.tokenId],
                  })),
                }
          }
          stream={detail.commentStream}
          commentCount={detail.commentCount}
          tokenIndex={detail.outcomeTokenIndex}
          /* Top Holders 的锚 = **选中腿**（`pickedRow ?? headline`）——与下单票据 / 概率图高亮同一
             条腿，点 `OutcomeList` 换哪条就看哪条的榜。官网那颗市场下拉是同一语义的另一种控件，
             不复刻（ADR-0065 A-20.4）。 */
          holdersRef={projectHoldersColumns(detail, activeRow)}
          /* 结算态与侧栏用**同一条**通用判据（本 kind 没有窗口事实这条更早的信号）⇒ 两处天然同帧翻。 */
          holdersSettlement={projectHoldersSettlement({
            isResolved: activeRow.isResolved,
            sides: ticketSides,
          })}
          /* 只有 multi 有多条腿可选，而选中态长在 `OutcomeList` 上 ⇒ 榜单要自报看的是哪条（R-B7）。 */
          holdersLegLabel={detail.kind === "multi" ? activeRow.label : null}
        />

        {/* resolution */}
        <section className="bg-card rounded-container flex flex-col gap-2 p-5">
          <span className="text-foreground text-body font-bold">
            <Trans>Resolution</Trans>
          </span>
          <p className="text-muted-foreground text-body m-0 leading-relaxed">
            <Trans comment="Resolution does not automatically pay users: winning outcome tokens must be redeemed for pUSD; losing tokens are worth zero.">
              After the market resolves, each winning outcome token can be redeemed for $1.00 in
              pUSD. Losing outcome tokens are worth $0. Trading stops once the market resolves.
            </Trans>
          </p>
        </section>
      </div>

      {/* sidebar: 盘还开着 → 下单票据；已终结 → 结束卡（副标题同票据：multi 出候选名，binary 省略） */}
      <aside className="flex w-[320px] shrink-0 flex-col gap-3.5">
        {lifecycle.phase === "open" ? (
          <PredictionTicket
            title={detail.title}
            imageUrl={detail.imageUrl}
            subtitle={detail.kind === "multi" ? activeRow.label : null}
            sides={ticketSides}
            activeTokenId={activeTokenId}
            onSelectSide={setPickedTokenId}
          />
        ) : (
          <MarketClosedCard
            lifecycle={lifecycle}
            subtitle={detail.kind === "multi" ? activeRow.label : null}
          />
        )}
      </aside>
    </div>
  );
}

/**
 * 卡底 meta 的一格：图标 + mono 数值 + 一个词。
 *
 * 两种词序都要（照稿）：`$3.2M Vol.` 值在前（`children`），`Ends 1 Aug` 词在前（`label`）。
 */
function MetaItem({
  icon,
  label,
  value,
  children,
}: {
  readonly icon: ReactNode;
  readonly label?: ReactNode;
  readonly value: string;
  readonly children?: ReactNode;
}): ReactElement {
  return (
    <span className="inline-flex items-center gap-1.5">
      {icon}
      {label}
      <span className="text-foreground/80 font-mono font-bold tabular-nums">{value}</span>
      {children}
    </span>
  );
}
