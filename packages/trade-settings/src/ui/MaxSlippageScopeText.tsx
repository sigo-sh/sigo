/**
 * 最大滑点的作用范围说明——官方「Adjust Max Slippage」弹窗原文：用户设置只管下单区市价单，
 * 平仓与市价 TP/SL 走固定口径。数字取 kernel 常量（不硬编码），设置抽屉与就地弹窗共用。
 */
import type { JSX } from "react";
import { Trans } from "@lingui/react/macro";

import { safeBN } from "@sigla/shared-kernel";
import {
  CLOSE_POSITION_MAX_SLIPPAGE_BPS,
  POSITION_TPSL_MAX_SLIPPAGE_BPS,
} from "@sigla/trading-kernel";

/** bps → 去尾零的百分数串（800 → `8`），对齐官方文案「8%」口径。 */
function bpsToPercentText(bps: number): string {
  return safeBN(bps).dividedBy(100).toFixed();
}

export function MaxSlippageScopeText(): JSX.Element {
  const closePercent = bpsToPercentText(CLOSE_POSITION_MAX_SLIPPAGE_BPS);
  const tpslPercent = bpsToPercentText(POSITION_TPSL_MAX_SLIPPAGE_BPS);
  return (
    <Trans>
      Max slippage only affects market orders placed from the order form. Closing positions will use
      max slippage of {closePercent}% and market TP/SL orders will use max slippage of {tpslPercent}
      %.
    </Trans>
  );
}
