// 杠杆 margin-tier 读投影展示（SIGLA-499，照稿 `screen-trade.jsx:885-909` 收成单行——SIGLA-868 删掉
// 原三行常驻说明 + 高杠杆告警条,「市场名 + market max」并入 `LeverageSheetView` 的副标题）。
//
// 金额权威来自 perps 的 `PerpMarket.maxPositionNotionalAtLeverage()`（BigNumber 领域投影），本组件
// 只做展示格式化，不做任何金融算术。`null` 的语义是「margin-tier 投影在该杠杆没有下一档有限上界」
// ——既不是 $0 也不是协议意义上的 "unlimited"，故单独出一句文案，绝不伪造金额；稿子没画这个态，
// 沿用换代前已审译文，只是从三行收成这一行。
import { Text } from "react-native";
import { Trans } from "@lingui/react/macro";
import type BigNumber from "bignumber.js";

import { formatWholeUsdAmount } from "../../../platform/format/usd";
import { Row } from "../../../ui";

export function LeverageTierNote({
  selectedLeverage,
  maxPositionNotional,
}: {
  selectedLeverage: number;
  maxPositionNotional: BigNumber | null;
}) {
  if (maxPositionNotional === null) {
    return (
      <Text
        className="font-normal text-label leading-[18px] text-muted-foreground"
        testID="leverage-tier-note"
      >
        <Trans>Margin tiers set no max position size at {selectedLeverage}x leverage.</Trans>
      </Text>
    );
  }
  return (
    <Row
      testID="leverage-tier-note"
      label={<Trans>Max position size</Trans>}
      value={`$${formatWholeUsdAmount(maxPositionNotional)}`}
    />
  );
}
