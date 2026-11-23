// 行情详情屏 · 最近成交面（perps / spot 共用一份，SIGLA-597）—— 滚动缓冲（最新在前，≤50）。
// 三列：价格（buy=long/sell=short 染色）· 数量 · 时间。时间用绝对时钟 HH:MM:SS（同 web tape 口径、
// 稳定不随每秒相对刷新抖动）。dust 安全用 formatSizeForDisplay。
//
// presentational：只吃读模型（identity / hasExplorerLink 归 entity 派生），不订阅行情。
// 点成交行弹 `ActionMenu`（买方 / 卖方 / Explorer，SIGLA-2112）——买方卖方经 `useOpenTrader` 进交易员页。
import { useState, type ReactElement } from "react";
import { Linking, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";

import { shortenAddress, type Address, type Numeric } from "@sigla/shared-kernel";

import { platformRuntime } from "../../../boot/platformRuntime";
import { useOpenTrader } from "../../../platform/navigation/useOpenTrader";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import {
  ActionMenu,
  Icon,
  Skeleton,
  SkeletonList,
  StatePanel,
  toneClass,
  type ActionMenuAction,
} from "../../../ui";
import type { ChartMarketView } from "./chartMarket";

/** 成交列表要的读模型面：perps `RecentTrade` 与 spot `SpotRecentTrade` 都满足它。 */
export interface ChartRecentTrade {
  readonly identity: string;
  readonly price: Numeric;
  readonly size: Numeric;
  readonly side: "buy" | "sell";
  readonly timestamp: number;
  readonly hash: string;
  readonly hasExplorerLink: boolean;
  /** 买方地址；wire 缺 `users` 或地址畸形时为空。 */
  readonly buyer?: Address;
  /** 卖方地址；wire 缺 `users` 或地址畸形时为空。 */
  readonly seller?: Address;
}

export interface ChartRecentTradesState {
  readonly status: "loading" | "empty" | "failed" | "ready";
  readonly trades: ReadonlyArray<ChartRecentTrade>;
  readonly retry: () => void;
}

/** 成交时间戳（epoch ms）→ 本地时钟 HH:MM:SS（纯展示格式化，非金融算术）。 */
function formatTradeTime(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

async function openRecentTradeExplorer(trade: ChartRecentTrade): Promise<void> {
  const url = platformRuntime.network.getExplorerTxUrl(trade.hash);
  try {
    await Linking.openURL(url);
  } catch (error) {
    console.error("[ChartRecentTradesView] 无法打开成交 Explorer", {
      error,
      identity: trade.identity,
      url,
    });
  }
}

/**
 * 成交行骨架（SIGLA-643）——逐块对着 `RecentTradeRow` 排：同一个 `min-h-11` 行盒（44pt）与
 * 三等分定宽列（价左对齐 / 量居中 / 时间右对齐），列头因此不会在骨架↔就绪之间挪位。
 */
function RecentTradeRowSkeleton() {
  return (
    <View className="min-h-11 flex-row items-center">
      <View className="flex-1">
        <Skeleton className="h-3.5 w-16 rounded-xs" />
      </View>
      <View className="flex-1 items-center">
        <Skeleton className="h-3.5 w-12 rounded-xs" />
      </View>
      <View className="flex-1 items-end">
        <Skeleton className="h-3 w-14 rounded-xs" />
      </View>
    </View>
  );
}

export function ChartRecentTradesContent({
  market,
  result,
  formatPrice,
  isReferencePriceReady,
}: {
  market: ChartMarketView;
  result: ChartRecentTradesState;
  formatPrice: (value: Numeric) => string;
  isReferencePriceReady: boolean;
}) {
  const { t } = useLingui();
  const status = result.status === "ready" && !isReferencePriceReady ? "loading" : result.status;

  return (
    <View testID="chart-panel-trades">
      <View className="mb-1.5 flex-row px-0.5">
        <Text className="flex-1 text-left text-caption font-semibold text-text-3">
          {t`Price (USD)`}
        </Text>
        <Text className="flex-1 text-center text-caption font-semibold text-text-3">
          <Trans>Quantity ({market.baseLabel})</Trans>
        </Text>
        <Text className="flex-1 text-right text-caption font-semibold text-text-3">{t`Time`}</Text>
      </View>

      {status === "loading" && (
        <SkeletonList
          testID="recent-trades-loading"
          accessibilityLabel={t`Loading recent trades`}
          count={8}
          renderItem={() => <RecentTradeRowSkeleton />}
        />
      )}
      {status === "empty" && (
        <Text
          testID="recent-trades-empty"
          className="font-normal py-6 text-center text-label text-text-3"
        >
          {t`No recent trades`}
        </Text>
      )}
      {status === "failed" && (
        <StatePanel
          testID="recent-trades-failed"
          size="sm"
          tone="short"
          message={t`Recent trades are unavailable.`}
          retryLabel={t`Retry recent trades`}
          onRetry={result.retry}
        />
      )}
      {status === "ready" &&
        result.trades.map((trade) => (
          <RecentTradeRow
            key={trade.identity}
            market={market}
            trade={trade}
            formatPrice={formatPrice}
          />
        ))}
    </View>
  );
}

type TradeRowAction = "buyer" | "seller" | "explorer";

function RecentTradeRow({
  market,
  trade,
  formatPrice,
}: {
  market: ChartMarketView;
  trade: ChartRecentTrade;
  formatPrice: (value: Numeric) => string;
}) {
  const colors = useThemeColors();
  const { i18n, t } = useLingui();
  const price = formatPrice(trade.price);
  const quantity = market.formatSizeForDisplay(trade.size);
  const time = formatTradeTime(trade.timestamp);
  const buyer = trade.buyer;
  const seller = trade.seller;
  const actions: ActionMenuAction<TradeRowAction>[] = [];
  if (buyer !== undefined) {
    actions.push({
      key: "buyer",
      label: i18n._(msg({ message: `Buyer ${ph({ address: shortenAddress(buyer) })}` })),
      systemImage: "person",
    });
  }
  if (seller !== undefined) {
    actions.push({
      key: "seller",
      label: i18n._(msg({ message: `Seller ${ph({ address: shortenAddress(seller) })}` })),
      systemImage: "person",
    });
  }
  if (trade.hasExplorerLink) {
    actions.push({
      key: "explorer",
      label: t`View on Explorer`,
      systemImage: "arrow.up.forward.square",
    });
  }

  const row = (
    <>
      <Text
        className={`flex-1 text-label font-semibold tabular-nums ${toneClass(
          trade.side === "buy" ? "long" : "short",
        )}`}
      >
        {price}
      </Text>
      <Text className="font-normal flex-1 text-center text-label tabular-nums text-muted-foreground">
        {quantity}
      </Text>
      <View className="flex-1 flex-row items-center justify-end gap-1">
        <Text className="font-normal text-right text-caption tabular-nums text-text-3">{time}</Text>
        {trade.hasExplorerLink && (
          <View
            accessible={false}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            <Icon name="open-outline" size={14} color={colors.text3} />
          </View>
        )}
      </View>
    </>
  );

  const testID = `recent-trade-row-${trade.identity.replaceAll(":", "-")}`;

  if (actions.length === 0) {
    return (
      <View testID={testID} className="min-h-11 flex-row items-center">
        {row}
      </View>
    );
  }

  const accessibilityLabel = i18n._(
    msg({
      message: `Trade at ${ph({ price })}, quantity ${ph({ quantity })}, time ${ph({ time })}`,
    }),
  );
  return (
    <RecentTradeActionRow
      trade={trade}
      buyer={buyer}
      seller={seller}
      actions={actions}
      testID={testID}
      accessibilityLabel={accessibilityLabel}
      title={t`Recent trades`}
    >
      {row}
    </RecentTradeActionRow>
  );
}

/**
 * 有动作的成交行。`useOpenTrader` 只在这一层调用——没有任何入口的成交行不该碰路由。
 */
function RecentTradeActionRow({
  trade,
  buyer,
  seller,
  actions,
  testID,
  accessibilityLabel,
  title,
  children,
}: {
  trade: ChartRecentTrade;
  buyer: Address | undefined;
  seller: Address | undefined;
  actions: ReadonlyArray<ActionMenuAction<TradeRowAction>>;
  testID: string;
  accessibilityLabel: string;
  title: string;
  children: ReactElement;
}) {
  const openTrader = useOpenTrader();
  // RN 内容在 SwiftUI 槽里拿不到父宽（`RNHostView` 按子树自身尺寸回报）：先量外层宽度，
  // 再显式给触发件，三列才不会被收成内容宽（同 `ContextMenu` 的整行触发处理）。
  const [width, setWidth] = useState<number>();
  return (
    <View onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
      <ActionMenu<TradeRowAction>
        title={title}
        testID={testID}
        accessibilityLabel={accessibilityLabel}
        actions={actions}
        onAction={(key) => {
          if (key === "explorer") {
            void openRecentTradeExplorer(trade);
            return;
          }
          const address = key === "buyer" ? buyer : seller;
          if (address !== undefined) openTrader({ address });
        }}
      >
        <View
          className="min-h-11 flex-row items-center"
          style={width === undefined ? undefined : { width }}
        >
          {children}
        </View>
      </ActionMenu>
    </View>
  );
}
