import type { JSX } from "react";
import { useLingui } from "@lingui/react/macro";
import BigNumber from "bignumber.js";

import type { PerpMarket, Position } from "@sigla/perps";
import {
  positionTpslFixedSizeFromPercent,
  positionTpslFixedSizeToPercent,
} from "@sigla/perps/shell";
import { FlatNumberField } from "@sigla/uikit/ui/flat";

import { POSITION_TPSL_FIELD_CHIP_CLASS } from "./positionTpslFieldStyles";
import { PositionTpslPercentSlider } from "./PositionTpslPercentSlider";

function percentToSliderValue(percent: BigNumber): number {
  if (!percent.isFinite() || percent.isNegative()) return 0;
  // eslint-disable-next-line quote-format-gate/no-bare-rounding-mode -- slider 档位是无量纲百分比整数（返回 number 非展示串），不属 quote 金额门
  return BigNumber.min(100, percent).integerValue(BigNumber.ROUND_HALF_UP).toNumber();
}

export function PositionTpslFixedSizeField({
  value,
  invalid,
  position,
  market,
  onChange,
}: {
  readonly value: string;
  readonly invalid: boolean;
  readonly position: Position;
  readonly market: PerpMarket;
  readonly onChange: (fixedSize: string) => void;
}): JSX.Element {
  const { t } = useLingui();
  const percent = percentToSliderValue(positionTpslFixedSizeToPercent(value, position));

  return (
    <div className="mb-4">
      <FlatNumberField
        label={t`Size`}
        layout="inline"
        size="md"
        density="unit"
        testid="position-tpsl-fixed-size"
        value={value}
        invalid={invalid}
        onChange={onChange}
        correct={(v) => market.formatSize(v)}
        display={(v) => market.formatSizeForInput(v)}
        suffix={<span className={POSITION_TPSL_FIELD_CHIP_CLASS}>{position.coin}</span>}
      />
      <div className="mt-3">
        <PositionTpslPercentSlider
          ariaLabel="Fixed size percent"
          testid="position-tpsl-fixed-size-slider"
          value={percent}
          max={100}
          trackStep={25}
          onChange={(nextPercent) => {
            onChange(positionTpslFixedSizeFromPercent(nextPercent, { position, market }));
          }}
        />
      </div>
    </div>
  );
}
