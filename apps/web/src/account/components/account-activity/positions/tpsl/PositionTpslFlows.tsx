import type { JSX } from "react";

import {
  useMarkPrice,
  type Order,
  type PositionActionTarget,
  type PositionTpslMode,
} from "@sigla/perps";
import { getPositionTpslSummary } from "@sigla/perps/shell";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";

import { FixedPositionTpslDialog } from "./FixedPositionTpslDialog";
import { PositionTpslDialog } from "./PositionTpslDialog";

export function PositionTpslFlow({
  editing,
  existingOrders,
  existingOrdersReady,
  defaultMode,
  onOpenChange,
}: {
  readonly editing: PositionActionTarget | null;
  readonly existingOrders: ReadonlyArray<Order>;
  readonly existingOrdersReady: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly defaultMode: PositionTpslMode | undefined;
}): JSX.Element {
  const markPrice = useMarkPrice(editing?.position.coin, ACTIVE_MARKET_DATA_DEMAND);
  return (
    <PositionTpslDialog
      position={editing?.position ?? null}
      market={editing?.market ?? null}
      markPrice={markPrice}
      existingOrders={existingOrders}
      existingOrdersReady={existingOrdersReady}
      defaultMode={defaultMode}
      onOpenChange={onOpenChange}
    />
  );
}

export function FixedPositionTpslFlow({
  managing,
  existingOrders,
  isPending,
  pendingOid,
  onAdd,
  onCancelOrder,
  onCancelAll,
  onOpenChange,
}: {
  readonly managing: PositionActionTarget | null;
  readonly existingOrders: ReadonlyArray<Order>;
  readonly isPending: boolean;
  readonly pendingOid: number | undefined;
  readonly onAdd: () => void;
  readonly onCancelOrder: (oid: number) => void;
  readonly onCancelAll: (target: PositionActionTarget) => void;
  readonly onOpenChange: (open: boolean) => void;
}): JSX.Element {
  const orders =
    managing === null
      ? []
      : getPositionTpslSummary(existingOrders, managing.position.coin, managing.market).fixedOrders;
  return (
    <FixedPositionTpslDialog
      position={managing?.position ?? null}
      market={managing?.market ?? null}
      orders={orders}
      isPending={isPending}
      pendingOid={pendingOid}
      onAdd={onAdd}
      onCancelOrder={onCancelOrder}
      onCancelAll={() => {
        if (managing !== null) onCancelAll(managing);
      }}
      onOpenChange={onOpenChange}
    />
  );
}
