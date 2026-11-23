/**
 * `ScaleRangeInput` —— Scale 分批单专属输入：区间起/止价 + 子单数 + Size Skew。
 * 仅 tab=scale 时由 PerpsOrderForm 渲染（总量复用通用 size 输入）。
 *
 * 起/止价非法 tick 在输入接纳阶段拒绝；子单数只收 1..100 整数、Size Skew 最多 2 位小数且 ≤100，均由 ticket 输入策略在输入期拒收（SIGLA-1127）。
 * 不在此 clamp 业务校验——结构非法（端点非正 / N<2）只影响 LADDER 摘要展示与提交门控
 * （见 OrderSubmission `invalidScaleRange` / `invalidScaleOrders` blocker）。
 */
import type { JSX } from "react";
import { Trans, useLingui } from "@lingui/react/macro";

import { useOrderTicketSelection } from "@sigla/perps";
import { rejectEdit } from "@sigla/uikit/lib/number-input";
import { FlatNumberField } from "@sigla/uikit/ui/flat";

import { SizeSkewInfoText } from "../../OrderFeeExplanation";
import { useOrderFieldFocusRef } from "../../orderFieldFocus";
import { usePerpsOrderTicketContext } from "../../PerpsOrderTicketContext";

function priceSuffix(): JSX.Element {
  return (
    <span className="text-muted-foreground text-label">
      <Trans>USDC</Trans>
    </span>
  );
}

export function ScaleRangeInput({
  rangeError,
  ordersError,
  skewError,
}: {
  rangeError?: string | undefined;
  ordersError?: string | undefined;
  skewError?: string | undefined;
}): JSX.Element {
  const { t } = useLingui();
  const { ticket } = usePerpsOrderTicketContext();
  const startRef = useOrderFieldFocusRef("scaleStartPrice");
  const endRef = useOrderFieldFocusRef("scaleEndPrice");
  const ordersRef = useOrderFieldFocusRef("scaleOrders");
  const skewRef = useOrderFieldFocusRef("scaleSizeSkew");
  const fields = useOrderTicketSelection(ticket, (view) => ({
    scaleEndPrice: view.fields.scaleEndPrice,
    scaleSizeSkew: view.fields.scaleSizeSkew,
    scaleStartPrice: view.fields.scaleStartPrice,
    scaleTotalOrders: view.fields.scaleTotalOrders,
  }));
  const { scaleStartPrice: startPrice, scaleEndPrice: endPrice } = fields;
  const { scaleTotalOrders: totalOrders, scaleSizeSkew: sizeSkew } = fields;

  return (
    // 两列格放不下行内标签 + 单位后缀，标签落井上（stacked）；井与下单面其余字段同一描边档
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-2 gap-2">
        <FlatNumberField
          parse="strict-decimal"
          layout="stacked"
          size="md"
          label={t`Start Price`}
          testid="scale-start-input"
          inputRef={startRef}
          value={startPrice}
          error={startPrice !== "" || endPrice !== "" ? rangeError : undefined}
          onChange={(v) =>
            ticket.dispatch({ type: "editScaleLadder", patch: { scaleStartPrice: v } }).status ===
            "accepted"
              ? undefined
              : rejectEdit()
          }
          suffix={priceSuffix()}
        />
        <FlatNumberField
          parse="strict-decimal"
          layout="stacked"
          size="md"
          label={t`End Price`}
          testid="scale-end-input"
          inputRef={endRef}
          value={endPrice}
          onChange={(v) =>
            ticket.dispatch({ type: "editScaleLadder", patch: { scaleEndPrice: v } }).status ===
            "accepted"
              ? undefined
              : rejectEdit()
          }
          suffix={priceSuffix()}
        />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <FlatNumberField
          parse="strict-decimal"
          layout="stacked"
          size="md"
          label={t`Total Orders`}
          placeholder="0"
          testid="scale-orders-input"
          inputRef={ordersRef}
          clearable={false}
          value={totalOrders}
          error={totalOrders !== "" ? ordersError : undefined}
          onChange={(v) =>
            ticket.dispatch({ type: "editScaleLadder", patch: { scaleTotalOrders: v } }).status ===
            "accepted"
              ? undefined
              : rejectEdit()
          }
        />
        <FlatNumberField
          parse="strict-decimal"
          layout="stacked"
          size="md"
          label={t`Size Skew`}
          labelTooltip={<SizeSkewInfoText />}
          placeholder="1.0"
          testid="scale-skew-input"
          inputRef={skewRef}
          clearable={false}
          value={sizeSkew}
          error={skewError}
          onChange={(v) =>
            ticket.dispatch({ type: "editScaleLadder", patch: { scaleSizeSkew: v } }).status ===
            "accepted"
              ? undefined
              : rejectEdit()
          }
        />
      </div>
    </div>
  );
}
