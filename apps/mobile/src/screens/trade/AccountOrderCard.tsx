// 现货 / Outcomes 挂单卡（SIGLA-513）—— Trade 屏挂单区在 Type 筛选下要真的显示这两个 context
// 的挂单，而它们的读模型只发布 `oid / side / orderType / limitPrice / size / originalSize /
// timestamp / orderValue` 这几条事实（没有 reduce-only、TIF、trigger、成交进度）。
//
// 为什么不与永续卡合成一张：永续卡渲染的是永续独有的协议事实（执行价语义 / 触发价 / 只减仓 /
// 整仓 TP/SL 哨兵），把三支揉进一张卡会逼出一堆「这支没有就印 —」的空格。Web 的挂单表已合成
// 一张（`AccountOpenOrdersView`，对齐官方 HL 列）；移动端卡片仍按 context 分卡。
//
// 🔒 格式化只用**本支自己的市场实体 API**，不跨支拼；数量/价格/名义额都取实体已发布的字段，
// 壳内零金融算术（`originalSize - size` 这类派生一律不在这里做）。
import { Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type { TradingWriteAction } from "@sigla/account";
import { formatOutcomeCents } from "@sigla/outcome/shell";
import type { AccountOpenOrderRow } from "@sigla/portfolio";
import { formatDateTime, formatOfficialQuote, withThousands } from "@sigla/shared-kernel";

import { CardButton, GridCell, Tag } from "../../ui";
import type { MobileCancelFeedback } from "./useMobileCancelFeedback";

/** 非永续挂单行的展示投影：全部取自该支自己的实体字段 + 该支自己的市场 formatter。 */
interface SimpleOrderView {
  /**
   * testID 后缀：三个来源的 oid 空间会撞，永续卡已经占了裸 `order-*-<oid>`，
   * 故非永续行一律带 context 前缀（`spot-2` / `outcomes-3`）。
   */
  readonly key: string;
  readonly title: string;
  readonly isBuy: boolean;
  readonly orderType: string;
  /** Outcome 挂单的结果侧（`Yes` / `No` / `<slot>-Yes`）；spot 无此概念。 */
  readonly outcomeUnit?: string;
  readonly price: string;
  readonly size: string;
  readonly orderValue: string;
  readonly originalSize: string;
  readonly timestamp: number;
}

type NonPerpsOpenOrderRow = Extract<AccountOpenOrderRow, { type: "spot" | "outcomes" }>;

function viewOf(row: NonPerpsOpenOrderRow, sharesUnit: string): SimpleOrderView {
  const { order } = row;
  const base = {
    key: `${row.type}-${String(order.oid)}`,
    title: row.marketLabel,
    isBuy: order.side === "buy",
    orderType: order.orderType,
    timestamp: order.timestamp,
  };
  if (row.type === "spot") {
    const { market } = row;
    return {
      ...base,
      // Chase 腿 wire orderType 恒 Limit，按 cloid 解码判改印 Chase（SIGLA-1316）。
      orderType: row.order.isChaseLeg ? "Chase" : order.orderType,
      price: market.formatOfficialPriceFormatted(order.limitPrice),
      size: `${market.formatSizeFormatted(order.size)} ${market.baseDisplayName}`,
      originalSize: `${market.formatSizeFormatted(order.originalSize)} ${market.baseDisplayName}`,
      orderValue: `${formatOfficialQuote(order.orderValue)} ${market.quoteDisplayName}`,
    };
  }
  const { market } = row;
  return {
    ...base,
    outcomeUnit: row.outcomeUnit,
    // Outcome 价是 0~1 概率，全站（持仓 / 盘口 / 表单）一律印美分。
    price: formatOutcomeCents(order.limitPrice.toFixed(), 1),
    // 展示路径一律走不抛错的 `formatSizeForDisplay`：`formatSize` 面向下单，
    // 份额截断为 0（dust 档）时抛 RangeError 会崩整个交易屏。
    size: `${withThousands(market.formatSizeForDisplay(order.size))} ${sharesUnit}`,
    originalSize: `${withThousands(market.formatSizeForDisplay(order.originalSize))} ${sharesUnit}`,
    orderValue: `${formatOfficialQuote(order.orderValue)} ${market.quoteToken}`,
  };
}

export function AccountOrderCard({
  view,
  last,
  cancelDisabled,
  cancelPending,
  onCancel,
}: {
  view: SimpleOrderView;
  /** 列表末行不画分隔线。 */
  last: boolean;
  cancelDisabled: boolean;
  cancelPending: boolean;
  onCancel: () => void;
}) {
  const { t, i18n } = useLingui();
  return (
    <View className={`py-3.5 ${last ? "" : "border-b border-hair"}`} testID={`order-${view.key}`}>
      <View className="mb-3 flex-row items-start justify-between">
        <View className="flex-1 pr-2">
          <Text
            className="text-title font-bold text-foreground"
            testID={`order-market-${view.key}`}
          >
            {view.title}
          </Text>
          <View className="mt-1 flex-row gap-1.5">
            <Tag tone={view.isBuy ? "up" : "down"}>{view.isBuy ? t`Buy` : t`Sell`}</Tag>
            {view.outcomeUnit === undefined ? null : <Tag>{view.outcomeUnit}</Tag>}
            <Tag>{view.orderType}</Tag>
          </View>
        </View>
        <Text className="font-normal text-caption text-text-3">
          {t({ message: "Open", context: "order-status" })}
        </Text>
      </View>

      <View className="flex-row flex-wrap">
        <GridCell label={t`Price`} value={view.price} testID={`order-price-${view.key}`} />
        <GridCell label={t`Size`} value={view.size} testID={`order-size-${view.key}`} />
        <GridCell
          label={t`Order value`}
          value={view.orderValue}
          align="right"
          testID={`order-value-${view.key}`}
        />
        <GridCell
          label={t`Original size`}
          value={view.originalSize}
          testID={`order-original-size-${view.key}`}
        />
        <GridCell
          label={t`Time`}
          value={formatDateTime(view.timestamp, i18n.locale)}
          testID={`order-time-${view.key}`}
        />
      </View>

      {/* CardButton 是 flex-1：必须在 flex-row 里让它撑宽而不是撑高。放进列方向容器时 flex-1 会在重布局后把
          按钮高度压成 0（SIGLA-1563：撤掉一笔后剩余卡片的 Cancel 行消失，重进屏才恢复）。 */}
      <View className="mt-3 flex-row" testID={`order-actions-${view.key}`}>
        <CardButton
          label={cancelPending ? t`Canceling…` : t`Cancel`}
          tone="short"
          disabled={cancelDisabled}
          loading={cancelPending}
          onPress={onCancel}
          testID={`order-cancel-${view.key}`}
        />
      </View>
    </View>
  );
}

/**
 * 单行非永续挂单：把该 context 自己折出的成品撤单动作喂给纯视觉的卡。
 * 撤单仍走**订单所属 context** 的 action 与写入门（ADR-0108），壳不自己拼签名参数。
 */
export function AccountOrderCardRow({
  row,
  last,
  cancelAction,
  feedback,
}: {
  row: NonPerpsOpenOrderRow;
  last: boolean;
  cancelAction: TradingWriteAction<void, string>;
  feedback: MobileCancelFeedback;
}) {
  const { t } = useLingui();
  const view = viewOf(row, t`shares`);
  return (
    <AccountOrderCard
      view={view}
      last={last}
      cancelDisabled={cancelAction.disabled}
      cancelPending={cancelAction.isPending}
      onCancel={() => void feedback.cancelOrder(cancelAction)}
    />
  );
}
