import type { JSX } from "react";
import { Trans, useLingui } from "@lingui/react/macro";

import { useOrderTicketSelection } from "@sigla/perps";
import { rejectEdit } from "@sigla/uikit/lib/number-input";
import { FlatNumberField } from "@sigla/uikit/ui/flat";

import { useOrderFieldFocusRef } from "../orderFieldFocus";
import { usePerpsOrderTicketContext } from "../PerpsOrderTicketContext";
import { ORDER_FIELD_ERROR_CLASS } from "./orderFieldErrorClass";

interface ConditionalTriggerPriceFieldProps {
  readonly error: string | undefined;
}

export function ConditionalTriggerPriceField({
  error,
}: ConditionalTriggerPriceFieldProps): JSX.Element {
  const { t } = useLingui();
  const { ticket } = usePerpsOrderTicketContext();
  const triggerRef = useOrderFieldFocusRef("triggerPrice");
  const fields = useOrderTicketSelection(ticket, (view) => ({
    triggerPrice: view.fields.triggerPrice,
  }));

  return (
    // 稿 Trade.dc.html:502-507：行内标签井，后缀 USDC 为 muted
    <FlatNumberField
      parse="strict-decimal"
      layout="inline"
      size="md"
      label={t`Trigger Price`}
      labelTooltip={
        <Trans>
          The order triggers when the mark price reaches this value, not the last traded price.
        </Trans>
      }
      testid="trigger-input"
      inputRef={triggerRef}
      value={fields.triggerPrice}
      error={error}
      className={ORDER_FIELD_ERROR_CLASS}
      clearable={false}
      onChange={(value) =>
        ticket.dispatch({ type: "enterTriggerPrice", value }).status === "accepted"
          ? undefined
          : rejectEdit()
      }
      suffix={
        <span className="text-muted-foreground text-label">
          <Trans>USDC</Trans>
        </span>
      }
    />
  );
}
