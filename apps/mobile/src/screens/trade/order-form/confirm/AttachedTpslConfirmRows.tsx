// 确认页的随单 TP/SL 子腿行（SIGLA-497）—— 每条 child 一行：触发方向 / 触发价 / 执行方式 / 数量。
//
// 业务判定全部来自冻结的 `OrderConfirmation.attachedTpsl`（triggerAbove / execution /
// size 都在 domain calculator 里裁决完），本文件只把它们格式化成一行文本：
// 既不按 side × kind 反推方向，也不拿 market 腿的协议保护限价冒充用户限价（那颗恒为 null）。
import { useLingui } from "@lingui/react/macro";

import type { OrderConfirmationAttachedLeg, PerpMarket } from "@sigla/perps";

import { Row } from "../../../../ui";

export function AttachedTpslConfirmRows({
  market,
  legs,
}: {
  market: PerpMarket;
  legs: ReadonlyArray<OrderConfirmationAttachedLeg>;
}) {
  const { t } = useLingui();
  if (legs.length === 0) return null;

  return (
    <>
      {legs.map((leg) => {
        const triggerPrice = market.formatOfficialPriceFormatted(leg.triggerPrice);
        const condition = `${leg.triggerAbove ? "≥" : "≤"} ${triggerPrice}`;
        const execution =
          leg.limitPrice === null
            ? t({ message: "Market", context: "order-type" })
            : `${t`Limit`} ${market.formatOfficialPriceFormatted(leg.limitPrice)}`;
        const size = `${market.formatSizeFormatted(leg.size)} ${market.coin}`;
        return (
          <Row
            size="sm"
            key={leg.kind}
            testID={`order-confirm-attached-${leg.kind}`}
            label={leg.kind === "tp" ? t`Take Profit` : t`Stop Loss`}
            value={`${condition} · ${execution} · ${size}`}
            // 稿 L2524-2541：TP 用涨色、SL 用跌色。
            tone={leg.kind === "tp" ? "long" : "short"}
          />
        );
      })}
    </>
  );
}
