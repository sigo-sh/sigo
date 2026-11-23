// Trade 屏「Open orders」分区（SIGLA-513）—— 筛选 / 排序控件条 + 挂单卡 + 两类空态。
//
// 从 PositionsOrdersPanel 拆出：面板已过 400 行，且这一区自此有了自己的读装配
// （`useOpenOrdersProjection`）与跨 context 的行分派，与持仓区没有共享状态。
//
// 行按**订单所属 context** 分派渲染与撤单：永续走既有的 OrderCardRow（协议事实最全的一张卡），
// 现货 / Outcomes 走 AccountOrderCard。撤单动作一律由各自 context 的成品写动作提供（ADR-0108），
// 壳不自己拼签名参数、也不跨 context 复用别人的 action。
import type { ReactNode } from "react";
import { Text, View } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";

import { useCancelOutcomeOrderActions } from "@sigla/outcome";
import { useAccountSummary, useCancelOrderActions, type AccountSummary } from "@sigla/perps";
import type { AccountOpenOrderRow } from "@sigla/portfolio";
import type { Address } from "@sigla/shared-kernel";
import { useCancelSpotOrderActions } from "@sigla/spot";

import { useScreenDemand } from "../../platform/navigation/screenDemandContext";
import { Button, useSheetWith } from "../../ui";
import { AccountOrderCardRow } from "./AccountOrderCard";
import { OrderActionSheet, type OrderSheetSubject } from "./positions/OrderActionSheet";
import { OrderCardRow } from "./positions/OrderCard";
import { useCancelSheetOnIdentityChange } from "./useCancelSheetOnIdentityChange";
import type { MobileCancelFeedback } from "./useMobileCancelFeedback";
import type { OpenOrdersProjectionRead } from "./useOpenOrdersProjection";

/** 杠杆是账户在该 asset 上的设置、不是挂单事实 ⇒ 只在同 coin 有非空持仓时可知；否则不出 tag。 */
function perpLeverage(account: AccountSummary | undefined, coin: string): number | undefined {
  return account?.hasPosition(coin) ? account.findPosition(coin)?.leverage : undefined;
}

/** React key 必须跨 context 唯一：三个来源各自的 oid 空间会撞。 */
function rowKey(row: AccountOpenOrderRow): string {
  return `${row.type}-${String(row.order.oid)}`;
}

// 两类空态都在面板的最小高度里垂直居中（调用方给了 min-h 才有多余高度，否则等同原样贴顶）。
function EmptyNote({ children }: { children: ReactNode }) {
  return (
    <View className="flex-1 justify-center">
      <Text className="font-normal py-6 text-center text-body text-text-3">{children}</Text>
    </View>
  );
}

/** 筛完零命中的反馈 —— 与「账户零挂单」分开，并给出清空条件的路径。 */
function FilteredEmptyNote({ onClearFilters }: { onClearFilters: () => void }) {
  const { t } = useLingui();
  return (
    <View className="flex-1 items-center justify-center py-6" testID="orders-filtered-empty">
      <Text className="font-normal text-body text-text-3">
        <Trans>No open orders match the current filters</Trans>
      </Text>
      <Button
        testID="orders-filtered-empty-clear"
        variant="link"
        size="regular"
        onPress={onClearFilters}
        className="mt-2"
      >
        {t`Clear filters`}
      </Button>
    </View>
  );
}

export function OpenOrdersSection({
  address,
  read,
  feedback,
  leadingSlot,
  bulkAction,
  allowEdit = true,
  onSelectPerpMarket,
  emptyState,
}: {
  /** 永续挂单卡的杠杆 tag 取同 coin 持仓的杠杆（账户摘要与持仓区同一份订阅）。 */
  address: Address | undefined;
  read: OpenOrdersProjectionRead;
  feedback: MobileCancelFeedback;
  /** 过滤条左侧槽（如 Trade 屏「Hide other markets」勾选）：给了才把这一排撑成 justify-between。 */
  leadingSlot?: ReactNode;
  /** 「Cancel all」入口：与过滤条同排右置（设计稿 `bulk` 按钮口径），无挂单时调用方不传。 */
  bulkAction?: ReactNode;
  /** History 屏复用本区（SIGLA-829）时传 `false`：只出 Cancel，不出 Edit。 */
  allowEdit?: boolean;
  /** 永续挂单卡市场名的去向；缺省 = canonical `selectPerpMarket`（Account 宿主传「选市场 + 跳交易页」，SIGLA-1064）。 */
  onSelectPerpMarket?: (coin: string) => void;
  /** 零挂单空态的替换渲染（Account 宿主用稿 `Empty` 样式）；缺省一行灰字。 */
  emptyState?: ReactNode;
}) {
  // hook 不能在 map 里调，故三个 context 的 action factory 一次取门、按行现折（同永续既有做法）。
  const perpCancelFor = useCancelOrderActions();
  const spotCancelFor = useCancelSpotOrderActions();
  const outcomeCancelFor = useCancelOutcomeOrderActions();
  const { data: account } = useAccountSummary(address, useScreenDemand());
  const rows = read.projection.visibleRows;
  const hasAnything = rows.length > 0;
  // 行动作 sheet 归本区（ADR-0233）：改单 / 随单 TP/SL 详情共用一只。地址一变即收起——旧账户的挂单
  // 不得在新账户上下文里继续改。
  const orderSheet = useSheetWith<OrderSheetSubject>();
  useCancelSheetOnIdentityChange(orderSheet.controller, address ?? "");
  const openOrderSheet = (subject: OrderSheetSubject) => {
    void orderSheet.present(subject);
  };

  // 挂单列表必须按内容自然撑高，才能让外层 FormScrollView 滚到后续卡片。
  // `flex-1` 只给空态使用：若把它无条件加在这里，SwipeTabs 的 pager 高度会把多余卡片裁掉。
  return (
    <View className={hasAnything ? undefined : "flex-1"}>
      {leadingSlot ? (
        <View className="flex-row items-center justify-between">
          {leadingSlot}
          {bulkAction}
        </View>
      ) : bulkAction ? (
        <View className="flex-row items-center justify-end">{bulkAction}</View>
      ) : null}
      {rows.map((row, index) =>
        row.type === "perps" ? (
          <OrderCardRow
            key={rowKey(row)}
            order={row.order}
            market={row.market}
            leverage={perpLeverage(account, row.order.coin)}
            last={index === rows.length - 1}
            cancelActionFor={perpCancelFor}
            feedback={feedback}
            allowEdit={allowEdit}
            onSelectMarket={onSelectPerpMarket}
            onOpenSheet={openOrderSheet}
          />
        ) : (
          <AccountOrderCardRow
            key={rowKey(row)}
            row={row}
            last={index === rows.length - 1}
            cancelAction={
              row.type === "spot"
                ? spotCancelFor({ oid: row.order.oid, market: row.market })
                : outcomeCancelFor({
                    oid: row.order.oid,
                    market: row.market,
                    outcomeSide: row.outcomeSide,
                  })
            }
            feedback={feedback}
          />
        ),
      )}
      {/* 筛没了要与「账户本来就没有挂单」分开说，并给出清空条件的路径；两者都为假才是列表本身。
          行还没齐时两句都不许印——那时的零行既不是筛没了、也不是账户没有挂单。 */}
      {rows.length === 0 &&
        (read.projection.isFilteredEmpty ? (
          <FilteredEmptyNote onClearFilters={read.onClearFilters} />
        ) : hasAnything || read.isLoading ? null : (
          (emptyState ?? (
            <EmptyNote>
              <Trans>No open orders</Trans>
            </EmptyNote>
          ))
        ))}
      <OrderActionSheet sheet={orderSheet} />
    </View>
  );
}
