import type { JSX } from "react";
import { createPortal } from "react-dom";
import { Trans, useLingui } from "@lingui/react/macro";
import { GripVertical, X } from "lucide-react";

import type { QuickOrderFloatingPosition } from "@sigla/trade-settings";
import {
  isEditAcceptable,
  readInsertionHint,
  sanitizeNumberInput,
} from "@sigla/uikit/lib/number-input";
import { cn } from "@sigla/uikit/lib/utils";
import { Button } from "@sigla/uikit/ui/button";
import { BuyButton, SellButton } from "@sigla/uikit/ui/buy-sell-button";
import { Input } from "@sigla/uikit/ui/input";

import { useTradeChartChrome } from "../../tradeSurfaceStore";
import { useFloatingQuickOrderDrag } from "./useFloatingQuickOrderDrag";

interface FloatingQuickOrderProps {
  readonly coin: string;
  readonly marketPrice: string | null;
  readonly amount: string;
  readonly position: QuickOrderFloatingPosition;
  readonly isSubmitting: boolean;
  readonly buyDisabled: boolean;
  readonly sellDisabled: boolean;
  /** 图表容器：浮窗 portal 进来并以它为定位基准（absolute），拖动 / 尺寸变化都夹在它内部。 */
  readonly portalContainer: HTMLElement;
  readonly onAmountChange: (amount: string) => void;
  readonly onPositionChange: (position: QuickOrderFloatingPosition) => void;
  readonly onBuy: () => void;
  readonly onSell: () => void;
  readonly onClose: () => void;
}

export function FloatingQuickOrder({
  coin,
  marketPrice,
  amount,
  position,
  isSubmitting,
  buyDisabled,
  sellDisabled,
  portalContainer,
  onAmountChange,
  onPositionChange,
  onBuy,
  onSell,
  onClose,
}: FloatingQuickOrderProps): JSX.Element {
  const { t } = useLingui();
  const chrome = useTradeChartChrome();
  const {
    floatingRef,
    position: dragPosition,
    isDragging,
    dragHandleProps,
  } = useFloatingQuickOrderDrag(position, onPositionChange, portalContainer, {
    top: chrome.topInset + 8,
    left: chrome.leftInset + 8,
  });

  return createPortal(
    <>
      {isDragging && (
        <div
          aria-hidden
          data-testid="quick-order-drag-shield"
          className="fixed inset-0 z-30 cursor-move select-none"
        />
      )}
      <div
        ref={floatingRef}
        data-testid="quick-order-floating-window"
        className={cn(
          "bg-popover text-popover-foreground border-overlay-ring shadow-overlay rounded-container absolute top-0 left-0 z-40 hidden h-12 items-stretch overflow-hidden border will-change-transform [--border:var(--overlay-border)] min-[1024px]:flex",
          chrome.hasOpenOverlay && "pointer-events-none invisible",
        )}
        style={{ transform: `translate3d(${dragPosition.x}px, ${dragPosition.y}px, 0)` }}
      >
        <Button
          type="button"
          variant="ghost"
          size="small"
          iconOnly
          className="border-border/70 h-full cursor-move touch-none rounded-none border-r p-0"
          aria-label={t`Move Quick Order window`}
          {...dragHandleProps}
        >
          <GripVertical className="text-muted-foreground size-3.5" />
        </Button>
        <BuyButton
          type="button"
          size="small"
          className="text-label h-full min-w-[100px] flex-col gap-0 rounded-none px-3 py-1 leading-4"
          loading={isSubmitting}
          disabled={buyDisabled}
          onClick={onBuy}
        >
          <span>
            <Trans>Market Buy</Trans>
          </span>
          {marketPrice && (
            <span className="text-caption font-mono leading-3 font-medium tabular-nums opacity-80">
              {marketPrice}
            </span>
          )}
        </BuyButton>
        <div className="bg-fill-2/70 border-border flex w-[140px] flex-col items-center justify-center border-x px-3">
          <label
            htmlFor="quick-order-amount"
            className="text-muted-foreground text-caption leading-3 font-medium"
          >
            <Trans>Amount ({coin})</Trans>
          </label>
          <Input
            id="quick-order-amount"
            variant="bare"
            size="xs"
            align="center"
            className="w-full focus-within:border-transparent [&_[data-slot=input-control]]:font-mono [&_[data-slot=input-control]]:font-semibold [&_[data-slot=input-control]]:tabular-nums"
            inputMode="decimal"
            aria-label={t`Quick Order amount`}
            placeholder={t`Amount`}
            value={amount}
            onChange={(event) => {
              // 多字符插入整块闸（粘贴 / 拖放）与其它数字框同一口径（SIGLA-1096/1314）：
              // 夹杂非数字整块拒收，不剥字符提取数字；单字符键入放行交逐键清洗。
              const acceptable = isEditAcceptable(
                amount,
                event.target.value,
                {},
                readInsertionHint(event.nativeEvent),
              );
              if (!acceptable) return;
              onAmountChange(sanitizeNumberInput(event.target.value));
            }}
          />
        </div>
        <SellButton
          type="button"
          size="small"
          className="text-label h-full min-w-[100px] flex-col gap-0 rounded-none px-3 py-1 leading-4"
          loading={isSubmitting}
          disabled={sellDisabled}
          onClick={onSell}
        >
          <span>
            <Trans>Market Sell</Trans>
          </span>
          {marketPrice && (
            <span className="text-caption font-mono leading-3 font-medium tabular-nums opacity-80">
              {marketPrice}
            </span>
          )}
        </SellButton>
        <Button
          type="button"
          variant="ghost"
          size="small"
          iconOnly
          className="border-border/70 h-full rounded-none border-l p-0"
          aria-label={t`Close Floating Window`}
          onClick={onClose}
        >
          <X className="text-muted-foreground size-3.5" />
        </Button>
      </div>
    </>,
    portalContainer,
  );
}
