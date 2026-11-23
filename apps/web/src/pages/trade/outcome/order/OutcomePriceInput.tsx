/**
 * OutcomePriceInput —— 限价输入（jojo 稿 09-29）：井内 `− 54.0 ¢ +`，标题行右侧「Mid 54.0¢」。
 *
 * 草稿 `price` 仍是 0~1 概率；¢ 只是展示单位——编辑中的原始文本留在本地（否则 `54.` 经
 * ¢→概率→¢ 往返会吃掉小数点），每次输入按 ¢÷100 写回草稿，失焦经
 * `OutcomeMarket.roundToValidTick` 按 side 对齐 HL tick + clamp (0,1)。
 */
import { useId, useState, type JSX } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { MinusIcon, PlusIcon } from "lucide-react";

import { useOutcomeOrderTicketSelection, type OutcomeMarket } from "@sigla/outcome";
import { formatOutcomeCents, outcomeCentsValue } from "@sigla/outcome/shell";
import { centsToUnitPrice, unitPriceToCents } from "@sigla/shared-kernel";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupText,
} from "@sigla/uikit/ui/input-group";

import { OutcomeNumberInput } from "@/account";

import { useOrderFieldFocusRef } from "../../orderFieldFocus";
import { useOutcomeOrderTicketContext } from "../OutcomeOrderTicketContext";

const STEP_BUTTON_CLASS = "text-muted-foreground hover:text-foreground size-7";

export function OutcomePriceInput({
  market,
  invalid,
}: {
  market: OutcomeMarket;
  /** 内核发布的价格格反馈（已经过提交尝试门控）。 */
  invalid: boolean;
}): JSX.Element {
  const { t } = useLingui();
  const inputId = useId();
  const priceRef = useOrderFieldFocusRef("price");
  const { ticket } = useOutcomeOrderTicketContext();
  const { mid, price, side } = useOutcomeOrderTicketSelection(ticket, ({ fields }) => ({
    mid: fields.mid,
    price: fields.price,
    side: fields.side,
  }));
  const [editing, setEditing] = useState<string>();

  const cents = price === "" ? "" : (unitPriceToCents(price)?.toFixed() ?? "");

  function enterPrice(value: string) {
    ticket.dispatch({ type: "enterPrice", value });
  }

  // 空价从 mid 起步（稿：`(price || mid) ± 1¢`）；步进结果已是合法 tick。
  function step(direction: 1 | -1) {
    enterPrice(market.stepPrice(price !== "" ? price : (mid ?? ""), direction, side));
  }

  return (
    <div className="flex flex-col gap-1.5">
      <div className="text-label flex items-center justify-between">
        <label htmlFor={inputId} className="text-muted-foreground">
          <Trans>Limit price</Trans>
        </label>
        {/* eslint-disable-next-line no-restricted-syntax -- 标题行 Mid 是内容宽文字。Button 最小档固定 h-6.5 与内距，会撑高标题行；不新造尺寸 */}
        <button
          type="button"
          data-testid="outcome-mid-price-btn"
          disabled={mid === undefined}
          className="text-info disabled:text-muted-foreground hover:opacity-75 disabled:cursor-not-allowed disabled:hover:opacity-100"
          onClick={() => {
            if (mid !== undefined) enterPrice(market.roundToValidTick(mid, side));
          }}
        >
          <Trans>Mid {formatOutcomeCents(mid, 1)}</Trans>
        </button>
      </div>
      <InputGroup className="h-10">
        <InputGroupAddon>
          <InputGroupButton
            size="icon-xs"
            className={STEP_BUTTON_CLASS}
            aria-label={t`Decrease price`}
            onClick={() => step(-1)}
          >
            <MinusIcon aria-hidden="true" />
          </InputGroupButton>
        </InputGroupAddon>
        <OutcomeNumberInput
          id={inputId}
          ref={priceRef}
          data-testid="outcome-price-input"
          value={editing ?? cents}
          placeholder={outcomeCentsValue(mid, 1) ?? "0"}
          aria-invalid={invalid || undefined}
          className="text-title text-center tabular-nums"
          onFocus={() => setEditing(cents)}
          onValueChange={(next) => {
            setEditing(next);
            enterPrice(centsToUnitPrice(next));
          }}
          onBlur={() => {
            const typed = centsToUnitPrice(editing ?? "");
            if (typed !== "") enterPrice(market.roundToValidTick(typed, side));
            setEditing(undefined);
          }}
        />
        <InputGroupAddon align="inline-end">
          <InputGroupText>{"¢"}</InputGroupText>
          <InputGroupButton
            size="icon-xs"
            className={STEP_BUTTON_CLASS}
            aria-label={t`Increase price`}
            onClick={() => step(1)}
          >
            <PlusIcon aria-hidden="true" />
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
    </div>
  );
}
