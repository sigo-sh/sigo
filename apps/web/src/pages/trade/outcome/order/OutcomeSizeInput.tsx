/**
 * OutcomeSizeInput —— 数量井（jojo 稿 09-29）：市价买按金额（`$` 前缀 + quoteToken 后缀），
 * 其余按份额（后缀 `Shares`）。口径由票据按「类型 × 方向」决定，这里只读 `orderBasis`。
 * 标题行（Shares / Amount + 可用额）由表单渲染。
 */
import { useState, type JSX } from "react";
import { useLingui } from "@lingui/react/macro";

import { useOutcomeOrderTicketSelection, type OutcomeMarket } from "@sigla/outcome";
import { formatInputQuote } from "@sigla/shared-kernel";
import { rejectEdit } from "@sigla/uikit/lib/number-input";
import { InputGroup, InputGroupAddon, InputGroupText } from "@sigla/uikit/ui/input-group";
import { NumberField } from "@sigla/uikit/ui/number-field";
import { RatioSlider } from "@sigla/widgets";

import { OutcomeNumberInput } from "@/account";

import { useOrderFieldFocusRef } from "../../orderFieldFocus";
import { useOutcomeOrderTicketContext } from "../OutcomeOrderTicketContext";

export function OutcomeSizeInput({
  market,
  invalid,
  label,
}: {
  market: OutcomeMarket;
  invalid: boolean;
  /** 井没有可见 label（标题行在表单里），读屏名随口径走。 */
  label: string;
}): JSX.Element {
  const { t } = useLingui();
  const { ticket } = useOutcomeOrderTicketContext();
  const sizeRef = useOrderFieldFocusRef("size");
  const { orderBasis, sizeInput, valueInput, sizeRatio } = useOutcomeOrderTicketSelection(
    ticket,
    ({ fields }) => ({
      orderBasis: fields.orderBasis,
      sizeInput: fields.sizeInput,
      valueInput: fields.valueInput,
      sizeRatio: fields.sizeRatio,
    }),
  );
  const [editingPercent, setEditingPercent] = useState<string>();
  const isAmount = orderBasis === "value";
  const value = isAmount ? valueInput : sizeInput;

  function enterSize(next: string) {
    ticket.dispatch({ type: "enterSize", value: next });
  }

  return (
    <div className="flex flex-col gap-1.5">
      <InputGroup className="h-10">
        {isAmount && (
          <InputGroupAddon>
            <InputGroupText className="text-title">{"$"}</InputGroupText>
          </InputGroupAddon>
        )}
        <OutcomeNumberInput
          ref={sizeRef}
          data-testid="outcome-size-input"
          aria-label={label}
          aria-invalid={invalid || undefined}
          placeholder="0"
          // 份额口径 szDecimals=0 只收整数，按键层拦点号；金额口径（市价买 $）仍带小数。
          allowDecimal={isAmount || market.szDecimals > 0}
          value={value}
          className="text-title tabular-nums"
          onValueChange={enterSize}
          onBlur={() => {
            if (value === "") return;
            // 失焦对齐精度；formatSize 对 0 等会抛，吞掉保留原值（校验交票据 blocker）。
            try {
              enterSize(isAmount ? formatInputQuote(value) : market.formatSize(value));
            } catch {
              /* 保留原值 */
            }
          }}
        />
        <InputGroupAddon align="inline-end">
          <InputGroupText className="text-label">
            {isAmount ? market.quoteToken : t`Shares`}
          </InputGroupText>
        </InputGroupAddon>
      </InputGroup>
      {/* 滑块与 % 小框同行（同 perps / spot）；% 只是数量的视图，读 fields.sizeRatio */}
      <div className="flex items-center gap-2.5 px-1">
        <div className="min-w-0 flex-1">
          <RatioSlider
            value={sizeRatio}
            onChange={(v) => {
              ticket.dispatch({ type: "applySizeRatio", ratio: v });
            }}
          />
        </div>
        <NumberField
          parse="strict-decimal"
          label={t`Percent`}
          testid="outcome-size-percent-input"
          value={editingPercent ?? String(sizeRatio)}
          clearable={false}
          layout="inline"
          size="sm"
          density="compact"
          className="w-14 shrink-0"
          labelHidden
          suffix={<span className="text-muted-foreground text-label">%</span>}
          onFocus={() => setEditingPercent(String(sizeRatio))}
          onBlur={() => setEditingPercent(undefined)}
          onChange={(next) => {
            if (!(next === "" || /^(?:\d|[1-9]\d|100)$/.test(next))) {
              return rejectEdit(t`Enter a whole number from 0 to 100`);
            }
            setEditingPercent(next);
            ticket.dispatch(
              next === ""
                ? { type: "enterSize", value: "" }
                : { type: "applySizeRatio", ratio: Number(next) },
            );
            return undefined;
          }}
        />
      </div>
    </div>
  );
}
