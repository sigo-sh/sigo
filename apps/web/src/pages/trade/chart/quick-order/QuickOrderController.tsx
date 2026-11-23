import type { JSX } from "react";

import type { PerpMarket } from "@sigla/perps";
import type { ChartQuickOrderPoint, ChartToolbarAnchor } from "@sigla/widgets/tradingview";

import { OrderConfirmDialog } from "../../OrderConfirmDialog";
import { FloatingQuickOrder } from "./FloatingQuickOrder";
import { QuickOrderDialog } from "./QuickOrderDialog";
import { QuickOrderMenu } from "./QuickOrderMenu";
import { QuickOrderSettings } from "./QuickOrderSettings";
import { useQuickOrderController } from "./useQuickOrderController";

interface QuickOrderControllerProps {
  readonly market: PerpMarket;
  readonly markPrice: string | undefined;
  readonly midPrice: string | undefined;
  readonly point: ChartQuickOrderPoint | null;
  readonly settingsAnchor: ChartToolbarAnchor | null;
  readonly onDismissPoint: () => void;
  readonly onDismissSettings: () => void;
  readonly onDrawHorizontalLine: (point: ChartQuickOrderPoint, price: string) => void;
  readonly portalContainer?: HTMLElement | null | undefined;
}

export function QuickOrderController({
  market,
  markPrice,
  midPrice,
  point,
  settingsAnchor,
  onDismissPoint,
  onDismissSettings,
  onDrawHorizontalLine,
  portalContainer,
}: QuickOrderControllerProps): JSX.Element {
  const controller = useQuickOrderController({
    market,
    markPrice,
    midPrice,
    point,
    onDismissPoint,
  });
  const selection = controller.selection;
  // 下架市场不再接受任何新订单（https://hyperliquid.gitbook.io/hyperliquid-docs/trading/delisting）：
  // 只留偏好设置，「+」菜单与悬浮 Quick Order 不渲染；下单弹窗 / 确认弹窗只能从这两处打开（SIGLA-863）。
  const tradable = market.isTradable;

  return (
    <>
      <QuickOrderSettings
        anchor={settingsAnchor}
        preferences={controller.preferences}
        portalContainer={portalContainer}
        onClose={onDismissSettings}
        onEnabledChange={controller.setEnabled}
        onFloatingEnabledChange={controller.setFloatingEnabled}
        onPlusEnabledChange={controller.setPlusEnabled}
      />

      {tradable &&
        controller.effectivePlusEnabled &&
        point &&
        selection &&
        selection.status !== "invalid" && (
          <QuickOrderMenu
            coin={market.coin}
            point={point}
            selection={selection}
            portalContainer={portalContainer}
            onDismiss={onDismissPoint}
            onLimit={() => {
              controller.openSelectionTicket(selection, "limit");
            }}
            onTakeMarket={() => {
              controller.openSelectionTicket(selection, "takeMarket");
            }}
            onCreate={() => {
              controller.openSelectionTicket(selection, "create");
            }}
            onCopy={() => {
              controller.copyPrice(selection);
            }}
            onDrawLine={() => {
              onDrawHorizontalLine(point, selection.price);
              onDismissPoint();
            }}
          />
        )}

      {/* 浮窗以图表容器为定位基准，容器未登记前不渲染（SIGLA-1039）。 */}
      {tradable && controller.showFloating && portalContainer && (
        <FloatingQuickOrder
          coin={market.coin}
          marketPrice={
            midPrice ? market.formatOfficialPriceFormattedForDisplay(midPrice, midPrice) : null
          }
          amount={controller.floatingAmount}
          position={controller.preferences.floatingPosition}
          isSubmitting={controller.isSubmitting}
          buyDisabled={controller.floatingBuyDisabled}
          sellDisabled={controller.floatingSellDisabled}
          portalContainer={portalContainer}
          onAmountChange={controller.setFloatingAmount}
          onPositionChange={controller.setFloatingPosition}
          onBuy={() => {
            controller.submitFloating("buy");
          }}
          onSell={() => {
            controller.submitFloating("sell");
          }}
          onClose={() => {
            controller.setFloatingAmount("");
            controller.setFloatingEnabled(false);
          }}
        />
      )}

      <QuickOrderDialog
        market={market}
        ticket={controller.ticket}
        canSubmit={controller.ticketCanSubmit}
        isSubmitting={controller.isSubmitting}
        portalContainer={portalContainer}
        onChange={controller.updateTicket}
        onClose={controller.closeTicket}
        onSubmit={controller.submitTicket}
      />

      <OrderConfirmDialog
        confirmation={controller.pendingConfirmation}
        market={market}
        state={controller.confirmState}
        portalContainer={portalContainer}
        onConfirm={controller.confirmPendingOrder}
        onVerified={controller.markVerified}
        onOpenChange={(open) => {
          if (!open) controller.dismissConfirmation();
        }}
      />
    </>
  );
}
