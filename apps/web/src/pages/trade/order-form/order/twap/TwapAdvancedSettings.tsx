import type { JSX } from "react";

import { useOrderTicketSelection, type OrderSide } from "@sigla/perps";
import type { OrderEntryMode } from "@sigla/trade-settings";

import { useOrderFieldFocusRef } from "../../../orderFieldFocus";
import { usePerpsOrderTicketContext } from "../../../PerpsOrderTicketContext";
import { TwapAdvancedSettingsView } from "../../../TwapAdvancedSettingsView";

interface TwapAdvancedSettingsProps {
  readonly entryMode: OrderEntryMode;
  readonly side: OrderSide;
  readonly triggerError?: string | undefined;
  readonly maxError?: string | undefined;
  readonly minError?: string | undefined;
}

export function TwapAdvancedSettings({
  entryMode,
  side,
  triggerError,
  maxError,
  minError,
}: TwapAdvancedSettingsProps): JSX.Element {
  const { ticket } = usePerpsOrderTicketContext();
  const triggerRef = useOrderFieldFocusRef("twapTriggerPrice");
  const maxRef = useOrderFieldFocusRef("twapMaxPrice");
  const minRef = useOrderFieldFocusRef("twapMinPrice");
  const fields = useOrderTicketSelection(ticket, (view) => ({
    twapAdvancedEnabled: view.fields.twapAdvancedEnabled,
    twapMaxPrice: view.fields.twapMaxPrice,
    twapMinPrice: view.fields.twapMinPrice,
    twapTriggerPrice: view.fields.twapTriggerPrice,
    twapTriggerRelation: view.fields.twapTriggerRelation,
  }));

  return (
    <TwapAdvancedSettingsView
      values={{
        enabled: fields.twapAdvancedEnabled,
        triggerPrice: fields.twapTriggerPrice,
        maxPrice: fields.twapMaxPrice,
        minPrice: fields.twapMinPrice,
      }}
      showMax={entryMode === "dual-submit" || side === "buy"}
      showMin={entryMode === "dual-submit" || side === "sell"}
      triggerRelation={fields.twapTriggerRelation}
      triggerError={triggerError}
      maxError={maxError}
      minError={minError}
      triggerRef={triggerRef}
      maxRef={maxRef}
      minRef={minRef}
      onToggle={(enabled) => ticket.dispatch({ type: "toggleTwapAdvanced", enabled })}
      onEditTrigger={(value) =>
        ticket.dispatch({ type: "editTwapBounds", patch: { twapTriggerPrice: value } }).status ===
        "accepted"
      }
      onEditMax={(value) =>
        ticket.dispatch({ type: "editTwapBounds", patch: { twapMaxPrice: value } }).status ===
        "accepted"
      }
      onEditMin={(value) =>
        ticket.dispatch({ type: "editTwapBounds", patch: { twapMinPrice: value } }).status ===
        "accepted"
      }
    />
  );
}
