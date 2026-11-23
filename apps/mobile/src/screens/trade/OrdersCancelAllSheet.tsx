// 全部撤单 sheet 容器 —— 数据装配 + 写动作接线，body 是纯视觉的 CancelAllSheet。由打开它的面板（永续持仓 /
// 现货余额）自持的原生 sheet 渲染（ADR-0233，SIGLA-1913），关闭经持有者给的 `onClose`。
//
// 撤单范围 = 挂单区**当前可见的**投影（SIGLA-513）：与徽标计数、卡片、行内撤单同源，
// 被筛掉的挂单不在范围内。故本容器不自己再读一遍挂单，而是调同一个 `useOpenOrdersProjection`
// ——sheet 挂着的时候数据仍是活的（撤空 / 别处撤掉都会即时反映），不是打开那一瞬的快照。
//
// 跨 context 批量撤单按行归属分派（对齐 web `AccountCancelAllOrdersButton`）：永续走一次批量
// 单签（`useCancelAllOrdersAction`），现货 / Outcomes 各自逐行折成品动作，再由 account 发布的
// `combineTradingWriteActions` 合成一个按钮的答案。门 × 有没有挂单 × in-flight 全在各 action 内
// （ADR-0108）；**确认闸由本壳无条件挂**——批量撤单是破坏性动作，与「下单前确认」设置无关
// （对齐 web，SIGLA-188）。
//
// 反馈两段：pending 走 sheet 内联 spinner，结果 toast 由 feedback 通道在 sheet 离场后落交易屏。
// 撤单落地后才请持有者关闭。
import { useEffect, useRef } from "react";
import { View } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";

import type { TradingWriteAction } from "@sigla/account";
import { combineTradingWriteActions } from "@sigla/account/shell";
import { useCancelOutcomeOrderActions } from "@sigla/outcome";
import { useCancelAllOrdersAction } from "@sigla/perps";
import { toCancelSpecs } from "@sigla/perps/shell";
import type { AccountActivitySurfaceKind, AccountOpenOrderRow } from "@sigla/portfolio";
import { useCancelSpotOrderActions } from "@sigla/spot";

import { useAuthedAddress } from "../../platform/auth/AuthGate";
import { LoadingPanel, SheetHeader } from "../../ui";
import { cancelAllRowsFromOpenOrders } from "./cancel-all/cancelAllRows";
import { CancelAllSheet } from "./cancel-all/CancelAllSheet";
import { useOrderTypeLabels } from "./orderTypeLabels";
import { useMobileCancelFeedback } from "./useMobileCancelFeedback";
import { useOpenOrdersProjection } from "./useOpenOrdersProjection";

/**
 * @param surface 打开本 sheet 的交易面。必须与那一面挂单区用的 surface 一致，否则
 *   `Market: Active` 筛选下两处的可见行会指向不同市场，撤单范围与看到的对不上。
 * @param onlyCoin 调用面自己叠了一层本地过滤（如 Trade 屏挂单区的「Hide other markets」勾选，
 *   纯视图态、不进 `useOpenOrdersProjection` 那份共享持久化偏好）时传入，与看到的卡片范围对齐；
 *   只收窄永续行——非永续行没有可比的 coin，本就已被那层本地过滤挡在可见范围外。
 * @param onlyPerps 调用面只列永续挂单（Account · Perps 子视图，SIGLA-1064）时传 `true`：撤单范围与看到的对齐，
 *   不顺手撤掉该视图里看不到的 spot / outcome 挂单。
 */
export function OrdersCancelAllSheet({
  surface = "perp",
  onlyCoin,
  onlyPerps = false,
  onClose,
}: {
  readonly surface?: AccountActivitySurfaceKind;
  readonly onlyCoin?: string;
  readonly onlyPerps?: boolean;
  /** 请持有者关闭 sheet（撤单已落地 / 可见挂单已撤空），须是稳定引用。 */
  readonly onClose: () => void;
}) {
  const addr = useAuthedAddress();
  const projectedRows = useOpenOrdersProjection(addr, surface).projection.visibleRows;
  const rows =
    onlyCoin === undefined && !onlyPerps
      ? projectedRows
      : projectedRows.filter(
          (row) => row.type === "perps" && (onlyCoin === undefined || row.market.coin === onlyCoin),
        );

  // 可见挂单已被撤空（本次提交完成 / 别处撤掉 / 筛选变了）→ 关 sheet。
  //
  // 判据是「**见过行之后**又变成零行」，不是「此刻零行」：后者在挂单还没到的那一帧同样成立，
  // 刚点开的确认框会自己消失。也不用 `isOpenOrdersLoading` 当守卫——它只覆盖永续与 outcome
  // 两条来源（现货挂单是 WS 订阅，没有 loading 旗，切网络时会先归零再回填），
  // 于是纯现货账户照样会踩中同一个坑。
  const hasSeenRows = useRef(false);
  useEffect(() => {
    if (rows.length > 0) {
      hasSeenRows.current = true;
      return;
    }
    if (hasSeenRows.current) onClose();
  }, [rows.length, onClose]);

  if (rows.length === 0) {
    // 定高与就绪态相当，读到数据时 sheet 高度不跳
    return (
      <View className="min-h-[180px] justify-center">
        <LoadingPanel />
      </View>
    );
  }
  return <OrdersCancelAllContent rows={rows} onDismiss={onClose} />;
}

function OrdersCancelAllContent({
  rows,
  onDismiss,
}: {
  rows: ReadonlyArray<AccountOpenOrderRow>;
  onDismiss: () => void;
}) {
  const { t } = useLingui();
  const feedback = useMobileCancelFeedback();
  const marketLabel = useOrderTypeLabels().market;
  const spotCancelFor = useCancelSpotOrderActions();
  const outcomeCancelFor = useCancelOutcomeOrderActions();

  // 永续侧：market 查得到才有 assetIndex，撤不了的行由内核 `toCancelSpecs` 丢弃。
  const perpRows = rows.filter((row) => row.type === "perps");
  const perpSpecs = toCancelSpecs(
    perpRows.map((row) => row.order),
    new Map(perpRows.map((row) => [row.market.coin, row.market])),
  );
  const perpsAction = useCancelAllOrdersAction({ specs: perpSpecs });

  const cancelAllAction = combineTradingWriteActions([
    perpsAction as TradingWriteAction<unknown, string>,
    ...rows.flatMap((row) =>
      row.type === "spot"
        ? [
            spotCancelFor({ oid: row.order.oid, market: row.market }) as TradingWriteAction<
              unknown,
              string
            >,
          ]
        : row.type === "outcomes"
          ? [
              outcomeCancelFor({
                oid: row.order.oid,
                market: row.market,
                outcomeSide: row.outcomeSide,
              }) as TradingWriteAction<unknown, string>,
            ]
          : [],
    ),
  ]);

  const onConfirm = () => {
    // 撤单落地后才收：sheet 离场前转圈一直在，结果反馈等 sheet 退场才露面。
    void feedback.cancelAllOrders(cancelAllAction).then((ok) => {
      if (ok) onDismiss();
    });
  };

  return (
    <>
      <SheetHeader title={<Trans>Cancel all orders</Trans>} />
      <View className="px-5">
        <CancelAllSheet
          rows={cancelAllRowsFromOpenOrders(rows, {
            market: marketLabel,
            closePosition: t`Close Position`,
          })}
          isSubmitting={cancelAllAction.isPending}
          onConfirm={onConfirm}
        />
      </View>
    </>
  );
}
