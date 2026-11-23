import { View } from "react-native";
import type BigNumber from "bignumber.js";

import { ratioToPercent } from "@sigla/shared-kernel";

import { useThemeColors } from "../../platform/theme/useThemeColors";

// 深度条口径 = **累计量**（`level.total / maxTotal`），贴右满高无圆角——币安 App 与设计稿
// `screen-trade.jsx` 的 BookRow 同形。数量列显示的是该档量，两者刻意不同源（SIGLA-593）。

/** 比例在 BigNumber 中完成，只在 RN style 边界转为有限百分比。 */
function depthPercent(total: BigNumber, maxTotal: BigNumber): number {
  if (maxTotal.lte(0)) return 0;
  const percent = ratioToPercent(total.dividedBy(maxTotal));
  if (!percent.isFinite() || percent.lte(0)) return 0;
  if (percent.gte(100)) return 100;
  return percent.toNumber();
}

export function OrderBookDepthBar({
  maxTotal,
  side,
  testID,
  total,
}: {
  readonly maxTotal: BigNumber;
  readonly side: "bid" | "ask";
  readonly testID?: string;
  readonly total: BigNumber;
}) {
  const colors = useThemeColors();
  const backgroundColor = side === "bid" ? colors.longWash : colors.shortWash;
  const width: `${number}%` = `${depthPercent(total, maxTotal)}%`;

  return (
    <View
      accessible={false}
      className="absolute bottom-0 right-0 top-0"
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      style={{ width, backgroundColor }}
      testID={testID}
    />
  );
}
