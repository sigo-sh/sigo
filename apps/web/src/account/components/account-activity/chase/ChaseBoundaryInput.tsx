import type { JSX, RefCallback } from "react";
import { Trans, useLingui } from "@lingui/react/macro";

import type { ChaseDistanceUnit } from "@sigla/perps";
import {
  projectChaseBoundaryPreview,
  type ChaseMarket,
  type ChaseSide,
} from "@sigla/trading-kernel";
import { FIELD_SUFFIX_TRIGGER_CLASS } from "@sigla/uikit/lib/field-shell";
import { Checkbox } from "@sigla/uikit/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@sigla/uikit/ui/dropdown-menu";
import { FlatDropdownMenuContent, FlatNumberField } from "@sigla/uikit/ui/flat";

interface ChaseBoundaryInputController {
  readonly enabled: boolean;
  readonly unit: ChaseDistanceUnit;
  readonly value: string;
  readonly canChangeUnit: boolean;
  readonly error?: string | undefined;
  readonly setEnabled: (enabled: boolean) => void;
  readonly setUnit: (unit: ChaseDistanceUnit) => void;
  readonly setValue: (value: string) => void;
}

interface ChaseBoundaryInputProps {
  readonly controller: ChaseBoundaryInputController;
  readonly boundaryPreview: { readonly label: "maxBid" | "minAsk"; readonly price: string } | null;
  /** 宿主表单的程序化聚焦入口（下单被拦时聚焦该补的字段）。 */
  readonly inputRef?: RefCallback<HTMLInputElement> | undefined;
}

const CHASE_DISTANCE_INPUT_PATTERN = /^\d*(?:\.\d{0,2})?$/;

export function formatChaseBoundaryPreview(
  market: ChaseMarket,
  side: ChaseSide,
  boundaryPrice: string | null,
): ChaseBoundaryInputProps["boundaryPreview"] {
  const preview = projectChaseBoundaryPreview(side, boundaryPrice);
  return preview === null
    ? null
    : { label: preview.label, price: market.formatOfficialPriceFormatted(preview.boundaryPrice) };
}

export function ChaseBoundaryInput(props: ChaseBoundaryInputProps): JSX.Element {
  const { t } = useLingui();
  const { controller } = props;
  return (
    <div className="flex flex-col gap-2">
      <div className="text-muted-foreground text-label flex items-center justify-between">
        <label className="flex cursor-pointer items-center gap-2">
          <Checkbox
            data-testid="chase-distance-toggle"
            checked={controller.enabled}
            onCheckedChange={(checked) => {
              controller.setEnabled(checked === true);
            }}
          />
          <span>
            <Trans>Max Chase Distance</Trans>
          </span>
        </label>
        {controller.enabled && props.boundaryPreview !== null && (
          <output data-testid="chase-boundary-preview">
            {props.boundaryPreview.label === "maxBid" ? (
              <Trans>Max Bid</Trans>
            ) : (
              <Trans>Min Ask</Trans>
            )}{" "}
            {props.boundaryPreview.price}
          </output>
        )}
      </div>
      {controller.enabled && (
        <FlatNumberField
          label={t`Distance`}
          testid="chase-distance-input"
          inputRef={props.inputRef}
          value={controller.value}
          error={controller.value === "" ? undefined : controller.error}
          onChange={(value) => {
            if (CHASE_DISTANCE_INPUT_PATTERN.test(value)) controller.setValue(value);
          }}
          suffix={
            <DropdownMenu>
              <DropdownMenuTrigger
                data-testid="chase-distance-unit"
                disabled={!controller.canChangeUnit}
                className={FIELD_SUFFIX_TRIGGER_CLASS}
              >
                {controller.unit === "percent" ? "%" : "USDC"} {"▾"}
              </DropdownMenuTrigger>
              <FlatDropdownMenuContent align="end">
                <DropdownMenuGroup>
                  <DropdownMenuItem onSelect={() => controller.setUnit("absolute")}>
                    {"USDC"}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => controller.setUnit("percent")}>
                    %
                  </DropdownMenuItem>
                </DropdownMenuGroup>
              </FlatDropdownMenuContent>
            </DropdownMenu>
          }
        />
      )}
    </div>
  );
}
