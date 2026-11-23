/**
 * SpotPriceInput —— 限价输入：NumberField + 后缀「quote 币种 | 中间价」。
 * 中间价取 SpotAssetCtx.midPx；无 mid 时按钮置灰。失焦经 SpotMarket.roundToValidTick 按 side 对齐 HL tick。
 */
import type { JSX } from "react";
import { Trans, useLingui } from "@lingui/react/macro";

import { useSpotOrderTicketSelection, type SpotMarket } from "@sigla/spot";
import { rejectEdit } from "@sigla/uikit/lib/number-input";
import { FlatNumberField } from "@sigla/uikit/ui/flat";
import { SuffixDivider } from "@sigla/uikit/ui/number-field";

import { useOrderFieldFocusRef } from "../../orderFieldFocus";
import { useSpotOrderTicketContext } from "../SpotOrderTicketContext";

export function SpotPriceInput({
  market,
  error,
}: {
  market: SpotMarket;
  /** 内核发布的价格字段反馈文案（已过提交尝试门控）。 */
  error: string | undefined;
}): JSX.Element {
  const { t } = useLingui();
  const { ticket } = useSpotOrderTicketContext();
  const priceRef = useOrderFieldFocusRef("price");
  const fields = useSpotOrderTicketSelection(ticket, ({ fields }) => ({
    price: fields.price,
    mid: fields.mid,
    side: fields.side,
  }));
  const { price, mid: midPx, side } = fields;

  return (
    // 稿 09-29：同 perp 价格井——label 住井内左侧、值右对齐
    <FlatNumberField
      parse="strict-decimal"
      layout="inline"
      size="md"
      label={t`Price`}
      testid="spot-price-input"
      inputRef={priceRef}
      value={price}
      error={error}
      onChange={(v) =>
        ticket.dispatch({ type: "enterPrice", value: v }).status === "accepted"
          ? undefined
          : rejectEdit()
      }
      correct={(v) => market.roundToValidTick(v, side)}
      display={(v) => market.roundToValidTick(v, side)}
      suffix={
        <>
          <span className="text-foreground text-label">{market.quoteDisplayName}</span>
          <SuffixDivider />
          {/* eslint-disable-next-line no-restricted-syntax -- 井内 Mid 是内容宽文字，并用 onMouseDown 保住输入焦点。Button 最小档固定 h-6.5，会撑开价格井；不新造尺寸 */}
          <button
            type="button"
            data-testid="spot-mid-price-btn"
            disabled={midPx === undefined}
            className="text-info disabled:text-muted-foreground text-label disabled:cursor-not-allowed"
            onMouseDown={(e) => {
              e.preventDefault();
              if (midPx !== undefined) {
                ticket.dispatch({
                  type: "enterPrice",
                  value: market.roundToValidTick(midPx, side),
                });
              }
            }}
          >
            <Trans>Mid</Trans>
          </button>
        </>
      }
    />
  );
}
