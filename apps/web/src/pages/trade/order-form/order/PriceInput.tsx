/**
 * `PriceInput` —— 限价输入：行内标签井「Price (USDC)」+ 后缀「Mid」（稿 Trade.dc.html:512-519，单位并进标签）。
 * 中间价取 assetCtx.midPx；无 mid 时按钮置灰。手输非法 tick 时保留上一个合法值并给出字段错误。
 */
import type { JSX } from "react";
import { Trans, useLingui } from "@lingui/react/macro";

import { useOrderTicketSelection, type PerpMarket } from "@sigla/perps";
import { rejectEdit } from "@sigla/uikit/lib/number-input";
import { FlatNumberField } from "@sigla/uikit/ui/flat";

import { useOrderFieldFocusRef } from "../../orderFieldFocus";
import { usePerpsOrderTicketContext } from "../../PerpsOrderTicketContext";
import { ORDER_FIELD_ERROR_CLASS } from "../orderFieldErrorClass";

export function PriceInput({
  market,
  error,
}: {
  market: PerpMarket;
  error?: string | undefined;
}): JSX.Element {
  const { t } = useLingui();
  const { ticket } = usePerpsOrderTicketContext();
  const priceRef = useOrderFieldFocusRef("price");
  const fields = useOrderTicketSelection(ticket, (view) => ({
    mid: view.fields.mid,
    price: view.fields.price,
    side: view.fields.side,
  }));
  const { price, side } = fields;
  const midPx = fields.mid ?? null;

  return (
    <FlatNumberField
      parse="strict-decimal"
      layout="inline"
      size="md"
      label={t`Price (USDC)`}
      testid="price-input"
      inputRef={priceRef}
      value={price}
      error={error}
      className={ORDER_FIELD_ERROR_CLASS}
      clearable={false}
      onChange={(v) =>
        ticket.dispatch({ type: "enterPrice", value: v }).status === "accepted"
          ? undefined
          : rejectEdit()
      }
      suffix={
        // eslint-disable-next-line no-restricted-syntax -- 井内 Mid 是内容宽文字，并用 onMouseDown 保住输入焦点。Button 最小档固定 h-6.5，会撑开价格井；不新造尺寸
        <button
          type="button"
          data-testid="mid-price-btn"
          disabled={midPx === null}
          className="text-info disabled:text-muted-foreground text-label disabled:cursor-not-allowed"
          onMouseDown={(e) => {
            e.preventDefault();
            if (midPx !== null) {
              // 回填值 = 会提交的价：按 side 对齐合法 tick（ADR-0134 门 2），与写路径同源。
              ticket.dispatch({
                type: "enterPrice",
                value: market.roundToValidTick(midPx, side),
              });
            }
          }}
        >
          <Trans>Mid</Trans>
        </button>
      }
    />
  );
}
