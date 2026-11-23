import { useEffect, type ReactElement, type ReactNode } from "react";
import { Trans } from "@lingui/react/macro";
import { useNavigate, useSearch } from "@tanstack/react-router";
import type BigNumber from "bignumber.js";
import { AlertTriangle } from "lucide-react";

import {
  useCryptoWindow,
  usePredictionOrderBook,
  usePriceHistory,
  useUnderlyingPrice,
  type ProbabilitySeries,
  type UpDownDetailView,
} from "@sigla/prediction";
import {
  beatCanaryVerdict,
  formatVolume,
  liveInstanceTargetSlug,
  priceHistoryRangeForWindow,
  projectHoldersColumns,
  projectHoldersSettlement,
  projectUpDownLifecycle,
  rtdsSymbolForTicker,
  UNBOUNDED_WINDOW_END_MS,
  UNBOUNDED_WINDOW_START_MS,
  upDownWinnerDirection,
  windowStartMs,
  windowVariantForCadence,
} from "@sigla/prediction/shell";
import { cn } from "@sigla/uikit";

import { useCountdown, useRemainingMs } from "../useCountdown";
import { useNowMs } from "../useNowMs";
import { useCadenceLabel, useUpDownTitle } from "../useUpDownTitle";
import { closingNoticeSeconds } from "./countdownParts";
import { DiscussionBlock } from "./discussion/DiscussionBlock";
import { InstanceStrip } from "./InstanceStrip";
import { MarketClosedCard } from "./MarketClosedCard";
import { stalePanelClass } from "./predictionDetailViewModel";
import { PredictionTicket, type TicketSide } from "./trading/PredictionTicket";
import { UpDownOrderBookCard } from "./trading/UpDownOrderBookCard";
import { UpDownChartCard } from "./UpDownChartCard";
import {
  resolveUpDownChartView,
  resolveUpDownSide,
  withUpDownChartView,
  withUpDownSide,
  type UpDownChartView,
  type UpDownSide,
} from "./updownChartView";
import { UpDownClosedCard } from "./UpDownClosedCard";
import { formatWindowRange } from "./windowRangeLabel";

/**
 * UpDownDetailBody — crypto `up-or-down` 盘的专属详情主体（票 15，findings/04）。
 *
 * 两侧 `Up`/`Down`（非 Yes/No）→ 走专属投影 `UpDownDetailView`（票 14）。布局照设计稿
 * `pc/prediction-detail-5m.jsx` 还原（ADR-0065 A-18）：
 *
 * ```
 * [图卡：标题行+四态徽标+副标题 / hairline / 读数+大时钟 / 图 / 切换条]   [Up/Down 票据]
 * [盘口卡——盘口终结后整块不出]                                          （已结算 → 结束卡）
 * [Rules & resolution + 五格 meta]
 * ```
 *
 * 票据 reuse `PredictionTicket`（label-agnostic）。**Vol/Liq/Ends 那张 stat strip 已删**：
 * Ends 在副标题、Liq 与 Vol 进规则卡 meta（A-18 D5/D6）。Vol 在盘口卡头也印一份，但那张卡
 * 会随盘口终结整块撤走 ⇒ 规则卡那一格才是它三个阶段都在的固定落点。
 *
 * **标的价格曲线**（ADR-0065 Addendum 9）：Chainlink 实时行情，订阅首帧 ~60s 回填播种 + 增量累积
 * ⇒ 打开就有图、停留越久越完整（我们优于官网——官网永远截断在 60 秒）。图的故障不影响盘口与下单
 * （US 26）：无行情资产 / 未到首帧只是换成占位，页面其余部分完整。
 */
export function UpDownDetailBody({
  detail,
  anchorSlug,
  stale,
}: {
  readonly detail: UpDownDetailView;
  /**
   * 🔴 **URL 里那个 slug**（Addendum 12）——切换条的选中态、兄弟窗取数、`Go to live market`
   * 一律以它为锚，**不用 `detail.slug`**。
   *
   * 判据：切窗时 `detail` 靠 `keepPreviousData` 还停在上一窗（这正是页面不塌的原因），跟着它走
   * 会让「点了哪一格」这件用户刚做的事延迟 ~300ms 才被承认。而锚在 URL 里从点击那一刻就是新的
   * ⇒ 选中态与带居中**立即**响应，慢的只有读数。
   */
  readonly anchorSlug: string;
  /** 屏上这份 detail 属于上一窗（placeholder 半拍）⇒ 读数面标成在刷新且掐掉交互。 */
  readonly stale: boolean;
}): ReactElement {
  const countdown = useCountdown(detail.endDateIso);
  /** 大时钟（A-18 D3）与 `Closing in Ns` 共用的**数值**倒计时——与上面那个字符串版同源。 */
  const countdownMs = useRemainingMs(detail.endDateIso);
  // 简洁本地化 h1（票 17）：`BTC Up or Down 5m`；窗口靠卡内副标题 + LIVE/倒计时表达。未知资产回退 detail.title。
  const title = useUpDownTitle(detail.ticker, detail.cadence, detail.title);
  /** 规则卡的 `Window` 格与标题**共用同一份周期标签**（A-18 D6），不各拼各的。 */
  const cadenceLabel = useCadenceLabel(detail.cadence);

  /**
   * 标的实时现价（Chainlink，第二条 WS）。ticker 认不出 / 该资产无行情（MSTR）→ symbol 为 null
   * ⇒ **一条连接都不开**，现价不显、页面其余部分完整（US 31）。
   */
  const underlyingSymbol = rtdsSymbolForTicker(detail.ticker);
  // 🔴 窗口起点 = `endDate − cadence`。**禁用 Gamma 的 `startDate`**——实测那是上架时刻，差整整一天。
  const windowStart = windowStartMs(detail.endDateIso, detail.cadence);
  const windowEnd = detail.endDateIso === null ? null : Date.parse(detail.endDateIso);
  const resolvedWindowEnd = windowEnd !== null && Number.isFinite(windowEnd) ? windowEnd : null;

  /**
   * 窗口的服务端事实：Price to Beat + 生命周期判据（**同一个响应给两样东西**）。
   * 取不到 → `null` ⇒ 读数显 `—`、图不画参考线，**图/盘口/下单全部照常**（US 24–26）。
   */
  const cryptoWindow = useCryptoWindow({
    ticker: detail.ticker,
    variant: windowVariantForCadence(detail.cadence),
    eventStartTime: windowStart === null ? null : new Date(windowStart).toISOString(),
    endDate: detail.endDateIso,
    windowEndMs: resolvedWindowEnd,
  });
  /**
   * 生命周期四态（US 8/14–20/27）。🔴 判据取**服务端信号**，不用客户端倒计时（PRD D4）——
   * 本域前科：上一轮「按客户端倒计时判盘口终结」被实测当场推翻。
   *
   * 取不到窗口（代理挂了）→ `null` = **未知态**：按「照常渲染」处理，读数显 `—`。
   * 绝不渲成错误态（US 27 / 本仓「404 被 catch 成 error ⇒ 永远点不成功的 Retry」前科）。
   */
  const phase = cryptoWindow?.phase ?? null;
  const beatPrice = cryptoWindow?.openPrice ?? null;

  /**
   * 曲线的取值范围随 phase 变：
   * - **未开始** → 无界（看实时价流）。按窗口过滤会把每个点都判为「早于起点」⇒ 曲线永远空，
   *   而用户此时正需要看着现价决定要不要提前布局（US 14）。
   * - 其余（含 phase 未知的降级态）→ 真实窗口区间，到期即冻结（US 17）。
   *
   * 窗口真开始后 phase 翻 live、复合键随之变 ⇒ buffer 自动清空，从窗口起点重新累积。
   */
  /**
   * 窗口尚未开始（按 Gamma 的 endDate 推，与代理无关）。
   *
   * ⚠️ 这**不是**拿客户端时钟定生命周期（D4 禁的是那个）——那由服务端 phase 决定。这里只回答
   * 一个纯展示问题：「该给曲线看整段实时价流，还是按窗口区间过滤」。代理挂掉时 phase 为 null，
   * 若仍按窗口过滤，未来窗口的每个点都早于起点 ⇒ 曲线永远空 + 一个永远等不到的「Waiting…」，
   * 与「降级时图照常」（US 24/27）直接相抵。
   */
  // 复用既有倒计时原语（它把时钟读在 state/effect 里 ⇒ **render 期是纯的**）。
  // ⚠️ 别改回 `Date.now() > windowStart` 那种 render 期直读：impure call 会让整个组件掉出
  // React Compiler 的自动记忆化，而本组件随价格 feed 每秒重渲，代价是实打实的。
  const startCountdown = useCountdown(
    windowStart === null ? null : new Date(windowStart).toISOString(),
  );
  const windowNotStarted = startCountdown !== null;
  const useUnboundedRange = phase === "pending" || (phase === null && windowNotStarted);
  const underlying = useUnderlyingPrice(
    useUnboundedRange
      ? {
          symbol: underlyingSymbol,
          windowStartMs: UNBOUNDED_WINDOW_START_MS,
          windowEndMs: UNBOUNDED_WINDOW_END_MS,
        }
      : { symbol: underlyingSymbol, windowStartMs: windowStart, windowEndMs: resolvedWindowEnd },
  );
  useBeatCanary(underlying.points, windowStart, beatPrice);

  /**
   * 视图两档：`price`（标的价怎么走，**默认**）/ `prob`（市场怎么定价）。US 21/22。
   *
   * 🔴 **真相源是 URL `?view=`，不是页内 state**（票 07 / D9c）：切窗是真路由导航 ⇒ 组件重挂
   * ⇒ 页内 state 必然被打回 `price`，而回看历史窗时 Price 档是一张结算卡 ⇒ 用户每页都要重点一次
   * Prob（US 23）。进 URL 顺带让刷新与分享都保住这一档（US 24）。
   *
   * 🔴 **切换只换图，不动 feed**：`useUnderlyingPrice` 在本组件恒调用 ⇒ 切到 Prob 再切回来，
   * Price 档已累积的曲线**还在**（US 23）。若把订阅挪进 Price 图组件内部，切走即 unmount
   * ⇒ CoinFeed 的 reset-on-idle 会把 buffer 归位，切回来曲线从头开始——那正是这条要防的。
   */
  const search = useSearch({ from: "/$locale/prediction_/markets/$eventSlug" });
  const navigate = useNavigate();
  const view = resolveUpDownChartView(search);
  /**
   * 视图态写路径（视图档 / 选侧共用一条）：**原地改 search**。
   * - `replace: true` —— 换档不是一次「去过别的地方」（否则后退键要按 N 次才退得出这一页）。
   * - 🔴 `resetScroll: false` —— 开关与切侧钮都在页面中段，默认的 `resetScroll` 会把页面弹回顶部。
   */
  const patchSearch = (next: ReturnType<typeof withUpDownChartView>): void => {
    void navigate({ to: ".", search: next, replace: true, resetScroll: false });
  };
  const setView = (next: UpDownChartView): void => patchSearch(withUpDownChartView(search, next));

  /**
   * `Go to live market` 的目标（US 17 / B8）：`null` = 本页就是 live 窗 ⇒ 按钮不出现。
   *
   * **零请求**：由 slug + cadence + 当下时刻算出来，与 `seriesWindows` 返回集无关——锚在很久以前时
   * live 窗根本不在那 ±12 个里，靠返回集判会让按钮在最需要它的场景里恰好消失。
   * 逐秒重算（`useNowMs`）⇒ **live 窗在眼前到期时按钮自己出现**，而页面不动（D5 禁自动导航）。
   */
  const nowMs = useNowMs();
  const liveTargetSlug = liveInstanceTargetSlug(anchorSlug, detail.cadence, nowMs);
  /**
   * Prob 档**复用既有概率历史链路**（CLOB `/prices-history`）与既有 `ProbabilityChart`，零新数据源。
   * 不给时间框选择器——updown 窗口最长 1 天、最短 5 分钟，那是个多余的旋钮（官网亦固定）。
   *
   * 取哪一段由 `priceHistoryRangeForWindow` 定（规则在包里，壳只报「窗口两端 + 过了没」）：
   * 已过去的窗按区间取，否则看最近 1 小时——`interval` 的终点恒是当下，旧窗用它一律返空历史（票 06）。
   * 「窗口过了没」取既有倒计时（`countdown === null` 即已过），render 期不读时钟。
   */
  const probHistory = usePriceHistory(
    detail.upTokenId,
    priceHistoryRangeForWindow({
      windowStartMs: windowStart,
      windowEndMs: resolvedWindowEnd,
      windowEnded: countdown === null,
    }),
  );
  const probSeries: readonly ProbabilitySeries[] =
    probHistory.data && probHistory.data.length > 0
      ? [
          {
            tokenId: detail.upTokenId,
            label: "Up",
            colorIndex: 0,
            points: probHistory.data,
            latest: probHistory.data[probHistory.data.length - 1]!.probability,
          },
        ]
      : [];

  /**
   * 用户点选的一侧（票据与盘口联动的那个），**真相源是 URL `?side=`**（Addendum 12）。
   *
   * 从前是 `useState` ⇒ 跨窗必回落 Up：他正盯着 Down 的盘口，点下一格就被拽回 Up 侧。判据与
   * `?view=` 逐字同源（票 07）——「切窗不该丢用户的视图偏好」。**只有 up/down 两个固定值**
   * ⇒ 非法值回落 Up、永不出现「选中了一个不存在的腿」。
   *
   * 子件的回调收的是 tokenId（票据 / 盘口都按 token 说话）⇒ 在这里翻译成侧，URL 里不存 tokenId：
   * token 是每窗一换的，存进可分享链接会在下一窗变成一个指不到任何东西的字符串。
   */
  const side = resolveUpDownSide(search);
  const setSide = (next: UpDownSide): void => patchSearch(withUpDownSide(search, next));
  const activeTokenId = side === "down" ? detail.downTokenId : detail.upTokenId;
  const selectSideByTokenId = (tokenId: string): void =>
    setSide(tokenId === detail.downTokenId ? "down" : "up");

  // 票据两侧 = Up/Down 真实 token 价（Down 非 1−Up 补数）；tone 由此定色，不从 label 猜（CONTEXT §isYesNo）。
  const ticketSides: readonly [TicketSide, TicketSide] = [
    { tokenId: detail.upTokenId, label: "Up", price: detail.upChance, tone: "long" },
    { tokenId: detail.downTokenId, label: "Down", price: detail.downChance, tone: "short" },
  ];

  /**
   * 侧栏该给票据还是结束卡（Addendum 11）。
   *
   * 主判据是 `cryptoWindow`——官网同款时序：**窗口一结束就出结果**，不等盘口 404（实测晚约 2 分钟）、
   * 也不等 UMA 裁决（实测晚约 4 分钟）。`isResolved` 是裁决落地后的权威覆盖，`bookEnded` 只在代理挂掉
   * （window 为 null）时兜底。
   *
   * 盘口状态从**已挂着的那份 feed**读：本页的 `UpDownOrderBookCard` 常驻 ⇒ refcount fan-out，
   * 这里多一个消费者不产生任何额外请求。
   */
  const book = usePredictionOrderBook({
    tokenId: activeTokenId,
    siblingTokenId: activeTokenId === detail.upTokenId ? detail.downTokenId : detail.upTokenId,
    conditionId: detail.conditionId,
  });
  const lifecycle = projectUpDownLifecycle({
    window: cryptoWindow,
    isResolved: detail.isResolved,
    sides: ticketSides,
    bookEnded: book.status === "ended",
    upTokenId: detail.upTokenId,
    downTokenId: detail.downTokenId,
  });

  const staleClass = stalePanelClass(stale);
  const windowRange = formatWindowRange(windowStart, resolvedWindowEnd);
  /**
   * 结束卡的方向（A-18 D8）。派生**在内核**（`upDownWinnerDirection`）：同一条「方向 ↔ 侧」的映射
   * `projectUpDownLifecycle` 内部已有一份，壳再写一遍就是第二个真相源。
   *
   * 也**不另跑一遍 `windowOutcome`**：那份只认代理，而 lifecycle 优先链上裁决 —— 同一张卡的图标
   * 与结论词来自两个真相源，背离时当场打架。
   */
  const closedDirection =
    lifecycle.phase === "resolved"
      ? upDownWinnerDirection(lifecycle.winner, detail.upTokenId, detail.downTokenId)
      : null;
  /** 临近截止的警示（A-18 D9）——三个条件的判断收在纯函数里，见它的注释。 */
  const closingSeconds = closingNoticeSeconds({
    /*
     * 「本页就是正在直播那一窗」：**服务端 phase 优先**（PRD D4）。代理挂（phase 为 null）才退到
     * `liveTargetSlug === null`——⚠️ 那个 null 同时也意味着「slug 解不开」，两件事混在一起，
     * 只配当降级路径的兜底，不配当主判据。
     */
    isLiveWindow: phase === "live" || (phase === null && liveTargetSlug === null),
    isOpen: lifecycle.phase === "open",
    remainingMs: countdownMs,
  });

  return (
    <div className="flex flex-wrap items-start gap-4">
      {/* main column */}
      <div className="flex min-w-[340px] flex-1 flex-col gap-3.5">
        <UpDownChartCard
          title={title}
          imageUrl={detail.imageUrl}
          windowRange={windowRange}
          ticker={detail.ticker}
          stale={stale}
          upChance={detail.upChance}
          cryptoWindow={cryptoWindow}
          countdown={countdown}
          countdownMs={countdownMs}
          windowStartMs={windowStart}
          windowEndMs={resolvedWindowEnd}
          underlyingSymbol={underlyingSymbol}
          underlyingPoint={underlying.point}
          underlyingPoints={underlying.points}
          probSeries={probSeries}
          probPending={probHistory.isLoading}
          view={view}
          onViewChange={setView}
          liveTargetSlug={liveTargetSlug}
          instanceStrip={
            /* 兄弟窗取数住在这一行自己里（strip-viewport 票 02）：queryKey 认的是它的 Viewport
               origin，而原点是它的组件态——放在这里就成了第二份「行在看哪一段」的真相。 */
            <InstanceStrip anchorSlug={anchorSlug} cadence={detail.cadence} />
          }
        />

        {/* 盘口卡：常驻展开，位置在图卡与规则卡之间（对齐稿的「图表 → 盘口 → 规则」序）。
            切侧与右栏票据共享 `?side=` 这**同一个**真相源——官网实测两处联动。
            🔴 stale 期间连带掐掉交互：此刻挂的还是**上一窗的 tokenId**（见 `stalePanelClass`）。

            🔴 **盘口终结即整卡不出**（官网 2026-08-02 实测：已裁决窗的订单簿区整块从 DOM 消失）。
            判据取 `status === "ended"` 这个**服务端事实**（`/book` 404），不取倒计时也不取 Gamma
            `closed`——窗口刚过时 book 常仍 200 且堆着清算墙，那段是真信息，按时间收摊会把它抹掉。
            留一张只写着「已结束」的空卡等于在回看历史窗时反复付 ~360px 的空洞税，而 Instance strip
            让回看成了一等流程。⚠️ 只撤这张常驻卡：binary 的 ladder 在 tab 里、要用户主动点开，
            那里保留终结文案（抽掉 tab 只会剩两个占位空壳）。 */}
        {book.status !== "ended" && (
          <div className={staleClass} aria-busy={stale || undefined}>
            <UpDownOrderBookCard
              sides={ticketSides}
              activeTokenId={activeTokenId}
              onSelectSide={selectSideByTokenId}
              volume={detail.volume}
              conditionId={detail.conditionId}
            />
          </div>
        )}

        {/* discussion：同 binary 面的位置（主列内、规则卡之上）。
            🔴 **切窗不重挂**——评论流挂 series（`commentStream` 恒同一个 parent），窗与窗之间
            列表不变、WS 不重订（R-A5）。挂错成 event 级的失败形态是「评论区永远空且像正常空态」。 */}
        <DiscussionBlock
          activityScope={
            stale
              ? null
              : {
                  eventId: detail.eventId,
                  eventSlug: detail.slug,
                  allowedConditionIds: [detail.conditionId],
                  allowedAssetIds: [detail.upTokenId, detail.downTokenId],
                  markets: [
                    {
                      id: detail.conditionId,
                      label: detail.title,
                      assetIds: [detail.upTokenId, detail.downTokenId],
                    },
                  ],
                }
          }
          stream={detail.commentStream}
          commentCount={detail.commentCount}
          tokenIndex={detail.outcomeTokenIndex}
          /* 🔴 与评论流**刻意不同**：评论流挂 series（切窗不重挂），持仓榜挂**当前这一窗**
             （`detail.conditionId`）——榜是这个 market 的，切窗就是换了一个 market。
             单腿面无「选中腿」可言 ⇒ `activeRow` 恒 `null`，updown 分支本就忽略它。 */
          holdersRef={projectHoldersColumns(detail, null)}
          holdersLegLabel={null}
          /* 🔴 结算判据与**同一页的侧栏刻意不统一**（PRD R-E5）：侧栏取窗口事实（要快，跟官网同款
             时序），本面取通用版只认链上裁决（要准）。⇒ 窗口结束后约 4 分钟内，侧栏已是
             `Outcome: Up` 而本面还没注解、赢家列头还没 ✓。**这是对的**——那 4 分钟里没人赎得了
             （赎回的前提就是裁决），榜确实还是完整的最终持仓榜，此时印「赢家赎回后会消失」是假话。
             QA / review 别当 bug 报。 */
          holdersSettlement={projectHoldersSettlement({
            isResolved: detail.isResolved,
            sides: ticketSides,
          })}
        />

        <RulesCard
          ticker={detail.ticker}
          cadenceLabel={cadenceLabel}
          liquidity={detail.liquidity}
          volume={detail.volume}
        />
      </div>

      {/* sidebar: 盘还开着 → 下单票据；已终结 → 结束卡
          🔴 stale 期间整个侧栏不可交互——票据那一刻指向的是上一窗，能点就等于放着让用户下错盘。 */}
      <aside
        className={cn("flex w-[320px] shrink-0 flex-col gap-3.5", staleClass)}
        aria-busy={stale || undefined}
      >
        {lifecycle.phase === "open" ? (
          <>
            {closingSeconds !== null && <ClosingSoonNotice seconds={closingSeconds} />}
            <PredictionTicket
              title={title}
              imageUrl={detail.imageUrl}
              subtitle={null}
              sides={ticketSides}
              activeTokenId={activeTokenId}
              onSelectSide={selectSideByTokenId}
            />
          </>
        ) : lifecycle.phase === "resolved" ? (
          <UpDownClosedCard
            outcome={closedDirection}
            outcomeLabel={lifecycle.winner?.label ?? null}
            title={title}
            windowRange={windowRange}
            liveTargetSlug={liveTargetSlug}
          />
        ) : (
          /* 交易已终结、结果未落地 —— 稿没画这一态，且它的语义是「还没有结论」，套不进以结论为
             主体的 updown 卡 ⇒ 仍走三 kind 通用的沙漏档（A-18 D8）。 */
          <MarketClosedCard lifecycle={lifecycle} subtitle={windowRange} />
        )}
      </aside>
    </div>
  );
}

/**
 * `Rules & resolution` 卡（ADR-0065 A-18 D6，照稿 `PCPrediction5mDetail` 的 rules 块）。
 *
 * 文案不是我们编的：`gamma-api` 上这一族事件的 `description` 逐句就是这个意思（**平局归 Up** 的
 * `>=` 已实测核对）。**不直接下发 `description` 原文**——它是英文单语 + 带 URL 的三句样板，
 * 硬编码版可本地化且更短（ADR-0059：英文串不烘焙进 domain，i18n 宏留在壳）。
 *
 * meta 里稿的第二格是 `Price to beat`。本仓换成 `Liquidity`（A-18 D6 记账）：前者是顶卡读数
 * 的逐字复读，而 Liquidity 是随 stat strip 一起撤掉的那三项里唯一无处安放的真数据。
 * 第五格 `Volume` 是后加的——见下方它自己的注释。
 */
function RulesCard({
  ticker,
  cadenceLabel,
  liquidity,
  volume,
}: {
  readonly ticker: string | null;
  readonly cadenceLabel: string | null;
  readonly liquidity: BigNumber;
  /**
   * 成交量的**固定落点**：它原本只印在盘口卡头上，而那张卡在盘口终结后整块撤走 ⇒ 已结束窗就再也
   * 看不到成交量了。放这里让三个阶段都有它，不随盘口存亡漂移（live 时与卡头那处并存，各有语境）。
   */
  readonly volume: BigNumber;
}): ReactElement {
  return (
    <section
      className="bg-card rounded-container flex flex-col gap-3 px-5 py-4"
      data-testid="rules-card"
    >
      <span className="text-foreground text-body font-bold">
        <Trans>Rules &amp; resolution</Trans>
      </span>
      <p className="text-muted-foreground text-body m-0 leading-relaxed">
        {/* ticker 认不出 → 不编造资产名，退回不含资产的通用说法（同一条规则照样成立）。 */}
        {ticker === null ? (
          <Trans>
            Resolves <strong className="text-long">Up</strong> if the price at the end of the window
            is greater than or equal to the price at the start; otherwise{" "}
            <strong className="text-short">Down</strong>. Resolution source is the Chainlink data
            stream; live readings may lag a few seconds.
          </Trans>
        ) : (
          <Trans>
            Resolves <strong className="text-long">Up</strong> if the {ticker} price at the end of
            the window is greater than or equal to the price at the start; otherwise{" "}
            <strong className="text-short">Down</strong>. Resolution source is the Chainlink{" "}
            {ticker}/USD data stream; live readings may lag a few seconds.
          </Trans>
        )}
      </p>
      <div className="flex flex-wrap gap-x-8 gap-y-3 pt-0.5">
        {cadenceLabel !== null && (
          <RuleMeta label={<Trans>Window</Trans>} value={<Trans>{cadenceLabel} · rolling</Trans>} />
        )}
        <RuleMeta label={<Trans>Settlement</Trans>} value="$1.00 / share" />
        <RuleMeta label={<Trans>Source</Trans>} value={<Trans>Chainlink stream</Trans>} />
        <RuleMeta label={<Trans>Liquidity</Trans>} value={formatVolume(liquidity)} />
        <RuleMeta label={<Trans>Volume</Trans>} value={formatVolume(volume)} />
      </div>
    </section>
  );
}

function RuleMeta({
  label,
  value,
}: {
  readonly label: ReactNode;
  readonly value: ReactNode;
}): ReactElement {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-muted-foreground text-caption font-semibold tracking-[0.03em] uppercase">
        {label}
      </span>
      <span className="text-foreground text-body font-mono font-bold">{value}</span>
    </div>
  );
}

/**
 * `Closing in 18s`（A-18 D9，照稿 `UDQuickTicket` 的 `closing` 分支）——**只在本页就是 live 窗
 * 且盘还开着**时出。
 *
 * 不是装饰：5m 盘临到截止下单会被真实拒掉，而票据本身没有任何倒计时。
 */
function ClosingSoonNotice({ seconds }: { readonly seconds: number }): ReactElement {
  return (
    <div
      className="bg-short/15 text-short rounded-container flex items-center gap-2 px-3 py-2.5"
      data-testid="closing-soon-notice"
    >
      <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
      <span className="text-label font-bold">
        <Trans>Closing in {seconds}s</Trans>
      </span>
    </div>
  );
}

/**
 * **WS 语义金丝雀**（PRD D-E 第 ② 层）——当回填恰好盖到窗口起始秒时（5m 约 20% 机会），
 * 拿 WS 那一点去校验代理给的 Price to Beat。两源本应逐位相同，背离即代理那头换了语义。
 *
 * 为什么这一层不可省：契约测试只抓**形状**漂移，抓不到「形状合法、数值不同」——而后者正是
 * 最危险的那种（用户会照着一条错的参考线做交易判断）。命中率不高但**免费**。
 *
 * ⚠️ 当前只落 `console.error`。要做到 PRD 说的「积累数日即可发现漂移」，得把它接到真正的
 * 遥测汇（`platform/observability`）——那会新增一类对外发送的事件，属独立决策，本票不擅自接。
 */
function useBeatCanary(
  points: readonly { readonly timestampMs: number; readonly price: BigNumber }[],
  windowStartMs: number | null,
  beatPrice: BigNumber | null,
): void {
  const verdict =
    windowStartMs === null ? "no-coverage" : beatCanaryVerdict(points, windowStartMs, beatPrice);
  useEffect(() => {
    if (verdict !== "diverged") return;

    console.error(
      // eslint-disable-next-line no-restricted-syntax -- dev 诊断日志，非用户可见文案（ADR-0059 明列的合法中文）
      "[prediction] Price to Beat 与 WS 起始秒背离 —— 代理上游可能换了价格源，参考线不可信",
    );
  }, [verdict]);
}
