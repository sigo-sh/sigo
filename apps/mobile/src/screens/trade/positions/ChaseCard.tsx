// 活跃 Chase 会话卡 + 行级 Terminate（客户端 runner）。Chase 不是 HL 订单、无服务端列表
// （ADR-0103），会话只活在根部常驻 runner；卡片与 TWAP 同列于 Strategy 面（字段照设计稿）。
// 盘口上那条真实的腿是普通 ALO 限价单，仍归挂单列表——本卡只展示会话层进度。
import { useState } from "react";
import { Text, View } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";

import { useChaseRunner, useTradeCapacity } from "@sigla/perps";
import { selectPerpMarket } from "@sigla/perps/shell";
import {
  formatDateTime,
  formatPercent,
  safeBN,
  withThousands,
  type Address,
} from "@sigla/shared-kernel";
import { useSpotChaseRunner } from "@sigla/spot";

import { CardButton, GridCell, Tag } from "../../../ui";
import type { ActiveChase } from "../useActiveChases";
import type { MobileCancelFeedback } from "../useMobileCancelFeedback";
import { CardMarketTitle } from "./CardMarketTitle";

const DASH = "—";

export function ChaseCard({
  chase,
  leverage,
  last,
  terminateDisabled,
  terminatePending,
  onTerminate,
}: {
  chase: ActiveChase;
  /** 永续会话该币当前杠杆设置；现货无杠杆、权威帧未到时不出 tag。 */
  leverage: number | undefined;
  last: boolean;
  terminateDisabled: boolean;
  terminatePending: boolean;
  onTerminate: () => void;
}) {
  const { t, i18n } = useLingui();
  const { session, order } = chase;
  const market = session.market;
  const sizeUnit = market.marketType === "spot" ? market.baseDisplayName : market.coin;
  const rawFilledPercent = order.completionPercent;
  const filledPercent = rawFilledPercent.lt(0)
    ? safeBN(0)
    : rawFilledPercent.gt(100)
      ? safeBN(100)
      : rawFilledPercent;
  const avg = order.averageFillPrice;
  const createdAt = formatDateTime(session.createdAt, i18n.locale ?? "en-US");
  const titleTestID = `chase-market-${session.chaseId}`;
  return (
    <View className={`py-3.5 ${last ? "" : "border-b border-hair"}`}>
      <View className="mb-3 flex-row items-center justify-between">
        <View>
          {market.marketType === "perp" ? (
            <CardMarketTitle
              coin={market.coin}
              market={market}
              testID={titleTestID}
              onSelectMarket={(coin) => selectPerpMarket(coin)}
            />
          ) : (
            <Text className="text-title font-bold text-foreground" testID={titleTestID}>
              {market.displayName}
            </Text>
          )}
          <View className="mt-0.5 flex-row gap-1.5">
            <Tag tone={order.isBuy ? "up" : "down"}>{order.isBuy ? t`Buy` : t`Sell`}</Tag>
            <Tag>{t`Chase`}</Tag>
            {leverage !== undefined && <Tag>{`${String(leverage)}×`}</Tag>}
          </View>
        </View>
        <CardButton
          size="sm"
          label={terminatePending ? t`Terminating…` : t`Terminate`}
          tone="short"
          disabled={terminateDisabled}
          loading={terminatePending}
          onPress={onTerminate}
          testID={`chase-terminate-${session.chaseId}`}
        />
      </View>

      <View className="mb-3 flex-row items-center gap-2">
        <View className="h-[5px] flex-1 overflow-hidden rounded-full bg-fill-2">
          <View
            className="h-full rounded-full bg-primary"
            // 仅作进度条布局宽度的终端转换，不再参与运算。
            style={{ width: `${filledPercent.toNumber()}%` }}
          />
        </View>
        <Text className="font-mono-semibold text-label text-muted-foreground">
          {withThousands(formatPercent(filledPercent, 1))}%{" "}
          <Text className="font-normal text-text-3">
            <Trans>filled</Trans>
          </Text>
        </Text>
      </View>

      <View className="flex-row flex-wrap">
        <GridCell
          label={t`Executed / Total`}
          value={`${market.formatSizeFormatted(order.filledSize)} / ${market.formatSizeFormatted(order.totalSize)} ${sizeUnit}`}
        />
        <GridCell
          label={t`Average Price`}
          value={avg ? market.formatOfficialPriceFormatted(avg) : DASH}
        />
        <GridCell
          label={t({ message: "Max Distance", context: "chase-card-field" })}
          // 启动时刻折算好的绝对上限价（追价上限价），与 web ChaseView 同口径；未设上限 = 无限追。
          value={
            session.boundaryPrice
              ? market.formatOfficialPriceFormatted(session.boundaryPrice)
              : DASH
          }
          align="right"
        />
        <GridCell label={t`Reduce Only`} value={session.reduceOnly ? t`Yes` : t`No`} />
      </View>

      <View className="mt-2.5 items-end">
        <Text className="font-normal text-label text-text-3">
          <Trans>Created</Trans>{" "}
          <Text className="font-mono text-muted-foreground">
            {createdAt.replace(", ", " · ").replace(" - ", " · ")}
          </Text>
        </Text>
      </View>
    </View>
  );
}

// 单行活跃 Chase：按市场类型挑对应 runner 终止（perps / spot 各一条，见 MobileChaseRuntime）。
// 不乐观移除——terminate resolve 后会话转 stopped，useActiveChases 自然滤掉；pending 期间置灰。
export function ChaseCardRow({
  address,
  chase,
  last,
  feedback,
}: {
  address: Address | undefined;
  chase: ActiveChase;
  last: boolean;
  feedback: MobileCancelFeedback;
}) {
  const market = chase.session.market;
  // 杠杆是账户在该 asset 上的设置（activeAssetData 权威），开仓 chase 往往还没有持仓，故不取持仓杠杆；
  // 现货传 undefined coin ⇒ 惰性 entry，不起订阅。
  const leverage = useTradeCapacity(address, market.marketType === "perp" ? market.coin : undefined)
    ?.tradingMode.leverage;
  const perpRunner = useChaseRunner();
  const spotRunner = useSpotChaseRunner();
  const [pending, setPending] = useState(false);
  const runner = market.marketType === "spot" ? spotRunner : perpRunner;
  return (
    <ChaseCard
      chase={chase}
      leverage={leverage}
      last={last}
      terminateDisabled={runner === null || pending}
      terminatePending={pending}
      onTerminate={() => {
        if (runner === null) return;
        setPending(true);
        void feedback
          .terminateChase(() => runner.terminate(chase.session.chaseId))
          .finally(() => setPending(false));
      }}
    />
  );
}
