import type { JSX, MouseEvent, ReactNode } from "react";
import { Trans, useLingui } from "@lingui/react/macro";

import type { MarketKind } from "@sigla/shared-kernel";
import {
  setCompactTradeTab,
  setTradeLayoutPaneSize,
  useCompactTradeTab,
  useTradeLayoutPaneSizes,
  type CompactTradeTab,
  type MarketPanelLayout,
} from "@sigla/trade-settings";
import { cn } from "@sigla/uikit";
import { useResizableHeight } from "@sigla/uikit/hooks/use-resizable-height";
import { useResizableWidth } from "@sigla/uikit/hooks/use-resizable-width";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@sigla/uikit/ui/tabs";

import { useTradeBotDock } from "@/platform/bot/tradeBotDock";
import type { TradeLayoutMode } from "@/platform/trade/useTradeLayoutMode";

import { getDefaultPaneHeight } from "./defaultPaneHeight";

type CompactTab = CompactTradeTab;

export interface ResponsiveTradeSlots {
  readonly favoriteBar: ReactNode;
  readonly header?: ReactNode;
  readonly positions?: ReactNode;
  readonly market?: ReactNode;
  readonly chart: ReactNode;
  readonly form?: ReactNode;
  readonly account?: ReactNode;
}

export interface CompactTradeSlots {
  readonly header?: ReactNode;
  readonly market?: ReactNode;
  readonly trades?: ReactNode;
  readonly funding?: ReactNode;
  /** 市场群嵌入预览（ADR-0284 §3）：只在页签选中时挂载，才能做到「选中才拉取」。 */
  readonly chat?: ((active: boolean) => ReactNode) | undefined;
  readonly orderBar?: ReactNode;
}

export interface ResponsiveTradeLayoutProps {
  readonly kind: MarketKind;
  readonly mode: TradeLayoutMode;
  readonly isTradeFormOnRight: boolean;
  readonly marketPanelLayout: MarketPanelLayout;
  readonly slots: ResponsiveTradeSlots;
  readonly compact: CompactTradeSlots;
}

// 稿 `max(300px, …)`：底部持仓区 / 账户区的最小高度。
const BOTTOM_PANEL_MIN_HEIGHT = 300;
/** 切到 Bot tab 时下单栏宽度不足 320 临时撑到 320，切回 Order 恢复（ADR-0201 §1）。 */
const BOT_TAB_MIN_WIDTH = 320;
const LARGE_MARKET_WIDTH = "clamp(500px, 38vw, 720px)";

/*
  拖拽柄几何（ADR-0223 Addendum（2026-10-31））：pane 间只隔 1px 发丝线，柄是叠在线上的透明命中区——
  宽（竖线）/ 高（横线）= `--shell-gap`，中心对准发丝线中心（偏移 = 半个 gap + 0.5px 线宽）；
  所在 pane 有 overflow-hidden 会裁掉负偏移时，命中区收进 pane 内侧半个 gap、高亮条贴线。
*/
const HANDLE_CENTERED_LEFT = "-left-[calc(var(--shell-gap)/2+0.5px)] w-shell-gap justify-center";
const HANDLE_CENTERED_RIGHT = "-right-[calc(var(--shell-gap)/2+0.5px)] w-shell-gap justify-center";
const HANDLE_CENTERED_BOTTOM = "-bottom-[calc(var(--shell-gap)/2+0.5px)] h-shell-gap";
const HANDLE_INSET_LEFT = "left-0 w-[calc(var(--shell-gap)/2)] justify-start";

interface PaneResizeHandleProps {
  /** x = 左右拖（竖线）；y = 上下拖（横线） */
  readonly axis: "x" | "y";
  readonly label: string;
  readonly isDragging: boolean;
  readonly onMouseDown: (event: MouseEvent) => void;
  /** 定位 + 命中区尺寸（上面的 HANDLE_* 常量） */
  readonly className: string;
}

/** 叠在 1px 发丝线上的拖拽柄：静止透明，hover / 拖拽时中间 3px 高亮条。 */
function PaneResizeHandle({
  axis,
  label,
  isDragging,
  onMouseDown,
  className,
}: PaneResizeHandleProps) {
  return (
    // eslint-disable-next-line no-restricted-syntax -- 拖拽分隔线是透明原生控制，uikit Button 会引入按钮尺寸/视觉语义。
    <button
      type="button"
      aria-label={label}
      onMouseDown={onMouseDown}
      className={cn(
        "group absolute z-20 flex",
        axis === "x"
          ? "inset-y-0 cursor-col-resize"
          : "inset-x-0 cursor-row-resize flex-col justify-center",
        className,
      )}
    >
      <span
        className={cn(
          "rounded-control transition-colors",
          axis === "x" ? "h-full w-0.75" : "h-0.75 w-full",
          isDragging ? "bg-muted-foreground" : "group-hover:bg-muted-foreground bg-transparent",
        )}
      />
    </button>
  );
}

function getDefaultFormWidth(): string {
  if (typeof window === "undefined") return "18%";
  if (window.innerWidth >= 1536) return "18.5%";
  if (window.innerWidth >= 1280) return "22%";
  return "25%";
}

function getDefaultMarketWidth(): string {
  if (typeof window === "undefined") return "24%";
  if (window.innerWidth >= 1536) return "23%";
  if (window.innerWidth >= 1280) return "24%";
  return "30%";
}

export function ResponsiveTradeLayout(props: ResponsiveTradeLayoutProps): JSX.Element {
  const botTabActive = useTradeBotDock((state) => state.tab === "bot");
  const { t } = useLingui();
  const { compact, slots } = props;
  // compact 页签选择持久化（ADR-0284 §3 / PRD 故事 2，SIGLA-2319）：刷新、切市场后保住。
  const compactTab = useCompactTradeTab();
  const isCompact = props.mode === "compact";
  const isPerp = props.kind === "perp";
  const isSpot = props.kind === "spot";
  // outcome 与 spot 同走「Trade 页签内嵌下单区」的 compact 形态（官方窄屏 /trade/<slug> 内嵌下单区）。
  const hasFormTab = isSpot || props.kind === "outcome";
  const hasChatTab = compact.chat !== undefined;
  const validCompactTab =
    compactTab === "chart" || compactTab === "market"
      ? compactTab
      : compactTab === "trades" && (isPerp || isSpot)
        ? compactTab
        : compactTab === "funding" && isPerp
          ? "funding"
          : compactTab === "chat" && hasChatTab
            ? "chat"
            : compactTab === "form" && hasFormTab
              ? compactTab
              : "chart";
  const selectedTab = isCompact ? validCompactTab : "chart";
  // 四条分隔柄的记忆住 trade-settings store：设置抽屉的 Reset layout 写回 null，这里立即回默认。
  const paneSizes = useTradeLayoutPaneSizes();

  const {
    height: chartHeight,
    isDragging: isChartDragging,
    containerRef: chartRef,
    handleMouseDown: handleChartMouseDown,
  } = useResizableHeight({
    // 行情槽与图表同处首行：默认高度取盘口面板发布的 11+11 舒适高度。下限仍留 300——
    // 首行是用户可拖的，Tab 档会按实测高度收档；把下限也顶到默认高度（675）会让
    // 「首行 + 底部面板 420」的内容地板过 1100px，小屏再也压不进一屏。
    defaultHeight: getDefaultPaneHeight(),
    minHeight: 300,
    maxHeight: 900,
    value: paneSizes.chartPaneHeight,
    onValueCommit: (size) => setTradeLayoutPaneSize("chartPaneHeight", size),
  });
  const {
    width: formWidth,
    isDragging: isFormDragging,
    containerRef: formRef,
    handleMouseDown: handleFormMouseDown,
  } = useResizableWidth({
    defaultWidth: getDefaultFormWidth(),
    minWidth: 270,
    maxWidth: 480,
    value: paneSizes.orderFormPaneWidth,
    onValueCommit: (size) => setTradeLayoutPaneSize("orderFormPaneWidth", size),
    reverse: !props.isTradeFormOnRight,
  });
  const {
    height: formHeight,
    isDragging: isFormHeightDragging,
    containerRef: formHeightRef,
    handleMouseDown: handleFormHeightMouseDown,
  } = useResizableHeight({
    // 对齐 edgex CreateOrderPanel：默认与 chart 行同高（首次打开两边对齐），此后各自拖、各自按 px 记忆，账户区 flex-1。
    defaultHeight: getDefaultPaneHeight(),
    minHeight: 300,
    maxHeight: 900,
    value: paneSizes.orderFormPaneHeight,
    onValueCommit: (size) => setTradeLayoutPaneSize("orderFormPaneHeight", size),
  });
  const {
    width: marketWidth,
    isDragging: isMarketDragging,
    containerRef: marketRef,
    handleMouseDown: handleMarketMouseDown,
  } = useResizableWidth({
    defaultWidth: getDefaultMarketWidth(),
    minWidth: 250,
    maxWidth: 360,
    value: paneSizes.marketPaneWidth,
    onValueCommit: (size) => setTradeLayoutPaneSize("marketPaneWidth", size),
  });

  return (
    <>
      <div
        data-testid="responsive-trade-layout"
        data-layout-mode={props.mode}
        data-market-kind={props.kind}
        style={
          isCompact
            ? undefined
            : {
                // 左右两列共用一条内容地板：取较高的上半截 + 底部面板最小高度 + 1px（列内发丝线）。
                // 视口不够时两列一起撑高、由外层 surface 滚动；两列同高，持仓区与账户区
                // flex-1 铺满，底边恒齐。各自挂 min-height 时只有左列溢出，右栏底边会提前收住。
                minHeight: `calc(max(${chartHeight}, ${formHeight}) + ${BOTTOM_PANEL_MIN_HEIGHT}px + 1px)`,
              }
        }
        // ADR-0223 Addendum（2026-10-31）：pane 平铺（bg-card 无圆角）贴满 AppShell 面板，
        // 容器底色 --border 从 1px 间隙里透出 = pane 之间的发丝线；圆角由面板的 overflow-clip 裁。
        className={cn(
          "group/trade bg-border min-h-0 min-w-0 flex-1 gap-px",
          isCompact && "flex min-h-0 flex-col overflow-y-auto",
          !isCompact && "flex",
        )}
      >
        <div
          className={cn(
            isCompact ? "contents" : "flex min-h-0 min-w-0 flex-1 gap-px",
            !isCompact && !props.isTradeFormOnRight && "flex-row-reverse",
          )}
        >
          <div
            data-testid="trade-left-column"
            className={cn(isCompact ? "contents" : "flex min-h-0 min-w-0 flex-1 flex-col gap-px")}
          >
            <div
              ref={chartRef}
              style={isCompact ? undefined : { height: chartHeight }}
              className={cn(
                "relative min-w-0 gap-px",
                // 稿 `flex-shrink:0`：总高超视口时外层 surface 滚动，不压扁图表行。
                // 高度走 inline `chartHeight`，故不再挂会被它盖掉的 `h-full`。
                isCompact ? "order-1 flex shrink-0 flex-col" : "flex shrink-0",
              )}
            >
              <div className="flex min-w-0 flex-1 flex-col gap-px overflow-visible">
                {isCompact ? (
                  <div className="shrink-0">{compact.header}</div>
                ) : (
                  <>
                    {slots.favoriteBar}
                    {slots.header}
                  </>
                )}

                <Tabs
                  value={selectedTab}
                  onValueChange={(value) => setCompactTradeTab(value as CompactTab)}
                  className={cn(
                    "min-w-0 gap-0",
                    !isCompact && "min-h-0 flex-1",
                    isCompact && "trade-card flex shrink-0 flex-col overflow-hidden",
                  )}
                >
                  {isCompact && (
                    <TabsList variant="line" className="mx-3 mt-2">
                      <TabsTrigger value="chart" data-testid="compact-tab-chart">
                        <Trans>Chart</Trans>
                      </TabsTrigger>
                      <TabsTrigger value="market" data-testid="compact-tab-orderbook">
                        <Trans>Order Book</Trans>
                      </TabsTrigger>
                      {(isPerp || isSpot) && (
                        <TabsTrigger value="trades" data-testid="compact-tab-trades">
                          <Trans context="trade-list">Trades</Trans>
                        </TabsTrigger>
                      )}
                      {isPerp && (
                        <TabsTrigger value="funding" data-testid="compact-tab-funding">
                          <Trans>Funding</Trans>
                        </TabsTrigger>
                      )}
                      {hasChatTab && (
                        <TabsTrigger value="chat" data-testid="compact-tab-chat">
                          <Trans>Chat</Trans>
                        </TabsTrigger>
                      )}
                      {hasFormTab && (
                        <TabsTrigger
                          value="form"
                          data-testid={
                            isSpot ? "mobile-spot-tab-trade" : "mobile-outcome-tab-trade"
                          }
                        >
                          <Trans>Trade</Trans>
                        </TabsTrigger>
                      )}
                    </TabsList>
                  )}
                  <TabsContent
                    forceMount
                    value="chart"
                    className={cn(
                      "min-h-0 overflow-hidden",
                      isCompact ? "h-[400px] flex-none" : "h-full flex-1",
                      selectedTab !== "chart" && "hidden",
                    )}
                  >
                    {slots.chart}
                  </TabsContent>
                </Tabs>
              </div>

              <div
                ref={marketRef}
                style={
                  isCompact
                    ? undefined
                    : {
                        width:
                          props.marketPanelLayout === "large" ? LARGE_MARKET_WIDTH : marketWidth,
                      }
                }
                className={cn(
                  "relative min-h-0 min-w-0 overflow-hidden",
                  isCompact ? "trade-card shrink-0" : "shrink-0",
                  // compact 页签内容与上方页签行粘成一块：抵掉中间那条发丝线。
                  isCompact && selectedTab === "market" && "-mt-px",
                  !isCompact &&
                    (props.marketPanelLayout === "large"
                      ? "max-w-180 min-w-125"
                      : "max-w-90 min-w-62.5"),
                  isCompact && selectedTab !== "market" && "hidden",
                )}
                data-testid="trade-market-panel"
                data-market-panel-layout={props.marketPanelLayout}
              >
                {!isCompact && props.marketPanelLayout !== "large" && (
                  // 面板 overflow-hidden，挂在框外（负偏移）会被整条裁掉——命中区收进面板内侧半个 gap，高亮条贴线。
                  <PaneResizeHandle
                    axis="x"
                    label={t`Resize market panel`}
                    isDragging={isMarketDragging}
                    onMouseDown={handleMarketMouseDown}
                    className={HANDLE_INSET_LEFT}
                  />
                )}
                {isCompact ? (compact.market ?? slots.market) : slots.market}
              </div>

              {isCompact && isPerp && selectedTab === "funding" && (
                <div
                  className="trade-card -mt-px h-100 shrink-0 overflow-hidden"
                  data-testid="funding-chart-panel"
                >
                  {compact.funding}
                </div>
              )}

              {isCompact && (isPerp || isSpot) && (
                <div
                  className={cn(
                    "trade-card -mt-px h-100 shrink-0 overflow-hidden",
                    selectedTab !== "trades" && "hidden",
                  )}
                >
                  {compact.trades}
                </div>
              )}

              {isCompact && selectedTab === "chat" && compact.chat !== undefined && (
                <div
                  className="trade-card -mt-px h-100 shrink-0 overflow-hidden"
                  data-testid="compact-chat-panel"
                >
                  {compact.chat(true)}
                </div>
              )}

              {!isCompact && (
                <PaneResizeHandle
                  axis="y"
                  label={t`Resize chart panel`}
                  isDragging={isChartDragging}
                  onMouseDown={handleChartMouseDown}
                  className={HANDLE_CENTERED_BOTTOM}
                />
              )}
            </div>

            <div
              data-testid="trade-positions-panel"
              className={cn(
                "trade-card flex min-w-0 flex-col",
                // 桌面档 min-h-0：flex item 默认 min-height:auto = 内容高，长表（历史表 30 行）会把面板
                // 撑出地板、整页外滚；压掉后面板只吃列内剩余高度，表格在 TabsContent 里自滚。
                // compact：末位 pane 吃满剩余高度并自带底部留白（让出下单抽屉），容器的 --border 底色不外露。
                isCompact
                  ? cn("order-3 min-h-[40vh] shrink-0 grow", isPerp ? "pb-20" : "pb-3")
                  : "min-h-0 flex-1 shrink-0",
              )}
            >
              {slots.positions}
            </div>
          </div>

          <div
            ref={formRef}
            style={
              isCompact
                ? undefined
                : {
                    width: formWidth,
                    minWidth: botTabActive ? BOT_TAB_MIN_WIDTH : undefined,
                  }
            }
            data-testid="trade-right-column"
            className={cn(
              isCompact
                ? "contents"
                : "relative flex h-full min-h-0 min-w-0 shrink-0 flex-col gap-px overflow-visible",
            )}
          >
            {!isCompact && (
              <PaneResizeHandle
                axis="x"
                label={t`Resize order form`}
                isDragging={isFormDragging}
                onMouseDown={handleFormMouseDown}
                className={props.isTradeFormOnRight ? HANDLE_CENTERED_LEFT : HANDLE_CENTERED_RIGHT}
              />
            )}
            <div
              ref={formHeightRef}
              data-testid="trade-form-panel"
              style={isCompact ? undefined : { height: formHeight }}
              className={cn(
                "relative min-w-0",
                isCompact
                  ? hasFormTab && selectedTab === "form"
                    ? "order-2 -mt-px h-100 overflow-y-auto"
                    : "hidden"
                  : "min-h-75 shrink-0 overflow-visible",
              )}
            >
              {isCompact ? (
                hasFormTab && slots.form
              ) : (
                // 稿只有一层滚动：长表单在槽内 pane（trade-card overflow-y-auto）里滚，外层不再套滚动。
                <div className="h-full min-h-0">{slots.form}</div>
              )}
              {!isCompact && (
                <PaneResizeHandle
                  axis="y"
                  label={t`Resize form panel`}
                  isDragging={isFormHeightDragging}
                  onMouseDown={handleFormHeightMouseDown}
                  className={HANDLE_CENTERED_BOTTOM}
                />
              )}
            </div>

            <div
              data-testid="trade-account-slot"
              className={cn("flex min-w-0 flex-col", isCompact ? "hidden" : "flex-1")}
            >
              {!isCompact && slots.account}
            </div>
          </div>
        </div>
      </div>

      {isCompact && compact.orderBar}
    </>
  );
}
