import type { JSX } from "react";
import { useLingui } from "@lingui/react/macro";

import { useSpotOrderTicketSelection, type SpotMarket } from "@sigla/spot";
import { rejectEdit } from "@sigla/uikit/lib/number-input";
import { FieldGroup } from "@sigla/uikit/ui/field";
import { NumberField } from "@sigla/uikit/ui/number-field";

import { SizeSkewInfoText } from "../../OrderFeeExplanation";
import { useOrderFieldFocusRef } from "../../orderFieldFocus";
import { TimeInForceSelect } from "../../TimeInForceSelect";
import { useSpotOrderTicketContext } from "../SpotOrderTicketContext";

export function SpotScaleFields({
  market,
  startError,
  endError,
  ordersError,
  skewError,
}: {
  readonly market: SpotMarket;
  readonly startError: string | undefined;
  readonly endError: string | undefined;
  readonly ordersError: string | undefined;
  readonly skewError: string | undefined;
}): JSX.Element {
  const { t } = useLingui();
  const startRef = useOrderFieldFocusRef("scaleStartPrice");
  const endRef = useOrderFieldFocusRef("scaleEndPrice");
  const ordersRef = useOrderFieldFocusRef("scaleOrders");
  const skewRef = useOrderFieldFocusRef("scaleSizeSkew");
  const { ticket } = useSpotOrderTicketContext();
  const fields = useSpotOrderTicketSelection(ticket, ({ fields }) => ({
    scaleStartPrice: fields.scaleStartPrice,
    scaleEndPrice: fields.scaleEndPrice,
    scaleTotalOrders: fields.scaleTotalOrders,
    scaleSizeSkew: fields.scaleSizeSkew,
    scaleTif: fields.scaleTif,
    side: fields.side,
  }));
  const {
    scaleStartPrice: startPrice,
    scaleEndPrice: endPrice,
    scaleTotalOrders: totalOrders,
  } = fields;
  const { scaleSizeSkew: sizeSkew, scaleTif, side } = fields;

  return (
    <FieldGroup className="gap-2">
      <FieldGroup className="grid grid-cols-2 gap-2">
        <NumberField
          parse="strict-decimal"
          label={t`Start`}
          testid="spot-scale-start-input"
          inputRef={startRef}
          value={startPrice}
          error={startError}
          onChange={(value) =>
            ticket.dispatch({ type: "editScaleLadder", patch: { scaleStartPrice: value } })
              .status === "accepted"
              ? undefined
              : rejectEdit()
          }
          correct={(value) => market.roundToValidTick(value, side)}
          display={(value) => market.roundToValidTick(value, side)}
          suffix={<span className="text-foreground text-label">{market.quoteDisplayName}</span>}
        />
        <NumberField
          parse="strict-decimal"
          label={t`End`}
          testid="spot-scale-end-input"
          inputRef={endRef}
          value={endPrice}
          error={endError}
          onChange={(value) =>
            ticket.dispatch({ type: "editScaleLadder", patch: { scaleEndPrice: value } }).status ===
            "accepted"
              ? undefined
              : rejectEdit()
          }
          correct={(value) => market.roundToValidTick(value, side)}
          display={(value) => market.roundToValidTick(value, side)}
          suffix={<span className="text-foreground text-label">{market.quoteDisplayName}</span>}
        />
      </FieldGroup>
      <FieldGroup className="grid grid-cols-2 gap-2">
        <NumberField
          parse="strict-decimal"
          layout="inline"
          label={t`Total Orders`}
          testid="spot-scale-orders-input"
          inputRef={ordersRef}
          value={totalOrders}
          error={ordersError}
          clearable={false}
          onChange={(value) =>
            ticket.dispatch({ type: "editScaleLadder", patch: { scaleTotalOrders: value } })
              .status === "accepted"
              ? undefined
              : rejectEdit()
          }
        />
        <NumberField
          parse="strict-decimal"
          layout="inline"
          label={t`Size Skew`}
          labelTooltip={<SizeSkewInfoText />}
          testid="spot-scale-skew-input"
          inputRef={skewRef}
          value={sizeSkew}
          error={skewError}
          clearable={false}
          onChange={(value) =>
            ticket.dispatch({ type: "editScaleLadder", patch: { scaleSizeSkew: value } }).status ===
            "accepted"
              ? undefined
              : rejectEdit()
          }
        />
      </FieldGroup>
      <div className="flex">
        <TimeInForceSelect
          value={scaleTif}
          testId="spot-scale-tif"
          onChange={(value) => ticket.dispatch({ type: "setTimeInForce", timeInForce: value })}
        />
      </div>
    </FieldGroup>
  );
}
