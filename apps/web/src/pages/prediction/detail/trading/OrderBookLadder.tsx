import { useLayoutEffect, useRef, type ReactElement, type ReactNode } from "react";
import { Trans } from "@lingui/react/macro";
import type BigNumber from "bignumber.js";

import {
  usePredictionOrderBook,
  type BookStatus,
  type PredictionOrderBookRow,
  type PredictionOrderBookView,
} from "@sigla/prediction";
import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import { LogoLoading } from "@sigla/uikit/ui/logo-loading";

import {
  depthBarWidth,
  formatBookPriceCents,
  formatShares,
  formatTotalUsd,
} from "./orderBookFormat";

/** 三列网格：价 / SHARES / TOTAL（表头与档位行共用，列宽才对得齐）。 */
const GRID = "grid grid-cols-[1fr_84px_96px] items-center";

/** 滚动区高度（设计稿 `WXDBook` 的 244px 意图：露出价差附近若干档，其余可滚）。 */
const SCROLL_MAX_H = "max-h-[244px]";

interface OrderBookLadderProps {
  /** 当前在看哪一侧的 book——**各取各的那一本**，绝不用 `1−p` 镜像推导对侧。 */
  readonly activeTokenId: string;
  /** 对侧 token：只为让 `Last` 能取两侧较新的那笔成交，不额外拉对侧盘口。 */
  readonly siblingTokenId: string;
  /** 该 market 的 `conditionId`，供 `Last` 冷启动播种（见 `useMarketTradeSeed`）。 */
  readonly conditionId: string;
  /**
   * 列头第一格的 slot——**形态差异不进组件内部**（PRD §Implementation Decisions 3）。
   *
   * binary 页塞 `TRADE YES ⇄` 切侧钮，updown 页塞 `PRICE` 字样。组件因此对
   * 「有几侧 / 侧叫什么 / 怎么切」一无所知，加第三个面时不会长成 variant 开关堆。
   */
  readonly priceHeader: ReactNode;
}

/**
 * 盘口 ladder（设计稿 `WXDBook`）：卖档在上、买档在下，中间一条价差条。
 *
 * **哑组件**：只认两个 tokenId，不含任何 Yes/No / Up/Down 语义。「当前看哪一侧」的状态、
 * 切侧控件、外层卡壳全归调用方（binary 见 `BinaryOrderBook`，updown 见 `UpDownOrderBookCard`）。
 *
 * 结构照稿、**语义照官方**（ADR-0061 两轴分治）：稿把 TOTAL 算成本档 `px×sh`、深度条按本档 shares 比、
 * 两侧共享 max —— 三处都是逆向失误（它用错公式生成了配套假数据故自洽）。真语义全在 domain 投影里。
 *
 * ⚠️ **验收时别当回归**：真数据 + 累计公式 ⇒ 深度条是**单调平滑的楔形**；稿上那种参差锯齿是
 * 「随机假数据 × 错误公式」的产物，真实数据下不可能出现（PRD §Implementation Decisions 6）。
 */
export function OrderBookLadder({
  activeTokenId,
  siblingTokenId,
  conditionId,
  priceHeader,
}: OrderBookLadderProps): ReactElement {
  // 切侧 = 换 tokenId ⇒ per-token store 天然隔离，旧侧数据结构性不可能残留。
  const { view, tickSize, status, lastTradePrice, retry } = usePredictionOrderBook({
    tokenId: activeTokenId,
    siblingTokenId,
    conditionId,
  });

  return (
    <div data-testid="order-book">
      <div className={cn(GRID, "px-3.5 pt-0.5 pb-1.5")}>
        {priceHeader}
        <span className="text-muted-foreground text-caption text-right font-bold tracking-[0.04em]">
          <Trans>SHARES</Trans>
        </span>
        <span className="text-muted-foreground text-caption text-right font-bold tracking-[0.04em]">
          <Trans>TOTAL</Trans>
        </span>
      </div>

      <BookBody
        activeTokenId={activeTokenId}
        view={view}
        tickSize={tickSize}
        status={status}
        retry={retry}
        lastTradePrice={lastTradePrice}
      />
    </div>
  );
}

/**
 * 四态分派：加载 / 已终结 / 取数失败 / 空盘口，都不出 ladder 时各出各的说明。
 *
 * 写成**早返回**而非嵌套三元：加第五态时只多一行，不会把上一态再往里缩一层
 * （这条链本来就是随「已终结」态从三支长到四支的）。
 */
function BookBody({
  activeTokenId,
  view,
  tickSize,
  status,
  retry,
  lastTradePrice,
}: {
  readonly activeTokenId: string;
  readonly view: PredictionOrderBookView;
  readonly tickSize: BigNumber | null;
  readonly status: BookStatus;
  readonly retry: () => void;
  readonly lastTradePrice: BigNumber | null;
}): ReactElement {
  if (status === "loading")
    return (
      <BookNotice>
        <LogoLoading />
      </BookNotice>
    );

  if (status === "ended")
    return (
      <BookNotice>
        {/* **不出 Retry**：盘口已终结是服务端事实，重试一万次也还是 404。 */}
        <span className="text-muted-foreground text-label">
          <Trans>Trading has ended for this market.</Trans>
        </span>
      </BookNotice>
    );

  if (status === "error")
    return (
      <BookNotice>
        {/* 给出路，别让用户对着无声的空白卡住（只能收起面板再展开）。 */}
        <div className="flex flex-col items-center gap-2.5">
          <span className="text-muted-foreground text-label">
            <Trans>Could not load the order book.</Trans>
          </span>
          <Button variant="secondary" size="small" onClick={retry} className="font-bold">
            <Trans>Retry</Trans>
          </Button>
        </div>
      </BookNotice>
    );

  if (view.bids.length === 0 && view.asks.length === 0)
    return (
      <BookNotice>
        <span className="text-muted-foreground text-label">
          <Trans>No open orders on this side yet.</Trans>
        </span>
      </BookNotice>
    );

  return (
    <LadderRows
      activeTokenId={activeTokenId}
      view={view}
      tickSize={tickSize}
      lastTradePrice={lastTradePrice}
    />
  );
}

/** 加载 / 已终结 / 取数失败 / 空盘口四态的共用容器——占位高度与 ladder 一致，切态不跳。 */
function BookNotice({ children }: { readonly children: ReactNode }): ReactElement {
  return <div className="flex min-h-[244px] items-center justify-center">{children}</div>;
}

function LadderRows({
  activeTokenId,
  view,
  tickSize,
  lastTradePrice,
}: {
  /** 换 token = 换了一本完全不同的账 ⇒ 旧滚动位置无意义，无条件重新定位。 */
  readonly activeTokenId: string;
  readonly view: PredictionOrderBookView;
  readonly tickSize: BigNumber | null;
  /** 已由 domain 换算成所选侧计价；null = 冷启动尚无成交帧。 */
  readonly lastTradePrice: BigNumber | null;
}): ReactElement {
  const scrollRef = useRef<HTMLDivElement>(null);
  const spreadRef = useRef<HTMLDivElement>(null);
  /** 上一次由我们**主动**写入的 scrollTop——用来分辨「用户自己滚的」与「我们滚的」。 */
  const anchoredTopRef = useRef<number | null>(null);

  // 滚动区停在价差条附近（打开就看到最相关的几档，不必手动滚）。
  //
  // **何时重算**：① 换 token（切侧后两侧档位分布是镜像翻转的，停在旧偏移上就错了）；
  // ② 档数结构性变化（updown 临到期一侧从 50 档塌到 2 档甚至归零，ladder 高度在 5 分钟内剧变数次）。
  // 在 binary 稳定档位分布下这两种情况都罕见，故旧实现挂空依赖只在挂载时跑一次也没露馅。
  //
  // ⚠️ 但**档数变化不能无条件重定位**：每一帧 WS delta 都可能增删档位，用户正读着盘就被拽回价差条
  // 是比停在旧偏移更糟的体验。⇒ 用户自己滚过之后，重定位的判据收窄为「价差条是否已被挤出可视区」
  // （见下方守卫）——既不打扰正在读盘的人，又保证档数剧变后不必手动找价差。
  //
  // ⚠️ 只动**本容器自己的** scrollTop，别用 `scrollIntoView`：那会把每一层可滚祖先（含 window）一起滚，
  // 实测展开一行就把整页拽走 627px。
  //
  // 布局副作用（读 DOM 尺寸 → 写 scrollTop），非数据同步 ⇒ useLayoutEffect 是对的落点：
  // 用 useEffect 会先绘一帧在顶端再跳，肉眼可见闪跳。
  const askCount = view.asks.length;
  const bidCount = view.bids.length;
  const anchoredTokenRef = useRef<string | null>(null);
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    const spread = spreadRef.current;
    if (scroller === null || spread === null) return;

    // 换 token 会**收回控制权**：用户显式换了一本账，旧的「我正在读第 30 档」意图不再适用。
    // （首挂载时 ref 为 null ⇒ 同样算换 token ⇒ 照常定位。）
    const tokenChanged = anchoredTokenRef.current !== activeTokenId;
    anchoredTokenRef.current = activeTokenId;

    // 按**视口矩形差**算偏移，不用 `offsetTop`：后者的原点是最近的 positioned 祖先，而本滚动容器并未
    // 定位 ⇒ offsetTop 会从别处起算，把 ladder 滚到底（实测踩过）。rect 差与 offsetParent 无关。
    const delta = spread.getBoundingClientRect().top - scroller.getBoundingClientRect().top;

    // 用户已自己滚过（交出了控制权）时，判据不是「一律不动」而是**价差条还看不看得见**：
    // - 还看得见 ⇒ 位置仍然合理，不打扰他（避免每帧 delta 都把人拽回来）。
    // - 已被挤出可视区 ⇒ 位置已经不合理（正是「一侧从 50 档塌到 2 档」后的情形），收回控制权重新定位。
    // 这样「别打扰正在读盘的人」与「档数剧变后不必手动找价差」两个诉求都成立。
    if (!tokenChanged && anchoredTopRef.current === null) {
      const spreadVisible = delta >= 0 && delta <= scroller.clientHeight - spread.offsetHeight;
      if (spreadVisible) return;
    }

    scroller.scrollTop += delta - (scroller.clientHeight - spread.offsetHeight) / 2;
    anchoredTopRef.current = scroller.scrollTop;
  }, [activeTokenId, askCount, bidCount]);

  return (
    <div
      ref={scrollRef}
      className={cn(SCROLL_MAX_H, "overflow-y-auto")}
      onScroll={(event) => {
        // 位置与我们最后写入的不一致 ⇒ 是用户滚的 ⇒ 让出控制权（置 null 后档数变化不再重定位）。
        const anchored = anchoredTopRef.current;
        if (anchored !== null && Math.abs(event.currentTarget.scrollTop - anchored) > 1)
          anchoredTopRef.current = null;
      }}
    >
      {/* 卖档：最差价在上、最优价紧贴价差条 ⇒ 投影是最优价优先的，渲染时倒过来。 */}
      {[...view.asks].reverse().map((row) => (
        <LadderRow key={`ask-${row.price.toString()}`} row={row} tickSize={tickSize} kind="ask" />
      ))}
      <div
        ref={spreadRef}
        className="bg-fill-2 my-0.5 flex items-center gap-2.5 px-3.5 py-2"
        data-testid="book-spread"
      >
        <span className="text-muted-foreground text-caption font-semibold">
          <Trans>Last</Trans>{" "}
          <span className="text-foreground font-mono font-bold tabular-nums">
            {/* 冷启动无成交帧 → `—`。绝不拿 REST 的 last_trade_price 填：它方向不可知（findings/04）。 */}
            {lastTradePrice === null ? "—" : formatBookPriceCents(lastTradePrice, tickSize)}
          </span>
        </span>
        <span className="text-muted-foreground text-caption ml-auto font-semibold">
          <Trans>Spread</Trans>{" "}
          <span className="text-foreground font-mono font-bold tabular-nums">
            {view.spread === null ? "—" : formatBookPriceCents(view.spread, tickSize)}
          </span>
        </span>
      </div>
      {view.bids.map((row) => (
        <LadderRow key={`bid-${row.price.toString()}`} row={row} tickSize={tickSize} kind="bid" />
      ))}
    </div>
  );
}

/** 一档：价 / SHARES / TOTAL + 一条自右伸展的深度条（宽 = 该档累计额占该侧全量的比例）。 */
function LadderRow({
  row,
  tickSize,
  kind,
}: {
  readonly row: PredictionOrderBookRow;
  readonly tickSize: BigNumber | null;
  readonly kind: "ask" | "bid";
}): ReactElement {
  return (
    <div className={cn(GRID, "relative h-7 px-3.5")}>
      <div
        aria-hidden
        className={cn(
          "rounded-control absolute top-[3px] right-0 bottom-[3px] opacity-65",
          // 卖档跌色 / 买档涨色——全站 long/short 语义色。
          kind === "ask" ? "bg-short/15" : "bg-long/15",
        )}
        style={{ width: depthBarWidth(row.depthRatio) }}
      />
      <span
        className={cn(
          "text-label relative font-mono font-bold tabular-nums",
          kind === "ask" ? "text-short" : "text-long",
        )}
      >
        {formatBookPriceCents(row.price, tickSize)}
      </span>
      <span className="text-foreground text-label relative text-right font-mono font-semibold tabular-nums">
        {formatShares(row.shares)}
      </span>
      <span className="text-foreground text-label relative text-right font-mono font-semibold tabular-nums">
        {formatTotalUsd(row.total)}
      </span>
    </div>
  );
}
