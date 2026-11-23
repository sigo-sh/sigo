/**
 * 交易页槽位表：`kind` → `ResponsiveTradeLayout` 的各槽内容（ADR-0026 修订）。
 *
 * 只产内容不产结构——三个 kind 共用 `UnifiedTradeSurface` 里那**唯一一份**响应式布局
 * （图表容器的 React 树位置必须恒定，见 ADR-0085 D7）。故这里是纯函数而非组件：它不许
 * 引入任何 kind 分支的 hooks。
 */
import { Suspense, type ReactNode } from "react";

import type { MarketKind, TradeLocator } from "@sigla/shared-kernel";

import { LazyTradeBotDock } from "./bot-dock/LazyTradeBotDock";
import { CompactPerpOrderBook } from "./CompactTradeChrome";
import { AccountSummaryView } from "./market-data/AccountSummaryView";
import { FavoriteBar } from "./market-data/FavoriteBar";
import { MarketHeaderView } from "./market-data/MarketHeaderView";
import { OrderBookView } from "./market-data/OrderBookView";
import { SymbolSelectorTrigger } from "./market-selector";
import { LiveStrategyHintBinding } from "./order-form/LiveStrategyHint";
import { OrderPanelShell } from "./order-form/OrderPanelShell";
import { PerpsOrderForm } from "./order-form/PerpsOrderForm";
import { OutcomeMarketHeaderView } from "./outcome/OutcomeMarketHeaderView";
import { OutcomeOrderBookView } from "./outcome/OutcomeOrderBookView";
import { OutcomeOrderForm } from "./outcome/OutcomeOrderForm";
import { OutcomePositionCard } from "./outcome/OutcomePositionCard";
import { SpotMarketHeaderView } from "./spot/SpotMarketHeaderView";
import { SpotOrderBookView } from "./spot/SpotOrderBookView";
import { SpotOrderForm } from "./spot/SpotOrderForm";
import { TradeAccountActivity } from "./TradeAccountActivity";

export interface TradeSlots {
  favoriteBar: ReactNode;
  header: ReactNode;
  market: ReactNode;
  form: ReactNode;
  account?: ReactNode;
  positions: ReactNode;
}

export interface TradeSlotDeps {
  onDeposit: () => void;
  onInternalTransfer: () => void;
  onSelectMarket: (target: TradeLocator) => void;
  onWithdraw: () => void;
}

export function buildTradeSlots(kind: MarketKind, deps: TradeSlotDeps): TradeSlots {
  const botPanel = (
    <Suspense fallback={<div className="h-full" data-testid="trade-bot-loading" />}>
      <LazyTradeBotDock />
    </Suspense>
  );
  if (kind === "spot") {
    return {
      favoriteBar: <FavoriteBar currentKind="spot" onSelectMarket={deps.onSelectMarket} />,
      header: <SpotMarketHeaderView switcher={<SymbolSelectorTrigger kind="spot" />} />,
      market: <SpotOrderBookView />,
      form: (
        <OrderPanelShell bodyClassName="flex flex-col" botPanel={botPanel}>
          <SpotOrderForm />
        </OrderPanelShell>
      ),
      account: (
        <AccountSummaryView
          onDeposit={deps.onDeposit}
          onInternalTransfer={deps.onInternalTransfer}
          onWithdraw={deps.onWithdraw}
          className="h-full"
        />
      ),
      positions: <TradeAccountActivity kind="spot" />,
    };
  }

  if (kind === "outcome") {
    return {
      favoriteBar: <FavoriteBar currentKind="outcome" onSelectMarket={deps.onSelectMarket} />,
      header: <OutcomeMarketHeaderView switcher={<SymbolSelectorTrigger kind="outcome" />} />,
      market: <OutcomeOrderBookView />,
      form: (
        <OrderPanelShell botPanel={botPanel}>
          <OutcomeOrderForm />
        </OrderPanelShell>
      ),
      // 稿 09-29：outcome 不挂账户摘要，下单区下方换成当前市场的持仓卡。
      account: <OutcomePositionCard className="h-full" />,
      positions: <TradeAccountActivity kind="outcome" />,
    };
  }

  return {
    favoriteBar: <FavoriteBar currentKind="perp" onSelectMarket={deps.onSelectMarket} />,
    header: <MarketHeaderView switcher={<SymbolSelectorTrigger kind="perp" />} />,
    market: <OrderBookView />,
    // 右栏上半截填满 chartHeight；长表单（如 TP/SL 展开）在卡内滚动，与 spot 同形——
    // 稿 `PCOrderForm` 的面板 `scroll` = body overflow auto，账户面板保持自然高不被顶开。
    form: (
      <OrderPanelShell bodyClassName="p-3" botPanel={botPanel}>
        <LiveStrategyHintBinding className="mb-3" />
        <PerpsOrderForm />
      </OrderPanelShell>
    ),
    // 账户摘要在右栏 flex-1 下半截，与 edgex AccountArea 同构。
    account: (
      <AccountSummaryView
        onDeposit={deps.onDeposit}
        onInternalTransfer={deps.onInternalTransfer}
        onWithdraw={deps.onWithdraw}
        className="h-full"
      />
    ),
    positions: <TradeAccountActivity kind="perp" />,
  };
}

/**
 * compact 盘口槽：盘口与下单表单不同屏 → 只读，点档位不回填看不见的草稿（SIGLA-1114 / ADR-0103 决策 9）。
 * spot 与 desktop `market` 槽同组件同树位，只换 prop 不重挂；outcome 返回 `undefined` 回落到 `market` 槽。
 */
export function buildCompactMarketSlot(kind: MarketKind): ReactNode {
  if (kind === "perp") return <CompactPerpOrderBook />;
  if (kind === "spot") return <SpotOrderBookView isReadOnly isCompact />;
  return undefined;
}
