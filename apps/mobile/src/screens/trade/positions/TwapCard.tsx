// 活跃 TWAP 母单卡 + 行级动作折叠层（HL twapCancel）。TWAP 母单不在 openOrders 里，生命周期由
// twapStates 订阅驱动，故独立成卡；渲染位置在挂单列表顶部（见 PositionsOrdersPanel）。
import { Text, View } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";

import type { PerpMarket, TwapOrder } from "@sigla/perps";
import { selectPerpMarket, twapProgress } from "@sigla/perps/shell";
import { formatDateTime, formatPercent, safeBN, withThousands } from "@sigla/shared-kernel";
import type { SpotMarket } from "@sigla/spot";
import { selectSpotMarket } from "@sigla/spot/shell";

import { useSecondClock } from "../../../platform/clock/useSecondClock";
import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import { CardButton, GridCell, Tag } from "../../../ui";
import { formatTwapElapsed, formatTwapRuntime } from "../twapPresentation";
import type { TwapTerminateActionFactory } from "../twapTerminateActions";
import type { MobileCancelFeedback } from "../useMobileCancelFeedback";
import { CardMarketTitle } from "./CardMarketTitle";

/**
 * Active TWAP 母单已解析市场，按品类判别（SIGLA-1222，与 `@sigla/portfolio` 的
 * `PortfolioTwapActiveRow.market` 同形）——perp 分支供 Terminate 复用，spot 分支展示专用。
 */
export type TwapCardMarket =
  | { readonly kind: "perp"; readonly market: PerpMarket | undefined }
  | { readonly kind: "spot"; readonly market: SpotMarket | undefined };

// 活跃 TWAP 单卡：母单进度 + 逐行 Terminate（HL twapCancel）。不乐观移除——终止成功后
// 靠 twapStates WS 下一帧把该行拿掉，pending 期间本行按钮置灰。
export function TwapCard({
  twap,
  market,
  last,
  terminateDisabled = false,
  terminatePending = false,
  onTerminate,
  onSelectMarket,
}: {
  twap: TwapOrder;
  market: TwapCardMarket;
  last: boolean;
  terminateDisabled?: boolean;
  terminatePending?: boolean;
  /** 终止母单；缺省 = 只读视角（vault 详情，SIGLA-989），不出 Terminate 按钮。 */
  onTerminate?: (() => void) | undefined;
  /** 切到入口交出的市场（行装配层转给 canonical `selectPerpMarket` / `selectSpotMarket`）；缺省 = 市场名不可点。 */
  onSelectMarket?: ((coin: string) => void) | undefined;
}) {
  const { t, i18n } = useLingui();
  const resolvedMarket = market.market;
  // 数量单位：perps 恒 coin；spot 取 base 显示名（ADR-0167），市场未解析退回 coin（同 portfolio `resolveTwapRowMarket`）。
  // 用 `market.kind` 窄化（不是 `resolvedMarket`）：`baseDisplayName` 只在 SpotMarket 上存在。
  const sizeUnit =
    market.kind === "spot" ? (market.market?.baseDisplayName ?? twap.coin) : twap.coin;
  const avg = twap.averagePrice;
  const totalSeconds = twap.totalMinutes * 60;
  // 运行时长逐秒走：失焦 / 被 sheet 盖满时停钟（屏级展示需求，ADR-0130）。
  // 未触发母单（SIGLA-1142）还没开跑：不读秒（停钟）、进度条停 0（判据归 perps `TwapOrder.isWaitingForTrigger`）。
  const waiting = twap.isWaitingForTrigger;
  const now = useSecondClock(useScreenDemand().display && !waiting);
  const elapsedSeconds = waiting
    ? 0
    : Math.min(totalSeconds, Math.max(0, (now - twap.startTime) / 1000));
  const { filledPercent, elapsedPercent } = twapProgress({
    executedSize: twap.executedSize,
    size: twap.size,
    elapsedSeconds,
    totalSeconds,
  });
  const createdAt = formatDateTime(twap.createdTime ?? twap.startTime, i18n.locale ?? "en-US");
  return (
    <View className={`py-3.5 ${last ? "" : "border-b border-hair"}`}>
      <View className="mb-3 flex-row items-center justify-between">
        <View>
          <CardMarketTitle
            coin={twap.coin}
            market={resolvedMarket}
            fallbackSuffix={market.kind === "spot" ? "" : "-USD"}
            testID={`twap-market-${twap.twapId ?? `${twap.coin}-${twap.startTime}`}`}
            onSelectMarket={onSelectMarket}
          />
          <View className="mt-0.5 flex-row gap-1.5">
            <Tag tone={twap.isBuy ? "up" : "down"}>{twap.isBuy ? t`Buy` : t`Sell`}</Tag>
            <Tag>TWAP</Tag>
          </View>
        </View>
        {onTerminate !== undefined && (
          <CardButton
            size="sm"
            label={terminatePending ? t`Terminating…` : t`Terminate`}
            tone="short"
            disabled={terminateDisabled}
            loading={terminatePending}
            onPress={onTerminate}
            testID={`twap-terminate-${twap.twapId ?? "unknown"}`}
          />
        )}
      </View>

      <View className="mb-3 flex-row items-center gap-2">
        <View className="h-[5px] flex-1 overflow-hidden rounded-full bg-fill-2">
          <View
            className="h-full rounded-full bg-primary"
            style={{ width: `${elapsedPercent}%` }}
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
          value={
            resolvedMarket
              ? `${resolvedMarket.formatSizeFormatted(twap.executedSize)} / ${resolvedMarket.formatSizeFormatted(twap.size)} ${sizeUnit}`
              : "—"
          }
        />
        <GridCell
          label={t`Average Price`}
          value={resolvedMarket && avg ? resolvedMarket.formatOfficialPriceFormatted(avg) : "—"}
        />
        <GridCell
          label={t`Running Time`}
          value={
            waiting
              ? t`Untriggered`
              : `${formatTwapElapsed(elapsedSeconds)} / ${formatTwapRuntime(twap.totalMinutes)}`
          }
          tone={waiting ? "neutral" : undefined}
          align="right"
        />
        <GridCell
          label={t`Trigger Price`}
          value={
            resolvedMarket && twap.triggerPrice
              ? resolvedMarket.formatOfficialPriceFormatted(twap.triggerPrice)
              : "—"
          }
        />
        <GridCell
          label={t`Max / Min Price`}
          value={
            resolvedMarket && twap.stopPrice
              ? resolvedMarket.formatOfficialPriceFormatted(twap.stopPrice)
              : "—"
          }
        />
        <GridCell label={t`Reduce only`} value={twap.reduceOnly ? t`Yes` : t`No`} align="right" />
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

// 单行活跃 TWAP：按 twapId 折出成品动作（现货 / 永续按 coin 路由到各自 context 的 twapCancel，
// 见 `twapTerminateActions`；两边都解析不到 market = 无 assetIndex，终止不了 → 置灰）。
export function TwapCardRow({
  twap,
  market,
  last,
  terminateActionFor,
  feedback,
}: {
  twap: TwapOrder;
  market: TwapCardMarket;
  last: boolean;
  terminateActionFor: TwapTerminateActionFactory;
  feedback: MobileCancelFeedback;
}) {
  // twapId 缺失（理论上不会）时不折 action；market 未解析由 action 自己判 unavailable。
  // Terminate 入参只认 perp 市场（spot 分支 `twapTerminateActions` 自己按 coin 反查，见该文件注释）。
  const perpMarketForTerminate = market.kind === "perp" ? market.market : undefined;
  const twapId = twap.twapId;
  const action =
    twapId === undefined
      ? undefined
      : terminateActionFor({ coin: twap.coin, market: perpMarketForTerminate, twapId });
  return (
    <TwapCard
      twap={twap}
      market={market}
      last={last}
      terminateDisabled={action === undefined || action.disabled}
      terminatePending={twapId !== undefined && terminateActionFor.pendingTwapId === twapId}
      onTerminate={() => {
        if (action) void feedback.terminateTwap(action);
      }}
      // 切市场：入口交出本母单 canonical coin，按品类转给各自唯一写入口（perp `selectPerpMarket` /
      // spot `selectSpotMarket`，SIGLA-1222）。两者各自只认自己的 active-market store，不联动
      // 交易页当前 surface（perp↔spot）切换——那是 `selectTradeTarget` 的职责，本票不动。
      onSelectMarket={(coin) =>
        market.kind === "spot" ? selectSpotMarket(coin) : selectPerpMarket(coin)
      }
    />
  );
}
