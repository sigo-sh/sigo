import { useState, type JSX } from "react";
import { Trans } from "@lingui/react/macro";
import { WalletCards } from "lucide-react";

import { useActiveMarket } from "@sigla/perps";
import type { MarketKind } from "@sigla/shared-kernel";
import { Button } from "@sigla/uikit/ui/button";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from "@sigla/uikit/ui/drawer";

import { AccountSummaryView } from "./market-data/AccountSummaryView";
import { MobileMarketHeaderView } from "./market-data/MobileMarketHeaderView";
import { OrderBook } from "./market-data/OrderBook";
import { RecentTradesView } from "./market-data/RecentTradesView";
import { SymbolSelectorTrigger } from "./market-selector";
import { MobileOrderBar } from "./MobileOrderBar";
import { SpotMarketHeaderView } from "./spot/SpotMarketHeaderView";

interface CompactTradeHeaderProps {
  readonly kind: MarketKind;
  readonly onDeposit: () => void;
  readonly onInternalTransfer: () => void;
  readonly onWithdraw: () => void;
}

export function CompactTradeHeader({
  kind,
  onDeposit,
  onInternalTransfer,
  onWithdraw,
}: CompactTradeHeaderProps): JSX.Element | null {
  const [spotAccountOpen, setSpotAccountOpen] = useState(false);

  const runSpotAccountAction = (action: () => void) => {
    setSpotAccountOpen(false);
    action();
  };

  if (kind === "perp") {
    return <MobileMarketHeaderView switcher={<SymbolSelectorTrigger kind="perp" />} />;
  }
  if (kind === "outcome") return null;

  return (
    <>
      <SpotMarketHeaderView
        switcher={<SymbolSelectorTrigger kind="spot" />}
        action={
          <Button
            type="button"
            variant="secondary"
            size="small"
            leftIcon={<WalletCards />}
            data-testid="mobile-spot-open-account"
            onClick={() => setSpotAccountOpen(true)}
          >
            <Trans>Account</Trans>
          </Button>
        }
      />
      <Drawer open={spotAccountOpen} onOpenChange={setSpotAccountOpen}>
        <DrawerContent className="max-h-[90vh]">
          <DrawerHeader>
            <DrawerTitle>
              <Trans>Account</Trans>
            </DrawerTitle>
            <DrawerDescription className="sr-only">
              <Trans>Spot account summary and funding actions</Trans>
            </DrawerDescription>
          </DrawerHeader>
          <div className="overflow-y-auto px-3 pb-[calc(env(safe-area-inset-bottom)+12px)]">
            <AccountSummaryView
              onDeposit={() => runSpotAccountAction(onDeposit)}
              onInternalTransfer={() => runSpotAccountAction(onInternalTransfer)}
              onWithdraw={() => runSpotAccountAction(onWithdraw)}
            />
          </div>
        </DrawerContent>
      </Drawer>
    </>
  );
}

export function CompactPerpOrderBook(): JSX.Element {
  const market = useActiveMarket();
  return market ? (
    <OrderBook market={market} />
  ) : (
    <div className="text-muted-foreground text-body-lg flex h-full items-center justify-center">
      <Trans>Waiting for market data…</Trans>
    </div>
  );
}

export function CompactPerpTrades(): JSX.Element {
  const market = useActiveMarket();
  return market ? (
    <RecentTradesView market={market} />
  ) : (
    <div className="text-muted-foreground text-body-lg flex h-full items-center justify-center">
      <Trans>Waiting for trades…</Trans>
    </div>
  );
}

export function CompactPerpOrderBar({
  onDeposit,
  onInternalTransfer,
  onWithdraw,
}: {
  readonly onDeposit: () => void;
  readonly onInternalTransfer: () => void;
  readonly onWithdraw: () => void;
}): JSX.Element {
  const market = useActiveMarket();
  return (
    <MobileOrderBar
      disabled={market === undefined}
      tradable={market?.isTradable ?? true}
      onDeposit={onDeposit}
      onInternalTransfer={onInternalTransfer}
      onWithdraw={onWithdraw}
    />
  );
}
