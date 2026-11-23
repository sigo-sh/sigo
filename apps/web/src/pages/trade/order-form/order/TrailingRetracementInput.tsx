/**
 * `TrailingRetracementInput` —— Trailing Stop 的回撤输入（数值 + `%` / `USDC` 单位下拉 + 快捷值）。
 *
 * 形态对齐官方 perps 下单面（`.scratch/hl-trailing-stop/FINDINGS.md` §5）：单位下拉两档，
 * `%` 档右侧才出现 5% / 10% 快捷按钮，切到 `USDC` 档快捷按钮消失。
 * 官方字段顺序是 Retracement 在 Size 之上，故与 Activation Price 段分开渲染。
 *
 * 组件只渲染；合法性（空 / NaN / 非正 / 超精度）由 `@sigla/perps` 的 `assessOrderDraft` 裁决。
 */
import type { JSX } from "react";
import { Trans, useLingui } from "@lingui/react/macro";

import { useOrderTicketSelection } from "@sigla/perps";
import { TRAILING_RETRACEMENT_INPUT_RULES } from "@sigla/perps/shell";
import { FIELD_SUFFIX_TRIGGER_CLASS } from "@sigla/uikit/lib/field-shell";
import { DropdownMenu, DropdownMenuItem, DropdownMenuTrigger } from "@sigla/uikit/ui/dropdown-menu";
import { FlatButton, FlatDropdownMenuContent, FlatNumberField } from "@sigla/uikit/ui/flat";

import { useOrderFieldFocusRef } from "../../orderFieldFocus";
import { usePerpsOrderTicketContext } from "../../PerpsOrderTicketContext";

export function TrailingRetracementInput({
  error,
}: {
  readonly error: string | undefined;
}): JSX.Element {
  const { t } = useLingui();
  const { percentPresets } = TRAILING_RETRACEMENT_INPUT_RULES;
  const { ticket } = usePerpsOrderTicketContext();
  const retracementRef = useOrderFieldFocusRef("trailingRetracement");
  const fields = useOrderTicketSelection(ticket, (view) => ({
    trailingRetracement: view.fields.trailingRetracement,
    trailingRetracementUnit: view.fields.trailingRetracementUnit,
  }));
  const { trailingRetracement, trailingRetracementUnit } = fields;
  const isPercent = trailingRetracementUnit === "percent";

  return (
    <div className="flex items-end gap-2">
      <div className="flex-1">
        <FlatNumberField
          parse="strict-decimal"
          layout="inline"
          size="md"
          label={t`Retracement`}
          testid="trailing-retracement-input"
          inputRef={retracementRef}
          value={trailingRetracement}
          error={error}
          onChange={(value) => {
            ticket.dispatch({ type: "editTrailingStop", patch: { trailingRetracement: value } });
          }}
          suffix={
            <DropdownMenu>
              <DropdownMenuTrigger
                data-testid="trailing-retracement-unit"
                className={FIELD_SUFFIX_TRIGGER_CLASS}
              >
                {isPercent ? "%" : "USDC"} {"▾"}
              </DropdownMenuTrigger>
              <FlatDropdownMenuContent align="end">
                <DropdownMenuItem
                  data-testid="trailing-retracement-unit-percent"
                  onSelect={() => {
                    ticket.dispatch({
                      type: "editTrailingStop",
                      patch: { trailingRetracementUnit: "percent" },
                    });
                  }}
                >
                  {"%"}
                </DropdownMenuItem>
                <DropdownMenuItem
                  data-testid="trailing-retracement-unit-absolute"
                  onSelect={() => {
                    ticket.dispatch({
                      type: "editTrailingStop",
                      patch: { trailingRetracementUnit: "absolute" },
                    });
                  }}
                >
                  {"USDC"}
                </DropdownMenuItem>
              </FlatDropdownMenuContent>
            </DropdownMenu>
          }
        />
      </div>
      {/* 官方只在 `%` 档给快捷值，切到 USDC 档就消失（价差没有通用档位）。 */}
      {isPercent &&
        percentPresets.map((preset) => (
          <FlatButton
            key={preset}
            type="button"
            variant="outline"
            size="small"
            data-testid={`trailing-retracement-preset-${preset}`}
            onClick={() => {
              ticket.dispatch({ type: "editTrailingStop", patch: { trailingRetracement: preset } });
            }}
          >
            {preset}
            {"%"}
          </FlatButton>
        ))}
    </div>
  );
}

export function TrailingRetracementHint(): JSX.Element {
  return (
    <p className="text-muted-foreground text-label">
      <Trans>
        Triggers a market order once the mark price retraces by this amount from the best price
        recorded since activation.
      </Trans>
    </p>
  );
}
