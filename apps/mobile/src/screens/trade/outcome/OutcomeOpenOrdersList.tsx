// Outcome 交易面底部 Open Orders 列表（设计稿 trade-outcome.jsx「outcome positions / orders」）。
// 行 = 账户全部 Outcome 挂单（`useOutcomeOpenOrdersRead`，不混 perps / spot）；渲染复用现货 / Outcome
// 共用的 `AccountOrderCardRow`（读模型已发布字段，壳内零金融算术）。
// 撤单一律走 `@sigla/outcome` 的成品写动作（门 / 签名 / pending 都在 action 里），本列表只喂反馈绑定；
// 不乐观移除：成功后靠账户活动的下一帧（WS）把该行移除，已成交 / 已撤的单撤单会被 HL 拒，如实 toast。
import { Text, View } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";

import { useCancelOutcomeOrderActions } from "@sigla/outcome";
import type { Address } from "@sigla/shared-kernel";

import { DegradedNotice, LoadingPanel, StatePanel } from "../../../ui";
import { AccountOrderCardRow } from "../AccountOrderCard";
import { CheckRow } from "../CheckRow";
import { useMobileCancelFeedback } from "../useMobileCancelFeedback";
import type { OutcomeOpenOrdersRead } from "./useOutcomeOpenOrdersRead";

export function OutcomeOpenOrdersList({
  address,
  read,
  onlyActiveMarket,
  onToggleOnlyActiveMarket,
}: {
  readonly address: Address | undefined;
  readonly read: OutcomeOpenOrdersRead;
  readonly onlyActiveMarket: boolean;
  readonly onToggleOnlyActiveMarket: () => void;
}) {
  const { t } = useLingui();
  // hook 不能在 map 里调：一次取门、按行现折（同 OpenOrdersSection）。
  const cancelFor = useCancelOutcomeOrderActions();
  const feedback = useMobileCancelFeedback();

  if (address === undefined) {
    return (
      <Text className="font-normal py-6 text-center text-body text-text-3">
        <Trans>Sign in to view positions and open orders</Trans>
      </Text>
    );
  }
  // 读没成之前零行不是「没有挂单」：loading 转圈、error 给重试，都不印空态。
  if (read.state === "loading") {
    return <LoadingPanel testID="outcome-orders-loading" />;
  }
  if (read.state === "error" || read.state === "unavailable") {
    return (
      <StatePanel
        testID="outcome-orders-error"
        size="sm"
        tone="short"
        message={t`Failed to load open orders`}
        onRetry={read.retry}
      />
    );
  }

  const { rows } = read;
  return (
    <View>
      <View className="mb-1">
        <CheckRow
          testID="outcome-orders-only-active-market"
          on={onlyActiveMarket}
          label={t`Hide Other Symbols`}
          onToggle={onToggleOnlyActiveMarket}
        />
      </View>
      {read.state === "degraded" && read.retry ? (
        <DegradedNotice
          testID="outcome-orders-stale"
          className="mb-2"
          message={t`Couldn’t refresh. Showing the results that loaded earlier.`}
          onRetry={read.retry}
        />
      ) : null}
      {rows.length === 0 ? (
        <Text
          testID={onlyActiveMarket ? "outcome-orders-empty-market" : "outcome-orders-empty"}
          className="font-normal py-6 text-center text-body text-text-3"
        >
          {onlyActiveMarket ? (
            <Trans>No orders in this market</Trans>
          ) : (
            <Trans>No open orders</Trans>
          )}
        </Text>
      ) : (
        rows.map((row, index) => (
          <AccountOrderCardRow
            key={`${row.type}-${String(row.order.oid)}`}
            row={row}
            last={index === rows.length - 1}
            cancelAction={cancelFor({
              oid: row.order.oid,
              market: row.market,
              outcomeSide: row.outcomeSide,
            })}
            feedback={feedback}
          />
        ))
      )}
    </View>
  );
}
