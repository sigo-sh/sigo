import type { JSX } from "react";
import { Trans } from "@lingui/react/macro";

import type { QuickOrderSelection } from "@sigla/perps";
import { Button } from "@sigla/uikit/ui/button";
import { Popover, PopoverAnchor, PopoverContent } from "@sigla/uikit/ui/popover";
import type { ChartQuickOrderPoint } from "@sigla/widgets/tradingview";

interface QuickOrderMenuProps {
  readonly coin: string;
  readonly point: ChartQuickOrderPoint;
  readonly selection: Exclude<QuickOrderSelection, { status: "invalid" }>;
  readonly portalContainer?: HTMLElement | null | undefined;
  readonly onDismiss: () => void;
  readonly onLimit: () => void;
  readonly onTakeMarket: () => void;
  readonly onCreate: () => void;
  readonly onCopy: () => void;
  readonly onDrawLine: () => void;
}

export function QuickOrderMenu({
  coin,
  point,
  selection,
  portalContainer,
  onDismiss,
  onLimit,
  onTakeMarket,
  onCreate,
  onCopy,
  onDrawLine,
}: QuickOrderMenuProps): JSX.Element {
  const anchorY = Math.max(44, point.anchorY);
  const ready = selection.status === "ready";
  const canCreate = selection.status !== "marketUnavailable";

  return (
    <Popover
      open
      onOpenChange={(open) => {
        if (!open) onDismiss();
      }}
    >
      <PopoverAnchor asChild>
        <span
          aria-hidden
          className="pointer-events-none absolute right-12 size-px"
          style={{ top: anchorY }}
        />
      </PopoverAnchor>
      <PopoverContent
        portalContainer={portalContainer}
        side="left"
        align="center"
        sideOffset={6}
        className="w-72 min-w-72"
      >
        {ready && selection.side === "buy" && (
          <>
            <MenuButton onClick={onLimit}>
              <Trans>
                Buy {coin} @{selection.displayPrice} Limit
              </Trans>
            </MenuButton>
            <MenuButton onClick={onTakeMarket}>
              <Trans>
                Buy {coin} @{selection.displayPrice} Take Market
              </Trans>
            </MenuButton>
          </>
        )}
        {ready && selection.side === "sell" && (
          <>
            <MenuButton onClick={onLimit}>
              <Trans>
                Sell {coin} @{selection.displayPrice} Limit
              </Trans>
            </MenuButton>
            <MenuButton onClick={onTakeMarket}>
              <Trans>
                Sell {coin} @{selection.displayPrice} Take Market
              </Trans>
            </MenuButton>
          </>
        )}
        {canCreate && (
          <MenuButton onClick={onCreate}>
            <Trans>Create new order…</Trans>
          </MenuButton>
        )}
        <MenuButton onClick={onCopy}>
          <Trans>Copy Price ({selection.displayPrice})</Trans>
        </MenuButton>
        <MenuButton onClick={onDrawLine}>
          <Trans>Draw horizontal line on {selection.displayPrice}</Trans>
        </MenuButton>
      </PopoverContent>
    </Popover>
  );
}

function MenuButton({ children, onClick }: { children: React.ReactNode; onClick: () => void }) {
  return (
    <Button
      type="button"
      variant="ghost"
      className="text-body-lg h-auto w-full justify-start px-3 py-2.5 text-left font-normal"
      onClick={onClick}
    >
      {children}
    </Button>
  );
}
