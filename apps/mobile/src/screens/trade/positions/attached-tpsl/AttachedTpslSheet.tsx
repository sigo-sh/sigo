// 随单 TP/SL 只读详情 sheet（SIGLA-497，ADR-0063 命令式底座）—— 由挂单卡的 View 入口拉起。
//
// 内容全部取父单 `Order.attachedTpslLegs`（已发布的只读投影：kind / execution / triggerCondition /
// triggerPrice / limitPrice / size，且 TP 恒在 SL 前）。**只读**：撤销仍走父单那颗 Cancel，
// HL 的 parent/OCO 语义会连带清掉 children，壳绝不逐腿另发撤单。
// @see https://hyperliquid.gitbook.io/hyperliquid-docs/trading/take-profit-and-stop-loss-orders-tp-sl
//
// 快照语义（与改单面刻意不同）：本面只读，没有 TOCTOU 风险，故直接吃打开那一刻的父单实体；
// 父单在此期间成交 / 被撤只影响这张只读快照的时效，不会导致任何错误写入。
import { Text, View } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";

import type { AttachedTpslLeg, Order, PerpMarket } from "@sigla/perps";

import { Row, SheetHeader } from "../../../../ui";

function LegSection({ leg, market }: { leg: AttachedTpslLeg; market: PerpMarket }) {
  const { t } = useLingui();
  const testID = `attached-leg-${leg.kind}`;
  return (
    <View className="mb-3 rounded-card bg-fill-2 px-3.5 py-1">
      <Text className="mt-2 text-body font-bold text-foreground">
        {leg.kind === "takeProfit" ? <Trans>Take Profit</Trans> : <Trans>Stop Loss</Trans>}
      </Text>
      <Row
        testID={`${testID}-execution`}
        label={t`Execution`}
        value={
          leg.execution === "market" ? t({ message: "Market", context: "order-type" }) : t`Limit`
        }
      />
      <Row
        testID={`${testID}-condition`}
        label={t`Trigger condition`}
        value={leg.triggerCondition}
      />
      <Row
        testID={`${testID}-trigger`}
        label={t`Trigger price`}
        value={market.formatOfficialPriceFormatted(leg.triggerPrice)}
      />
      {/* Market 腿的 limitPx 只是协议滑点保护价，印出来会被读成「我挂了这个限价」。 */}
      {leg.execution === "limit" && (
        <Row
          testID={`${testID}-limit`}
          label={t`Limit price`}
          value={market.formatOfficialPriceFormatted(leg.limitPrice)}
        />
      )}
      <Row
        testID={`${testID}-size`}
        label={t`Size`}
        value={`${market.formatSizeFormatted(leg.size)} ${market.coin}`}
      />
    </View>
  );
}

/** 随单腿语义说明：只有 TP+SL 同在才有「一腿成交撤另一腿」；父单须**完全成交**才挂出（HL TP/SL 文档）。判据取 `Order.attachedTpslComposition`，壳内不数 legs。 */
function AttachedTpslExplanation({ order }: { order: Order }) {
  switch (order.attachedTpslComposition) {
    case "tpAndSl":
      return (
        <Trans>
          Once this order is completely filled, the Take Profit and Stop Loss below will be placed.
          When one of them is filled, the other is canceled.
        </Trans>
      );
    case "tpOnly":
      return (
        <Trans>Once this order is completely filled, the Take Profit below will be placed.</Trans>
      );
    case "slOnly":
      return (
        <Trans>Once this order is completely filled, the Stop Loss below will be placed.</Trans>
      );
    case null:
      return null;
  }
}

function ParentSummary({ order, market }: { order: Order; market: PerpMarket }) {
  const { t } = useLingui();
  return (
    <View testID="attached-tpsl-parent" className="mb-3 rounded-card bg-fill-2 px-3.5 py-1">
      <Row testID="attached-parent-type" label={t`Type`} value={order.orderType} />
      <Row testID="attached-parent-direction" label={t`Direction`} value={order.directionLabel} />
      <Row
        testID="attached-parent-size"
        label={t`Original size`}
        value={`${market.formatSizeFormatted(order.originalSize)} ${market.coin}`}
      />
      <Row
        testID="attached-parent-price"
        label={t`Price`}
        value={
          order.executionPrice.kind === "market"
            ? t({ message: "Market", context: "order-type" })
            : market.formatOfficialPriceFormatted(order.executionPrice.value)
        }
      />
    </View>
  );
}

export function AttachedTpslSheet({ order, market }: { order: Order; market: PerpMarket }) {
  return (
    <>
      <SheetHeader title={<Trans>Attached TP/SL</Trans>} />
      <View testID="attached-tpsl-sheet" className="px-5">
        <ParentSummary order={order} market={market} />
        <Text className="font-normal mb-3 text-label text-muted-foreground">
          <AttachedTpslExplanation order={order} />
        </Text>
        {order.attachedTpslLegs.map((leg) => (
          <LegSection key={leg.kind} leg={leg} market={market} />
        ))}
      </View>
    </>
  );
}
