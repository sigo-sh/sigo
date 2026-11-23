/**
 * UnifiedTradeSurface —— 交易页 surface 装配（ADR-0026，2026-07-26 修订）。
 *
 * 职责：URL↔store 双向同步 + **稳定渲染一份 `ResponsiveTradeLayout`**，槽位内容按 kind 取
 * （`buildTradeSlots`）。
 *
 * 为什么塌成一份：TradingView 跑在 iframe 里，iframe 一旦 reparent 就重载，图表容器的
 * React 树位置必须恒定。原先按 kind 返回三个不同的 Surface 组件（同一树位置、不同组件
 * 类型）会让 React 在切 kind 时卸载整棵子树，图表跟着重建（ADR-0085 D7）。
 *
 * 各 kind 的 hooks 收在**条件渲染的绑定件**里（`PerpChartBinding` 等，除 perp 的快捷下单
 * 浮层外不渲染任何东西）：条件渲染组件 ≠ 条件调用 hooks，合法，且非当前 kind 零多余订阅。
 * 绑定件把符号 / 叠加层 / 就绪度发布到 `tradeSurfaceStore`，chart 槽里那份常驻 host 读它渲染。
 */
import type { JSX } from "react";
import { Trans } from "@lingui/react/macro";

import { DEFAULT_PERP_COIN } from "@sigla/perps/shell";
import type { MarketKind } from "@sigla/shared-kernel";
import { useLayoutSide } from "@sigla/trade-settings";
import { cn } from "@sigla/uikit";

import { WorkspaceTemplate } from "@/layout/templates/WorkspaceTemplate";
import {
  useOpenDeposit,
  useOpenInternalTransfer,
  useOpenWithdraw,
} from "@/platform/shell/fundingDialogStore";
import { useEffectiveMarketPanelLayout } from "@/platform/trade/useEffectiveMarketPanelLayout";
import { useTradeLayoutMode } from "@/platform/trade/useTradeLayoutMode";

import { ActiveMarketChatTab } from "./ActiveMarketChatTab";
import { FundingChartPanel } from "./chart/FundingChartPanel";
import { PerpChartBinding } from "./chart/PerpChartBinding";
import { TradeChartPanel } from "./chart/TradeChartPanel";
import { CompactPerpOrderBar, CompactPerpTrades, CompactTradeHeader } from "./CompactTradeChrome";
import { TradeDocumentTitle } from "./document-title/TradeDocumentTitle";
import { ResponsiveTradeLayout } from "./layout/ResponsiveTradeLayout";
import { DelistedMarketBanner } from "./market-data/DelistedMarketBanner";
import { Hip3DeployerDisclaimer } from "./market-data/Hip3DeployerDisclaimer";
import { Hip3MarketBanner } from "./market-data/Hip3MarketBanner";
import { OutcomeDeployerDisclaimer } from "./outcome/deployer-disclaimer/OutcomeDeployerDisclaimer";
import { OutcomeChartBinding } from "./outcome/OutcomeChartBinding";
import { OutcomeOrderTicketProvider } from "./outcome/OutcomeOrderTicketContext";
import { PerpsOrderTicketProvider } from "./PerpsOrderTicketContext";
import { OutcomeSlugResolution } from "./routing/OutcomeSlugResolution";
import { useTradeUrlSync } from "./routing/useTradeUrlSync";
import { SpotChartBinding } from "./spot/SpotChartBinding";
import { SpotOrderTicketProvider } from "./spot/SpotOrderTicketContext";
import { SpotRecentTradesView } from "./spot/SpotRecentTradesView";
import { buildCompactMarketSlot, buildTradeSlots } from "./tradeSlots";
import { useTradeSurfaceStatus } from "./tradeSurfaceStore";
import { InfoRateLimitBanner } from "./transport-health/InfoRateLimitBanner";

interface UnifiedTradeSurfaceProps {
  coin: string;
  kind: MarketKind;
}

/**
 * **终态**提示遮罩：盖在 ResponsiveTradeLayout 上而非取代它——取代就等于卸载图表容器，切 kind 必闪。
 *
 * 🔴 这里**没有 loading 分支**，而且不该再加回来。「market 还没解析出来」是过渡态不是终态，
 * 曾经的整页 logo 遮罩让用户连看两次 loading（文档级 BootFallback 一次、这里一次，实测窗口
 * ~1.17s）。现在各面板自己容忍 market 为 null、值渲 "—"，页面第一帧就成形。
 * 闸：`e2e/specs/trade-surface-no-loading-mask.spec.ts`。
 */
function TradeSurfaceGuard(): JSX.Element {
  // 变量名即 Trans 的占位符名（msgid 内 `{DEFAULT_PERP_COIN}`），改名会换 msgid。
  return (
    <div
      data-testid="trade-surface-guard"
      className="bg-background absolute inset-0 z-30 flex items-center justify-center"
    >
      <p className="text-muted-foreground text-body-lg p-6">
        <Trans>
          Default market <strong>{DEFAULT_PERP_COIN}-USDC</strong> not available in current
          universe.
        </Trans>
      </p>
    </div>
  );
}

export function UnifiedTradeSurface({ coin, kind }: UnifiedTradeSurfaceProps): JSX.Element {
  const selectTradeMarket = useTradeUrlSync(kind);

  const openDeposit = useOpenDeposit();
  const openInternalTransfer = useOpenInternalTransfer();
  const openWithdraw = useOpenWithdraw();
  const layoutMode = useTradeLayoutMode(kind);
  const isCompact = layoutMode === "compact";
  const layoutSide = useLayoutSide();
  const { layout: marketPanelLayout } = useEffectiveMarketPanelLayout();
  const status = useTradeSurfaceStatus(kind);
  // 零参包装：账户区 / compact chrome 的 onClick 不得把 MouseEvent 当划转方向
  // 写进 fundingDialogStore（SIGLA-1802）。带方向的入口（下单区 Transfer to Perps）另走显式传参。
  const openInternalTransferWithoutPreset = () => openInternalTransfer();
  const slots = buildTradeSlots(kind, {
    onDeposit: openDeposit,
    onInternalTransfer: openInternalTransferWithoutPreset,
    onSelectMarket: selectTradeMarket,
    onWithdraw: openWithdraw,
  });

  const surface = (
    <>
      {kind !== "outcome" && <TradeDocumentTitle coin={coin} kind={kind} />}
      <WorkspaceTemplate>
        <div
          className={cn(
            "relative flex min-h-0 flex-1 flex-col",
            // overflow-y-auto：图表+面板总高超视口时区域滚（对齐 HL main-page-scroller）；
            // compact 整页滚由 ResponsiveTradeLayout 内部负责，外层不再叠一层滚动。
            !isCompact && "overflow-y-auto",
          )}
        >
          <InfoRateLimitBanner />
          {kind === "perp" && <Hip3MarketBanner />}
          {kind === "perp" && <Hip3DeployerDisclaimer />}
          {kind === "perp" && <DelistedMarketBanner />}
          {kind === "perp" && <PerpChartBinding />}
          {kind === "spot" && <SpotChartBinding />}
          {kind === "outcome" && <OutcomeChartBinding />}
          {kind === "outcome" && <OutcomeSlugResolution />}
          {kind === "outcome" && <OutcomeDeployerDisclaimer />}

          <ResponsiveTradeLayout
            kind={kind}
            mode={layoutMode}
            isTradeFormOnRight={layoutSide === "right"}
            marketPanelLayout={marketPanelLayout}
            slots={{
              ...slots,
              chart: <TradeChartPanel kind={kind} showFundingTabs={!isCompact} />,
            }}
            compact={{
              header: (
                <CompactTradeHeader
                  kind={kind}
                  onDeposit={openDeposit}
                  onInternalTransfer={openInternalTransferWithoutPreset}
                  onWithdraw={openWithdraw}
                />
              ),
              market: buildCompactMarketSlot(kind),
              chat: () => <ActiveMarketChatTab kind={kind} />,
              funding: kind === "perp" ? <FundingChartPanel /> : undefined,
              trades:
                kind === "perp" ? (
                  <CompactPerpTrades />
                ) : kind === "spot" ? (
                  <SpotRecentTradesView />
                ) : undefined,
              orderBar:
                kind === "perp" ? (
                  <CompactPerpOrderBar
                    onDeposit={openDeposit}
                    onInternalTransfer={openInternalTransferWithoutPreset}
                    onWithdraw={openWithdraw}
                  />
                ) : undefined,
            }}
          />

          {/* outcome 解析不到不遮罩：OutcomeSlugResolution 直接回列表页（ADR-0162）。 */}
          {status === "empty" && kind !== "outcome" && <TradeSurfaceGuard />}
        </div>
      </WorkspaceTemplate>
    </>
  );
  return (
    <PerpsOrderTicketProvider active={kind === "perp"}>
      <SpotOrderTicketProvider active={kind === "spot"}>
        <OutcomeOrderTicketProvider active={kind === "outcome"}>
          {surface}
        </OutcomeOrderTicketProvider>
      </SpotOrderTicketProvider>
    </PerpsOrderTicketProvider>
  );
}
