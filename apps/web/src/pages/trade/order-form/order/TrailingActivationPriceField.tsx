/**
 * `TrailingActivationPriceField` —— Trailing Stop 的可选激活价（checkbox 控制显隐）。
 *
 * 官方是 checkbox，勾了才出现 `Activation Price (USDC)` 输入框，默认不勾 ⇒ wire 的
 * `activationPx` 为 `null`（`.scratch/hl-trailing-stop/FINDINGS.md` §5）。
 * 取消勾选时草稿里的激活价由内核 reducer 一并清掉，本层不重复实现该不变量。
 */
import type { JSX } from "react";
import { Trans, useLingui } from "@lingui/react/macro";

import { useOrderTicketSelection } from "@sigla/perps";
import { rejectEdit } from "@sigla/uikit/lib/number-input";
import { Checkbox } from "@sigla/uikit/ui/checkbox";
import { FlatNumberField } from "@sigla/uikit/ui/flat";

import { useOrderFieldFocusRef } from "../../orderFieldFocus";
import { usePerpsOrderTicketContext } from "../../PerpsOrderTicketContext";

export function TrailingActivationPriceField({
  error,
}: {
  readonly error: string | undefined;
}): JSX.Element {
  const { t } = useLingui();
  const { ticket } = usePerpsOrderTicketContext();
  const activationRef = useOrderFieldFocusRef("trailingActivationPrice");
  const fields = useOrderTicketSelection(ticket, (view) => ({
    trailingActivationEnabled: view.fields.trailingActivationEnabled,
    trailingActivationPrice: view.fields.trailingActivationPrice,
  }));
  const { trailingActivationEnabled, trailingActivationPrice } = fields;

  return (
    <div className="flex flex-col gap-2">
      <label className="text-muted-foreground text-label flex cursor-pointer items-center gap-2">
        <Checkbox
          data-testid="trailing-activation-checkbox"
          checked={trailingActivationEnabled}
          onCheckedChange={(checked) => {
            ticket.dispatch({
              type: "editTrailingStop",
              patch: { trailingActivationEnabled: checked === true },
            });
          }}
        />
        <span>
          <Trans>Activation Price</Trans>
        </span>
      </label>

      {trailingActivationEnabled && (
        <FlatNumberField
          parse="strict-decimal"
          layout="inline"
          size="md"
          label={t`Activation Price`}
          testid="trailing-activation-input"
          inputRef={activationRef}
          value={trailingActivationPrice}
          error={error}
          onChange={(value) =>
            ticket.dispatch({
              type: "editTrailingStop",
              patch: { trailingActivationPrice: value },
            }).status === "accepted"
              ? undefined
              : rejectEdit()
          }
          suffix={
            <span className="text-muted-foreground text-label">
              <Trans>USDC</Trans>
            </span>
          }
        />
      )}
    </div>
  );
}
