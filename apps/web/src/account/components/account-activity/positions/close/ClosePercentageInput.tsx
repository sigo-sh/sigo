import type { JSX } from "react";
import { useLingui } from "@lingui/react/macro";

import type { PositionCloseAction } from "@sigla/perps";
import { acceptsOrderSizePercentInput } from "@sigla/perps/shell";
import { rejectEdit } from "@sigla/uikit/lib/number-input";
import { FlatNumberField } from "@sigla/uikit/ui/flat";
import { RatioSlider } from "@sigla/widgets";

export function ClosePercentageInput({
  ticket,
  testId,
}: {
  readonly ticket: Pick<PositionCloseAction, "fields" | "dispatch">;
  readonly testId: string;
}): JSX.Element {
  const { fields, dispatch } = ticket;
  const { t } = useLingui();

  // 稿：滑块与 % 小框同行居中（gap 10 / 框 56×26）——与下单卡 OrderBasisInput 同一形态。
  return (
    <div className="flex items-center gap-2.5 px-1">
      <div className="min-w-0 flex-1">
        <RatioSlider
          value={fields.pct}
          onChange={(percent) => dispatch({ type: "selectPercent", percent })}
        />
      </div>
      <FlatNumberField
        label={t`Percent`}
        testid={testId}
        value={fields.percentageText}
        clearable={false}
        allowNegative
        layout="inline"
        size="sm"
        density="compact"
        // [&>div]：inline 档 Field 下唯一的 div 就是井本体，稿把 % 小框圆角收到 rounded-control。
        className="[&>div]:rounded-control w-14 shrink-0"
        labelHidden
        suffix={<span className="text-muted-foreground text-label">%</span>}
        onBlur={() => dispatch({ type: "resetPercent" })}
        onChange={(next) => {
          if (!acceptsOrderSizePercentInput(next)) {
            return rejectEdit(t`Enter a whole number from 0 to 100`);
          }
          dispatch({ type: "editPercent", raw: next });
          return undefined;
        }}
      />
    </div>
  );
}
