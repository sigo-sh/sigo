// 盘口面板（issue 02）—— HL 服务端 grouped L2 经 projectOrderBook 投影（累计深度/spread/买卖比
// 全在 domain 派生，View 只格式化 + 深度条宽度比，见 OrderBookProjection 注释）。点档位价回填下单草稿。
// dust 安全：数量用不抛错的 formatSizeForDisplay 口径（sub-lot→"0"，防截 0 炸页），适配层给的是经数字门面的 Formatted 版。
import { useState, type ComponentProps, type ReactNode } from "react";
import { Pressable, View, type LayoutChangeEvent } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";
import type BigNumber from "bignumber.js";

import {
  formatPercent,
  formatRatioPercent,
  projectOrderBook,
  ratioToPercent,
  withThousands,
  type Numeric,
  type OrderBookLevel,
} from "@sigla/shared-kernel";
import { setOrderSizeUnit, useOrderSizeUnit, type OrderSizeUnit } from "@sigla/trade-settings";

import { priceDirectionTone } from "../../../../platform/format/signedTone";
import { typeRamp } from "../../../../platform/theme/typeRamp.generated";
import { useThemeColors } from "../../../../platform/theme/useThemeColors";
import { Icon, Sheet, toneClass, useSheetWith } from "../../../../ui";
import { OrderBookDepthBar } from "../../OrderBookDepthBar";
import { BookSideSlot } from "./BookSideSlot";
import { BookText } from "./BookText";
import {
  BOOK_MAX_SIDE_DEPTH,
  BOOK_MIN_SIDE_DEPTH,
  BOOK_RATIO_ROW_HEIGHT,
  BOOK_ROW_HEIGHT,
  BOOK_SEAM_BOX_HEIGHT,
  resolveSideDepth,
  resolveSideRowHeight,
  BOOK_ROW_LINE_HEIGHT as ROW_LINE_HEIGHT,
} from "./orderBookDepth";
import { resolveBookFontSize } from "./orderBookFontSize";
import { OrderBookLevelDetailSheet } from "./OrderBookLevelDetailSheet";
import { OwnOrderMarker } from "./OwnOrderMarker";

/**
 * 面板宽度（pt）。设计稿的盘口列就是 152。NativeWind 只认静态类名，故同一个数还写在本文件
 * 面板根节点的 `w-[152px]` 上（perps 的 funding 条经 `leading` 进同一根节点，自然等宽）。
 * 改宽度两处一起改。
 */
const PANEL_WIDTH = 152;

/** 中缝最新成交价的显式行高（pt）：同理，长价格缩字号后中缝块不得跟着变矮。 */
const SEAM_LINE_HEIGHT = 20;

/**
 * 两列布局各格的固定宽度（pt）与基准字号。价格列宽必须与下面 `w-[76px]` 的 className
 * 保持一致——NativeWind 只认静态类名，无法从常量插值，故这里是「同一个数两处写」，改列宽
 * 要一起改。宽度喂给 `resolveBookFontSize` 决定长内容该降到多大字号。
 */
const PRICE_COLUMN_WIDTH = 76;
/** 数量列是 `flex-1`：面板宽减去价格列剩下的宽度。 */
const SIZE_COLUMN_WIDTH = PANEL_WIDTH - PRICE_COLUMN_WIDTH;
/** 档位行基准字号（pt）= 阶梯 `caption`（ADR-0186 例外节：自适应字号的基准取阶梯）。 */
const ROW_FONT_SIZE = typeRamp.caption.size;

/** 中缝：最新价定宽（`w-[94px]` 同源），bps 吃剩下的宽度，两格都不许把面板顶出 152。 */
const SEAM_PRICE_WIDTH = 94;
/**
 * bps 格与最新价之间的 `pl-1`（4pt）。**必须从降字号的可用宽里扣掉**：不扣的话算出的字号
 * 恰好铺满 58pt，实际盒子只有 54pt，低流动性 spot 的四位数 spread（`1428.4 bps`）就会被
 * 截成 `1428.4 b…`（HYPE/USDC 实测现场）。
 */
const SEAM_BPS_PADDING_LEFT = 4;
const SEAM_BPS_WIDTH = PANEL_WIDTH - SEAM_PRICE_WIDTH - SEAM_BPS_PADDING_LEFT;
/** 中缝最新价 / bps 的基准字号（pt）= 阶梯 `title` / `label`（ADR-0186 例外节）。 */
const SEAM_FONT_SIZE = typeRamp.title.size;
const SEAM_BPS_FONT_SIZE = typeRamp.label.size;

interface BookRowDisplay {
  readonly formatOfficialPrice: (value: Numeric) => string;
  readonly market: OrderBookMarketConfig;
  readonly maxTotal: BigNumber;
  readonly unit: OrderSizeUnit;
  /** 实际行距：标称 24 加上摊回的余高（SIGLA-591），文字行高不随之变。 */
  readonly rowHeight: number;
}

interface RawOrderBookSnapshot {
  readonly bids: ReadonlyArray<{ readonly px: string; readonly sz: string }>;
  readonly asks: ReadonlyArray<{ readonly px: string; readonly sz: string }>;
}

export interface OrderBookMarketConfig {
  readonly baseCoin: string;
  readonly quoteCoin: string;
  readonly formatOfficialPrice: (value: Numeric) => string;
  readonly formatOfficialPriceFormatted: (value: Numeric) => string;
  readonly formatSizeForDisplay: (value: Numeric) => string;
  readonly formatOrderBookQuoteValue: (value: Numeric) => string;
  /**
   * `quoteCoin` 是否可信、数量列能否切到 quote 单位。**只管单位，不管布局**（SIGLA-593）。
   *
   * false 的唯一现实来源是 HIP-3 builder-deployed dex 抵押币符号**解析失败**：抵押币可以不是
   * USDC——「Any quote asset can be used as the collateral asset for a dex」，见
   * https://hyperliquid.gitbook.io/hyperliquid-docs/hyperliquid-improvement-proposals-hips/hip-3-builder-deployed-perpetuals
   * ——壳 join spot tokens（`useSpotMarkets().tokens`）也查不到该 index 的符号时（内核只发
   * token index，见 `usePerpCollateralTokenIndex`），既不切 quote 单位、**也不显示计价币标签**
   * （`quoteCoin` 传 `""`）：宁可留白，也不把一个可能是错的 `USDC` 印在盘口上（SIGLA-595）。
   */
  readonly supportsQuoteUnit: boolean;
}

/**
 * 交给未就绪态占位的排版量（SIGLA-643）。骨架要与就绪态**逐行同高**才不跳版，而档数与行距
 * 只有本面板算得出（都吃档位槽的实测高）——故 `placeholder` 收成 render prop，由本面板把
 * 算好的量与槽测量回调喂回去，骨架用同一个 `BookSideSlot` 排档位区。
 */
export interface OrderBookPlaceholderMetrics {
  /** 单侧档数；槽高还没测出来时为 undefined（槽先空着排出来，等 `onSlotLayout` 一到即补行）。 */
  readonly sideDepth: number | undefined;
  /** 单行行距（pt），已含摊回的余高。 */
  readonly rowHeight: number;
  /** 挂在骨架的 ask 槽上：未就绪期间也要测槽高，就绪那一刻档数已经在手。 */
  readonly onSlotLayout: (event: LayoutChangeEvent) => void;
}

/**
 * `metrics` 为 undefined = 盘口列还没拿到高度预算（首帧），档位槽无从撑开，占位自行给一块
 * 固定高度。
 */
export type OrderBookPlaceholderRender = (
  metrics: OrderBookPlaceholderMetrics | undefined,
) => ReactNode;

export type OrderBookPanelState =
  | {
      readonly status: "ready";
      readonly grouping: ReactNode;
      /** ready 态也要带骨架：高度还没测出来时（SIGLA-591）盘口不渲染档位行，仍走这里。 */
      readonly placeholder: OrderBookPlaceholderRender;
      readonly snapshot: RawOrderBookSnapshot;
      /** 快照已离开实时流超过宽限期：继续显示但淡化，不假装它是实时的。 */
      readonly stale: boolean;
    }
  | {
      readonly status: "unready";
      readonly grouping: ReactNode;
      readonly placeholder: OrderBookPlaceholderRender;
    };

/** 最新成交相对上一笔的方向（perps / spot 两 context 同一口径的结构性契约）。 */
export type BookPriceDirection = "up" | "down" | "flat";

export interface OrderBookPanelMetrics {
  readonly midPx: string | undefined;
  readonly mid: BigNumber | null;
  readonly spread: BigNumber | null;
  readonly spreadPct: BigNumber | null;
  readonly spreadBps: BigNumber | null;
}

/** 中缝展示的最新成交价 + tick 方向；无成交时 `lastPx` 为 undefined。 */
export interface OrderBookLastTrade {
  readonly lastPx: string | undefined;
  readonly direction: BookPriceDirection;
}

export interface OrderBookLevelSelection {
  readonly level: {
    readonly px: string;
    readonly total: string;
    readonly totalQuote: string;
  };
  readonly side: "bid" | "ask";
  readonly column: "price" | "size" | "total";
  readonly unit: OrderSizeUnit;
}

interface OrderBookPanelProps {
  readonly market: OrderBookMarketConfig;
  readonly book: OrderBookPanelState;
  readonly metrics: OrderBookPanelMetrics;
  readonly lastTrade: OrderBookLastTrade;
  /** 缺省 = 只读盘口（尚无可回填的下单票据）：点价位无动作，档位详情不出「回填」键。 */
  readonly onPickLevel?: (selection: OrderBookLevelSelection) => void;
  readonly hasOwnOrderAtLevel?: (side: "bid" | "ask", price: string) => boolean;
  /**
   * 盘口列总高（pt）= 两列高度预算（下单卡实测高，SIGLA-591），直接钉在根节点上——两列底边
   * 齐平由布局保证。未测出前为 undefined：列按内容自然撑高，只渲染骨架。
   */
  readonly height?: number;
  /** 堆在盘口头部之上、同属盘口列的内容（perps 的 funding 条）；spot 无。 */
  readonly leading?: ReactNode;
}

function BookRow({
  display,
  level,
  side,
  hasOwnOrder,
  onPick,
  onShowDetails,
}: {
  display: BookRowDisplay;
  level: OrderBookLevel;
  side: "bid" | "ask";
  hasOwnOrder: boolean;
  onPick: (column: "price" | "size" | "total", level: OrderBookLevel, side: "bid" | "ask") => void;
  onShowDetails: (level: OrderBookLevel, side: "bid" | "ask") => void;
}) {
  const colors = useThemeColors();
  const { t } = useLingui();
  const { formatOfficialPrice, market, maxTotal, unit, rowHeight } = display;
  const formattedPrice = formatOfficialPrice(level.px);
  // 数量列显示的是**该档量**（币安 App 与 HL 官方 Size 列同口径），累计量只进深度条与详情
  // sheet；但点它回填的仍是累计量（ADR-0103 镜像 HL 官方，见 perps CONTEXT「盘口档位回填」）。
  const formattedSize =
    unit === "base"
      ? market.formatSizeForDisplay(level.sz)
      : market.formatOrderBookQuoteValue(level.quoteSize);
  const ownOrderDescription = hasOwnOrder ? t`Your open order` : undefined;
  const detailsHint = t({ message: "Level details", context: "order-book" });
  const showDetails = (): void => onShowDetails(level, side);
  return (
    // 行高显式钉死（不吃 padding + 自然行高的合成结果）：它是推导档数的分母，必须与
    // 币种价格字符数、系统字体档位无关，见 orderBookDepth.ts。
    <View className="relative flex-row items-center justify-between" style={{ height: rowHeight }}>
      <OrderBookDepthBar
        maxTotal={maxTotal}
        side={side}
        testID={`trade-order-book-depth-${side}-${level.px}`}
        total={level.total}
      />
      {hasOwnOrder && (
        <OwnOrderMarker
          foreground={colors.foreground}
          testID={`trade-order-book-own-order-${side}-${level.px}`}
        />
      )}
      <Pressable
        className="w-[76px]"
        accessibilityLabel={
          ownOrderDescription === undefined
            ? formattedPrice
            : `${formattedPrice}, ${ownOrderDescription}`
        }
        accessibilityHint={detailsHint}
        accessibilityRole="button"
        testID={`trade-order-book-price-${side}-${level.px}`}
        onPress={() => onPick("price", level, side)}
        onLongPress={showDetails}
      >
        <BookText
          className={`font-mono ${toneClass(side === "bid" ? "long" : "short")}`}
          lineHeight={ROW_LINE_HEIGHT}
          fontSize={resolveBookFontSize({
            length: formattedPrice.length,
            boxWidth: PRICE_COLUMN_WIDTH,
            baseFontSize: ROW_FONT_SIZE,
          })}
        >
          {formattedPrice}
        </BookText>
      </Pressable>
      {/* Total 列没了以后，档位详情改由长按打开（两格都挂，等价于整行长按）。 */}
      <Pressable
        className="flex-1 items-end"
        accessibilityLabel={
          ownOrderDescription === undefined
            ? formattedSize
            : `${formattedSize}, ${ownOrderDescription}`
        }
        accessibilityHint={detailsHint}
        accessibilityRole="button"
        testID={`trade-order-book-size-${side}-${level.px}`}
        onPress={() => onPick("size", level, side)}
        onLongPress={showDetails}
      >
        <BookText
          className="font-mono text-muted-foreground"
          lineHeight={ROW_LINE_HEIGHT}
          fontSize={resolveBookFontSize({
            length: formattedSize.length,
            boxWidth: SIZE_COLUMN_WIDTH,
            baseFontSize: ROW_FONT_SIZE,
          })}
        >
          {formattedSize}
        </BookText>
      </Pressable>
    </View>
  );
}

/**
 * 深度不足时的占位行（HL 返回档数少于推导值 / grouping 变粗 / 冷门币）。撑住行高让两列
 * 底边仍齐平，不可点——它背后没有真实档位，回填无从谈起。
 */
function BookPlaceholderRow({
  side,
  index,
  rowHeight,
}: {
  side: "bid" | "ask";
  index: number;
  rowHeight: number;
}) {
  return (
    <View
      accessible={false}
      className="flex-row items-center"
      importantForAccessibility="no-hide-descendants"
      style={{ height: rowHeight }}
      testID={`trade-order-book-placeholder-${side}-${index}`}
    >
      <BookText
        className="w-[76px] font-mono text-caption text-text-3"
        lineHeight={ROW_LINE_HEIGHT}
      >
        —
      </BookText>
    </View>
  );
}

/**
 * 占位行的身份是**槽位**，不是数据：一侧最多 `BOOK_MAX_SIDE_DEPTH` 个槽，槽名固定不随
 * 渲染次数变化，故 key 取自这张常量表而不是数组下标。
 */
const PLACEHOLDER_SLOT_KEYS = Array.from(
  { length: BOOK_MAX_SIDE_DEPTH },
  (_unused, slot) => `placeholder-slot-${slot}`,
);

function placeholderRows(
  count: number,
  side: "bid" | "ask",
  display: BookRowDisplay,
): ReadonlyArray<ReactNode> {
  return PLACEHOLDER_SLOT_KEYS.slice(0, Math.max(0, count)).map((slotKey, slot) => (
    <BookPlaceholderRow
      key={`${side}-${slotKey}`}
      index={slot}
      rowHeight={display.rowHeight}
      side={side}
    />
  ));
}

export function OrderBookPanel({
  market,
  book: bookState,
  metrics,
  lastTrade,
  onPickLevel,
  hasOwnOrderAtLevel,
  height,
  leading,
}: OrderBookPanelProps) {
  const colors = useThemeColors();
  const { t } = useLingui();
  const sizeUnit = useOrderSizeUnit();
  const supportsQuoteUnit = market.supportsQuoteUnit;
  const displayedSizeUnit = supportsQuoteUnit ? sizeUnit : "base";

  // 档数由档位槽实测高推导（槽高 = 盘口列高减去自然高部件，布局引擎算，见 BookSideSlot）。
  // 列高未定时槽撑不开、量到的数不作数；槽高未测出前 sideDepth 为 undefined，只渲染骨架。
  const [measuredSlotHeight, setMeasuredSlotHeight] = useState<number>();
  const onSlotLayout = (event: LayoutChangeEvent): void => {
    setMeasuredSlotHeight(event.nativeEvent.layout.height);
  };
  const slotHeight = height === undefined ? undefined : measuredSlotHeight;
  const sideDepth =
    slotHeight === undefined
      ? undefined
      : resolveSideDepth({
          slotHeight,
          rowHeight: BOOK_ROW_HEIGHT,
          min: BOOK_MIN_SIDE_DEPTH,
          max: BOOK_MAX_SIDE_DEPTH,
        });
  const snapshot =
    bookState.status === "ready" && sideDepth !== undefined ? bookState.snapshot : undefined;
  const book = projectOrderBook(snapshot?.bids ?? [], snapshot?.asks ?? [], sideDepth ?? 0);
  const rowDisplay: BookRowDisplay = {
    formatOfficialPrice: market.formatOfficialPrice,
    market,
    maxTotal: book.maxTotal,
    unit: displayedSizeUnit,
    // floor 后剩的余高摊回行距，档位铺满槽（见 resolveSideRowHeight）。
    rowHeight:
      slotHeight === undefined || sideDepth === undefined
        ? BOOK_ROW_HEIGHT
        : resolveSideRowHeight({ slotHeight, sideDepth, nominalRowHeight: BOOK_ROW_HEIGHT }),
  };
  const pickLevel = (
    column: "price" | "size" | "total",
    level: OrderBookLevel,
    side: "bid" | "ask",
  ): void => {
    onPickLevel?.({
      level: {
        px: level.px,
        total: level.total.toFixed(),
        totalQuote: level.totalQuote.toFixed(),
      },
      side,
      column,
      unit: displayedSizeUnit,
    });
  };
  // 档位详情 sheet 由面板自持（ADR-0233）：主体 = 点按那一刻的档位快照，在场时再点别的档位 declined。
  const levelDetails = useSheetWith<LevelDetailSubject>();
  const showLevelDetails = (level: OrderBookLevel, side: "bid" | "ask"): void => {
    const details = book.detailsFor(level, metrics.midPx);
    void levelDetails.present({
      level,
      side,
      values: {
        distanceFromMid:
          details.distanceFromMid === null
            ? "—"
            : `${withThousands(formatPercent(details.distanceFromMid, 4))}%`,
        averagePrice:
          details.averagePrice === null
            ? "—"
            : market.formatOfficialPriceFormatted(details.averagePrice),
        cumulativeBase: market.formatSizeForDisplay(details.cumulativeBase),
        cumulativeQuote: market.formatOrderBookQuoteValue(details.cumulativeQuote),
      },
    });
  };
  const detailSubject = levelDetails.subject;

  const bidPct = ratioToPercent(book.bidRatio);
  const formattedLastPx =
    lastTrade.lastPx === undefined ? "—" : market.formatOfficialPrice(lastTrade.lastPx);
  const formattedSpreadBps =
    metrics.spreadBps === null ? "—" : `${withThousands(formatPercent(metrics.spreadBps, 1))} bps`;

  const sized = height !== undefined;
  return (
    // 根节点高度 = 下单卡实测高：两列底边齐平由布局保证（SIGLA-591）。未定高时不能用 flex-1
    // （RN 里无高父容器下的 flex-1 子节点会塌成 0），只按内容撑高。
    <View className="w-[152px]" style={sized ? { height } : undefined}>
      {leading}
      {/*
        陈旧快照照常渲染、照常可点（陈旧窗口被重订阅往返封顶），只淡化——不假装它是实时的，
        也不为不到 1s 的窗口加一个禁用态闪烁。淡化不罩 `leading`（funding 条不随盘口陈旧）。
      */}
      <View
        className={`${sized ? "flex-1" : ""} ${bookState.status === "ready" && bookState.stale ? "opacity-60" : ""}`}
      >
        {/*
          头部单行（照官方 App 参考：左「Price」静态标签，右当前数量单位 + ⇄ 图标可点切
          base ↔ quote）。`supportsQuoteUnit` 为假时（HIP-3）右格降级成静态 base coin 文本，
          不挂图标——见 `OrderBookMarketConfig.supportsQuoteUnit` 的注释。
        */}
        <View className="mb-1.5 flex-row items-center justify-between">
          <BookText
            testID="trade-order-book-header"
            className="text-label font-semibold text-text-3"
          >
            <Trans>Price</Trans>
          </BookText>
          {supportsQuoteUnit ? (
            <Pressable
              testID="trade-order-book-unit"
              accessibilityLabel={t({ message: "Size unit", context: "order-book" })}
              accessibilityRole="button"
              className="flex-row items-center gap-1"
              onPress={() => setOrderSizeUnit(sizeUnit === "base" ? "quote" : "base")}
            >
              <BookText testID="trade-order-book-unit-label" className="text-caption text-text-3">
                {sizeUnit === "base" ? market.baseCoin : market.quoteCoin}
              </BookText>
              <Icon name="swap-horizontal" size={12} color={colors.text3} />
            </Pressable>
          ) : (
            <BookText testID="trade-order-book-unit-label" className="text-caption text-text-3">
              {market.baseCoin}
            </BookText>
          )}
        </View>

        {bookState.status === "unready" || sideDepth === undefined ? (
          bookState.placeholder(
            sized ? { sideDepth, rowHeight: rowDisplay.rowHeight, onSlotLayout } : undefined,
          )
        ) : (
          <>
            <BookSideSlot side="ask" onLayout={onSlotLayout}>
              {/* 深度不足时空位补在远离中缝的一端，最优档始终贴着中缝。 */}
              {placeholderRows(sideDepth - book.asks.length, "ask", rowDisplay)}

              {/*
                asks：投影档反转（最优卖贴近中价行）。key 用「距中缝的名次」而非价格：最优档价格
                一变，按价格 key 的行整行卸载重挂，正在进行的按压（pressIn 之后、press 之前）
                随旧 Pressable 一起被丢掉，点击永不触发（SIGLA-1217）。
              */}
              {book.asks
                .map((lvl, rank) => (
                  <BookRow
                    key={`a${rank}`}
                    display={rowDisplay}
                    level={lvl}
                    side="ask"
                    hasOwnOrder={hasOwnOrderAtLevel?.("ask", lvl.px) ?? false}
                    onPick={pickLevel}
                    onShowDetails={showLevelDetails}
                  />
                ))
                .reverse()}
            </BookSideSlot>

            {/*
              中缝 = 最新成交价（tick 着色）+ 基点价差，照设计稿
              https://github.com/berthlab/berth/blob/design-legacy-final/docs/design-system/Berth/src/screen-trade.jsx 的盘口中缝。
              权威 BBO mid 仍在（metrics.mid 供档位详情的 distanceFromMid 用），只是不再上屏。
            */}
            <View
              className="my-[3px] flex-row items-baseline justify-between border-y border-hair py-[5px]"
              style={{ height: BOOK_SEAM_BOX_HEIGHT }}
              testID="trade-order-book-seam"
            >
              {/* 长价格在 150pt 宽面板里会挤掉 bps：最新价占定宽并按长度降字号，bps 不参与压缩。 */}
              <BookText
                testID="trade-order-book-last"
                className={`w-[94px] text-title font-mono-bold ${toneClass(priceDirectionTone(lastTrade.direction))}`}
                lineHeight={SEAM_LINE_HEIGHT}
                fontSize={resolveBookFontSize({
                  length: formattedLastPx.length,
                  boxWidth: SEAM_PRICE_WIDTH,
                  baseFontSize: SEAM_FONT_SIZE,
                })}
              >
                {formattedLastPx}
              </BookText>
              {/*
                bps 吃中缝剩下的宽度并同样按长度降字号：低流动性 spot 的 spread 能到四位数
                （`1053.9 bps`），若它也定宽/不压缩，两格加起来会把 150pt 的面板顶出去。
                最新价是主读数，永远不让它被挤。
              */}
              <BookText
                testID="trade-order-book-spread-bps"
                className="flex-1 pl-1 text-right font-mono text-label text-text-3"
                lineHeight={SEAM_LINE_HEIGHT}
                fontSize={resolveBookFontSize({
                  length: formattedSpreadBps.length,
                  boxWidth: SEAM_BPS_WIDTH,
                  baseFontSize: SEAM_BPS_FONT_SIZE,
                })}
              >
                {formattedSpreadBps}
              </BookText>
            </View>

            <BookSideSlot side="bid">
              {/* bids：最优买在上；key 用名次，理由同 asks */}
              {book.bids.map((lvl, rank) => (
                <BookRow
                  key={`b${rank}`}
                  display={rowDisplay}
                  level={lvl}
                  side="bid"
                  hasOwnOrder={hasOwnOrderAtLevel?.("bid", lvl.px) ?? false}
                  onPick={pickLevel}
                  onShowDetails={showLevelDetails}
                />
              ))}
              {placeholderRows(sideDepth - book.bids.length, "bid", rowDisplay)}
            </BookSideSlot>

            {/* 买卖比条 */}
            <View
              className="mt-2.5 flex-row items-center gap-1.5"
              style={{ height: BOOK_RATIO_ROW_HEIGHT }}
              testID="trade-order-book-ratio"
            >
              <BookText className={`text-label font-mono-bold ${toneClass("long")}`}>
                {withThousands(formatPercent(bidPct, 1))}%
              </BookText>
              <View className="h-[5px] flex-1 flex-row overflow-hidden rounded-xs">
                <View style={{ width: `${bidPct.toNumber()}%`, backgroundColor: colors.long }} />
                <View className="flex-1" style={{ backgroundColor: colors.short }} />
              </View>
              <BookText className={`text-label font-mono-bold ${toneClass("short")}`}>
                {withThousands(formatRatioPercent(book.bidRatio.minus(1).negated(), 1))}%
              </BookText>
            </View>
          </>
        )}

        {/* grouping 入口挪到盘口底部，贴买卖比条下方（照设计稿 screen-trade.jsx 的位置，非头部） */}
        <View className="mt-1.5 flex-row">{bookState.grouping}</View>
      </View>
      <Sheet controller={levelDetails.controller} testID="order-book-level-details-sheet">
        {detailSubject === null ? null : (
          <OrderBookLevelDetailSheet
            baseCoin={market.baseCoin}
            quoteCoin={market.quoteCoin === "" ? undefined : market.quoteCoin}
            {...detailSubject.values}
            onClose={levelDetails.controller.cancel}
            onFillTotal={
              onPickLevel === undefined
                ? undefined
                : () => {
                    pickLevel("total", detailSubject.level, detailSubject.side);
                    levelDetails.controller.confirm();
                  }
            }
          />
        )}
      </Sheet>
    </View>
  );
}

interface LevelDetailSubject {
  readonly level: OrderBookLevel;
  readonly side: "bid" | "ask";
  /** 四项可读值（触发点格式化）。 */
  readonly values: Pick<
    ComponentProps<typeof OrderBookLevelDetailSheet>,
    "distanceFromMid" | "averagePrice" | "cumulativeBase" | "cumulativeQuote"
  >;
}
