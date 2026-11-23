import { View } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";

import type { PerpsOrderTicketFields, Position } from "@sigla/perps";

import { Row, type RowTone } from "../../../../ui";

type PerpsPositionReadState = PerpsOrderTicketFields["positionReadState"];
/** `null` = 未加载（loading / error / unavailable），与 `flat`（已加载且空仓）是两种空态。 */
type PositionDirection = Position["direction"] | null;

interface CurrentPositionRowProps {
  readonly state: PerpsPositionReadState;
}

/** 方向 → 数值 tone：未加载弱化、空仓前景色、多空涨跌色。 */
function valueToneFor(direction: PositionDirection): RowTone | undefined {
  if (direction === null) return "neutral";
  if (direction === "long") return "long";
  if (direction === "short") return "short";
  return undefined;
}

export function CurrentPositionRow({ state }: CurrentPositionRowProps) {
  const { t } = useLingui();
  // 净仓位只印「绝对量 + 方向词」，不印带符号的 szi（负号是 wire 约定，持仓卡也是绝对量 + 方向）；
  // 方向与数量只从 Position 的 getter 取，壳不判符号。见 CONTEXT.md「下单区当前仓位」。
  const direction: PositionDirection =
    state.status === "loaded" ? (state.position?.direction ?? "flat") : null;
  const size =
    state.status === "loaded"
      ? `${state.market.formatSizeFormatted(state.position?.absSize ?? "0")} ${state.market.coin}`
      : "--";
  const value =
    direction === "long"
      ? `${size} ${t`Long`}`
      : direction === "short"
        ? `${size} ${t`Short`}`
        : size;

  return (
    <View testID="order-current-position">
      <Row
        size="xs"
        mono={false}
        label={<Trans>Current Position</Trans>}
        value={value}
        tone={valueToneFor(direction)}
        testID="order-current-position-value"
      />
    </View>
  );
}
