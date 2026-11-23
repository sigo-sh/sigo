/**
 * PerpChartBinding —— perp kind 的图表绑定件（ADR-0026 修订 + ADR-0085 D7）。
 *
 * 自身不渲染图表：跑 perp 的 hooks，把当前符号 / 持仓线 / 挂单线 / 成交标记 / 快捷下单接线
 * 发布到壳局部 store，交给常驻的 `TradeChartHost` 画。**绑定件按 kind 条件渲染**——组件是
 * 条件渲染的，hooks 不是条件调用的，故合法，且非当前 kind 零多余订阅。
 *
 * 仍留在这里渲染的只有 perp 专属浮层（Quick Order / TP-SL 弹窗）：它们 portal 到 host 发布的
 * 图表根节点，跟着 kind 走生灭，不影响图表本身的树位置。
 */
import { useRef, useState, type JSX } from "react";
import type { I18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";

import { useMasterAddress, useTradingWriteEntryAction } from "@sigla/account";
import type { CandleChartSymbol } from "@sigla/charting-library/datafeed";
import {
  useActiveCoin,
  useActiveMarket,
  useActiveMarketReconciler,
  useCancelOrderActions,
  useChartOrderLineWriteEnabled,
  useMarketMid,
  useMarkPrice,
  useOpenOrders,
  usePerpMarkets,
  usePerpsCandleFeed,
  type Order,
} from "@sigla/perps";
import { DEFAULT_PERP_COIN, findChartOrderLineModifyReplacement } from "@sigla/perps/shell";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { useQuickOrderPreferences } from "@sigla/trade-settings";
import { toast } from "@sigla/uikit/ui/sonner";
import {
  encodeChartTicker,
  type ChartOrderLine,
  type ChartQuickOrderPoint,
  type ChartToolbarAnchor,
} from "@sigla/widgets/tradingview";

import { useCancelOrderFeedback } from "@/account/components/account-activity/cancelModifyFeedback";

import {
  usePublishTradeBinding,
  useTradeChartRoot,
  type TradeChartSpec,
  type TradeSurfaceStatus,
} from "../tradeSurfaceStore";
import { useRememberTradeMarket } from "../useRememberTradeMarket";
import { toChartOrderLinePendingLabel } from "./chartOverlaySelectors";
import { QuickOrderController } from "./quick-order/QuickOrderController";
import {
  clearHandledHorizontalLineRequest,
  resolveHorizontalLineRequest,
  type ScopedHorizontalLineRequest,
} from "./quick-order/scopedHorizontalLineRequest";
import { TpslOrderLineCancelDialog } from "./TpslOrderLineCancelDialog";
import { TpslOrderLineModifyDialog } from "./TpslOrderLineModifyDialog";
import {
  useModifyOrderLine,
  type ModifyOrderLineResult,
  type ModifyOrderLineVars,
} from "./useModifyOrderLine";
import { useOrderLines } from "./useOrderLines";
import { usePositionLine } from "./usePositionLine";
import { useTradeMarkers } from "./useTradeMarkers";

function findOrderByLineId(
  orders: ReadonlyArray<Order> | undefined,
  coin: string,
  lineId: string,
): Order | undefined {
  const oid = Number(lineId);
  if (!Number.isSafeInteger(oid)) return undefined;
  return orders?.find((order) => order.coin === coin && order.oid === oid);
}

function modifyBlockedMessage(
  reason: Extract<ModifyOrderLineResult, { status: "blocked" }>["reason"],
  i18n: I18n,
): string {
  switch (reason) {
    case "immediateTriggerRisk":
      return i18n._(msg`Trigger price would fill immediately; modification blocked`);
    case "missingMarkPrice":
      return i18n._(msg`Missing mark price; cannot validate trigger price`);
    case "unsupportedOrderType":
      return i18n._(msg`Modifying this order type is not supported`);
    case "unsupportedTif":
      return i18n._(msg`Modifying this TIF order is not supported`);
  }
}

type OrderLineModifyPhase = "confirming" | "submitting";

interface PendingOrderLineModify {
  readonly request: ModifyOrderLineVars;
  readonly sourceLine: ChartOrderLine;
  readonly targetPrice: string;
  readonly label: string;
  readonly phase: OrderLineModifyPhase;
}

function applyPendingOrderLineModify(
  orderLines: readonly ChartOrderLine[],
  pending: PendingOrderLineModify | null,
  submittingText: string,
  replacementLineId?: string,
): readonly ChartOrderLine[] {
  if (pending === null) return orderLines;

  const replacementLine = orderLines.find((line) => line.id === replacementLineId);
  const currentLine =
    replacementLine ?? orderLines.find((line) => line.id === pending.sourceLine.id);
  const sourceLine = currentLine ?? pending.sourceLine;
  const pendingLine: ChartOrderLine = {
    ...sourceLine,
    price: pending.targetPrice,
    label: pending.phase === "submitting" ? `${pending.label} · ${submittingText}` : pending.label,
    status: "pending",
    editable: false,
    cancellable: false,
  };

  if (currentLine === undefined) return [...orderLines, pendingLine];
  return orderLines.map((line) => (line.id === pendingLine.id ? pendingLine : line));
}

export function PerpChartBinding(): JSX.Element | null {
  useActiveMarketReconciler();

  const { i18n } = useLingui();
  const quickOrderPreferences = useQuickOrderPreferences();
  const quickOrderRequestIdRef = useRef(0);
  const [quickOrderPointState, setQuickOrderPointState] = useState<{
    readonly coin: string;
    readonly point: ChartQuickOrderPoint;
  } | null>(null);
  const [horizontalLineRequest, setHorizontalLineRequest] =
    useState<ScopedHorizontalLineRequest | null>(null);
  const [quickOrderSettingsState, setQuickOrderSettingsState] = useState<{
    readonly coin: string;
    readonly anchor: ChartToolbarAnchor;
  } | null>(null);
  const [pendingOrderLineModify, setPendingOrderLineModify] =
    useState<PendingOrderLineModify | null>(null);
  const [, setOrderLineReconcileRevision] = useState(0);
  const [pendingTpslCancel, setPendingTpslCancel] = useState<Order | null>(null);

  const chartRoot = useTradeChartRoot();
  const candleFeed = usePerpsCandleFeed();
  const { markets, isLoading } = usePerpMarkets();
  const market = useActiveMarket();
  const activeCoin = useActiveCoin();
  const coin = market?.coin ?? "";
  useRememberTradeMarket(market?.coin);
  const entryAction = useTradingWriteEntryAction();
  const master = useMasterAddress();
  const openOrders = useOpenOrders(master, ACTIVE_MARKET_DATA_DEMAND).data;
  const markPrice = useMarkPrice(coin, ACTIVE_MARKET_DATA_DEMAND);
  const midPrice = useMarketMid(coin, ACTIVE_MARKET_DATA_DEMAND);
  const referencePrice = markPrice ?? midPrice;
  const { submitCancelOrder } = useCancelOrderFeedback();
  const modify = useModifyOrderLine();
  const pendingModifyOid = modify.isPending ? modify.variables?.order.oid : undefined;
  const lineWriteEnabled = useChartOrderLineWriteEnabled();
  const cancelActionFor = useCancelOrderActions();
  const pendingCancelOid = cancelActionFor.pendingOid;
  const positionLine = usePositionLine(coin, market);
  // 订单线可否交互：由 perps 用同一个折叠纯核算出（壳取不到 gate，ADR-0108）。
  const orderLines = useOrderLines(coin, market, referencePrice, {
    canAttempt: lineWriteEnabled,
    ...(pendingModifyOid !== undefined ? { pendingModifyOid } : {}),
    ...(pendingCancelOid !== undefined ? { pendingCancelOid } : {}),
  });
  const tradeMarkers = useTradeMarkers(coin, market);

  const activeOrderLineModify =
    pendingOrderLineModify?.request.market.coin === market?.coin ? pendingOrderLineModify : null;
  const replacementOrder =
    activeOrderLineModify?.phase === "submitting" && market
      ? findChartOrderLineModifyReplacement({
          orders: openOrders ?? [],
          original: activeOrderLineModify.request.order,
          market,
          targetPrice: activeOrderLineModify.targetPrice,
        })
      : undefined;
  const displayedOrderLines = applyPendingOrderLineModify(
    orderLines,
    activeOrderLineModify,
    i18n._(msg`Submitting…`),
    replacementOrder ? String(replacementOrder.oid) : undefined,
  );
  const quickOrderPoint =
    quickOrderPointState && quickOrderPointState.coin === market?.coin
      ? quickOrderPointState.point
      : null;
  const quickOrderSettingsAnchor =
    quickOrderSettingsState && quickOrderSettingsState.coin === market?.coin
      ? quickOrderSettingsState.anchor
      : null;
  const activeHorizontalLineRequest = resolveHorizontalLineRequest(horizontalLineRequest, coin);

  const submitOrderLineModify = (pending: PendingOrderLineModify): boolean => {
    runOrderLineModify(pending);
    return true;
  };

  const runOrderLineModify = (pending: PendingOrderLineModify): void => {
    modify.mutate(pending.request, {
      onSuccess: (result) => {
        setPendingOrderLineModify((current) =>
          current?.request === pending.request ? null : current,
        );
        if (result.status === "blocked") {
          toast.error(modifyBlockedMessage(result.reason, i18n));
        }
        if (result.status === "modified") {
          toast.success(i18n._(msg`Modified order`));
        }
      },
      onError: () => {
        setPendingOrderLineModify((current) =>
          current?.request === pending.request ? null : current,
        );
        toast.error(i18n._(msg`The order couldn't be modified. Please try again.`));
      },
    });
  };

  const handleOrderLineMove = (payload: { lineId: string; rawPrice: number }): boolean => {
    if (!market) return false;
    const order = findOrderByLineId(openOrders, coin, payload.lineId);
    if (!order) {
      toast.error(i18n._(msg`Order has been updated; please try again`));
      return false;
    }
    const vars: ModifyOrderLineVars = {
      market,
      order,
      rawPrice: payload.rawPrice,
      ...(markPrice !== undefined ? { markPrice } : {}),
    };
    const sourceLine = orderLines.find((line) => line.id === payload.lineId);
    if (!sourceLine) {
      toast.error(i18n._(msg`Order has been updated; please try again`));
      return false;
    }
    // canvas 原始价 → 会提交的新价：按被改单的 side 对齐合法 tick（ADR-0134 门 2），与 chartOrderLineModify 同源。
    const targetPrice = market.roundToValidTick(payload.rawPrice, order.side);
    const pending: PendingOrderLineModify = {
      request: vars,
      sourceLine,
      targetPrice,
      label: toChartOrderLinePendingLabel(order, market, targetPrice, referencePrice),
      phase: order.isTrigger ? "confirming" : "submitting",
    };
    if (entryAction.disabled) {
      void entryAction.run();
      return false;
    }
    void entryAction.run().then((outcome) => {
      if (!outcome.ran) {
        // TradingView 会先在 canvas 内乐观移动价格；门在意图与 dispatch 之间失效时，
        // 强制重发权威投影，把这次未执行的乐观位置撤回。
        setOrderLineReconcileRevision((revision) => revision + 1);
        return;
      }
      setPendingOrderLineModify(pending);
      if (!order.isTrigger) submitOrderLineModify(pending);
    });
    return true;
  };

  const submitOrderLineCancel = (order: Order): void => {
    if (!market) return;
    const targetMarket = market;
    const action = cancelActionFor({
      market: targetMarket,
      oid: order.oid,
    });
    void submitCancelOrder(action).then((outcome) => {
      if (outcome && !outcome.ran) setPendingTpslCancel(null);
    });
  };

  const handleOrderLineCancel = (payload: { lineId: string }): void => {
    const order = findOrderByLineId(openOrders, coin, payload.lineId);
    if (!order) {
      toast.error(i18n._(msg`Order has been updated; please try again`));
      return;
    }
    // 条件单先进二次确认；普通单直接走成品写动作（门在 run() 里）。
    if (order.isTrigger) {
      void entryAction.run().then((outcome) => {
        if (outcome.ran) setPendingTpslCancel(order);
      });
      return;
    }
    submitOrderLineCancel(order);
  };

  // 价格轴小数位对齐官方（min 小数位上限 + 5 sig figs），随 mark 价量级定 ⇒ 同一个币内也会变；
  // widget 从 resolver 读它并就地施加 minTick override，不重建（ADR-0085 D1）。
  const priceDecimals = market?.priceScaleDecimals(markPrice);
  const ticker = market ? encodeChartTicker("perp", market.coin) : "";
  // 切币 / 切 kind 走 in-place setSymbol（ADR-0085）：TV 会用新 ticker 重新 resolveSymbol，
  // 故 resolver 只认当前市场，认不出的 ticker 返回 null。
  const symbolResolver = (candidate: string): CandleChartSymbol | null =>
    market !== undefined && candidate === ticker && priceDecimals !== undefined
      ? {
          symbol: market.coin,
          displayName: market.coin,
          priceDecimals,
          marketKind: "perp",
          feed: candleFeed,
        }
      : null;

  const spec: TradeChartSpec | null = market
    ? {
        ticker,
        symbolResolver,
        positionLine,
        orderLines: displayedOrderLines,
        onOrderLineMove: handleOrderLineMove,
        onOrderLineCancel: handleOrderLineCancel,
        ...tradeMarkers,
        // 下架市场不再接受任何新订单：价格轴「+」下单菜单不出现（SIGLA-863）。
        quickOrderPlusEnabled:
          market.isTradable && quickOrderPreferences.enabled && quickOrderPreferences.plusEnabled,
        quickOrderSettingsTitle: i18n._(msg`Quick Order settings`),
        onQuickOrderPoint: (point) => {
          if (!market.isTradable) return;
          void entryAction.run().then((outcome) => {
            if (outcome.ran) setQuickOrderPointState({ coin: market.coin, point });
          });
        },
        onQuickOrderSettingsOpen: (anchor) => {
          setQuickOrderSettingsState((current) =>
            current?.coin === market.coin ? null : { coin: market.coin, anchor },
          );
        },
        horizontalLineRequest: activeHorizontalLineRequest,
        onHorizontalLineRequestHandled: (id) => {
          setHorizontalLineRequest((current) => clearHandledHorizontalLineRequest(current, id));
        },
      }
    : null;
  // 空态**只认「默认币都不在 universe 里」**这一种（与改造前 PerpSurface 同判据）：
  // 其余解析不出的 coin 交给 useActiveMarketReconciler 自愈回默认币，期间显示加载中。
  const status: TradeSurfaceStatus =
    market !== undefined
      ? "ready"
      : !isLoading && markets.length > 0 && activeCoin === DEFAULT_PERP_COIN
        ? "empty"
        : "loading";

  usePublishTradeBinding("perp", status, spec, market?.isTradable !== false);

  if (!market) return null;

  return (
    <>
      <div data-testid="current-pair" className="sr-only">
        {market.displayName}
      </div>
      <QuickOrderController
        key={market.coin}
        market={market}
        markPrice={markPrice}
        midPrice={midPrice}
        point={quickOrderPoint}
        settingsAnchor={quickOrderSettingsAnchor}
        onDismissPoint={() => {
          setQuickOrderPointState(null);
        }}
        onDismissSettings={() => {
          setQuickOrderSettingsState(null);
        }}
        onDrawHorizontalLine={(point, price) => {
          quickOrderRequestIdRef.current += 1;
          setHorizontalLineRequest({
            coin: market.coin,
            line: {
              id: quickOrderRequestIdRef.current,
              time: point.time,
              price,
            },
          });
        }}
        portalContainer={chartRoot}
      />
      <TpslOrderLineModifyDialog
        request={
          activeOrderLineModify?.phase === "confirming" ? activeOrderLineModify.request : null
        }
        onConfirm={() => {
          if (activeOrderLineModify?.phase !== "confirming") return;
          const submitting: PendingOrderLineModify = {
            ...activeOrderLineModify,
            phase: "submitting",
          };
          setPendingOrderLineModify(submitting);
          submitOrderLineModify(submitting);
        }}
        onOpenChange={(open) => {
          if (open) return;
          setPendingOrderLineModify((current) =>
            current?.phase === "confirming" ? null : current,
          );
        }}
        portalContainer={chartRoot}
      />
      <TpslOrderLineCancelDialog
        order={pendingTpslCancel}
        market={market}
        onConfirm={() => {
          if (pendingTpslCancel === null) return;
          const order = pendingTpslCancel;
          setPendingTpslCancel(null);
          submitOrderLineCancel(order);
        }}
        onOpenChange={(open) => {
          if (!open) setPendingTpslCancel(null);
        }}
        portalContainer={chartRoot}
      />
    </>
  );
}
