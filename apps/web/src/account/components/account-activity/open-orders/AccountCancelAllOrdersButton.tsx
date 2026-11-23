/**
 * AccountCancelAllOrdersButton —— 账户活动面上横跨永续 / 现货 / outcome 的批量撤单。
 * 摆位：Open Orders 挂单表末列表头（由 `AccountOpenOrdersView` 注入）。
 *
 * 本壳此前是全仓最深的一处写路径编排：自己判断「哪几个市场有能力撤」、自己构造各市场的撤单
 * 规格、自己 `Promise.all` 扇出。现在改为**组合三个市场各自发布的成品写动作**（ADR-0108）：
 * 门、pending、能力检查都在各 action 里，本组件只负责按行分组 + 挂确认闸 + 反馈通道。
 */
import type { JSX } from "react";
import { Trans } from "@lingui/react/macro";

import { useRequiredWriteConfirmationAction, type TradingWriteAction } from "@sigla/account";
import { combineTradingWriteActions } from "@sigla/account/shell";
import { useCancelOutcomeOrderActions } from "@sigla/outcome";
import { useCancelAllOrdersAction } from "@sigla/perps";
import type { AccountOpenOrderRow } from "@sigla/portfolio";
import { useCancelSpotOrderActions } from "@sigla/spot";

import { useCancelOrderFeedback } from "@/account/components/account-activity/cancelModifyFeedback";

import { AccountActivityDottedLink } from "../AccountActivityTable";
import { CancelAllDialog } from "./CancelAllDialog";

export function AccountCancelAllOrdersButton({
  rows,
  disabled = false,
}: {
  readonly rows: ReadonlyArray<AccountOpenOrderRow>;
  readonly disabled?: boolean;
}): JSX.Element {
  const { submitCancelAllOrders } = useCancelOrderFeedback();

  const spotCancelFor = useCancelSpotOrderActions();
  const outcomeCancelFor = useCancelOutcomeOrderActions();

  const perpSpecs = rows.flatMap((row) =>
    row.type === "perps" ? [{ market: row.market, oid: row.order.oid }] : [],
  );
  const perpsAction = useCancelAllOrdersAction({
    specs: perpSpecs,
  });

  // 各市场的撤单动作合成一个按钮的答案；并发扇出与「有没有能力做」都在内核里。
  const combinedAction = combineTradingWriteActions([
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
  const cancelAll = {
    ...combinedAction,
    run: async () => (await submitCancelAllOrders(combinedAction)) ?? { ran: false as const },
  };
  const confirmation = useRequiredWriteConfirmationAction(cancelAll);

  return (
    <>
      {/* 稿：挂单表末列表头的文字入口（同 Positions 的 Close All） */}
      <AccountActivityDottedLink
        data-testid="orders-cancel-all"
        disabled={disabled || rows.length === 0 || confirmation.action.disabled}
        onClick={() => {
          void confirmation.action.run();
        }}
      >
        {cancelAll.isPending ? <Trans>Cancelling…</Trans> : <Trans>Cancel All</Trans>}
      </AccountActivityDottedLink>
      <CancelAllDialog
        open={confirmation.isOpen}
        disabled={disabled || rows.length === 0}
        onConfirm={confirmation.confirm}
        onOpenChange={(open) => {
          if (!open) confirmation.cancel();
        }}
      />
    </>
  );
}
