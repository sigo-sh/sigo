import { useState, type JSX } from "react";
import { Trans } from "@lingui/react/macro";

import type { MarketKind } from "@sigla/shared-kernel";
import { FlatTabsList } from "@sigla/uikit/ui/flat";
import { Tabs, TabsTrigger } from "@sigla/uikit/ui/tabs";

import { useCanShowTradeChart } from "../tradeSurfaceStore";
import { FundingChartPanel } from "./FundingChartPanel";
import { TradeChartHost } from "./TradeChartHost";

type ChartPanelTab = "chart" | "funding";

interface TradeChartPanelProps {
  kind: MarketKind;
  showFundingTabs?: boolean;
}

export function TradeChartPanel({
  kind,
  showFundingTabs = true,
}: TradeChartPanelProps): JSX.Element {
  const [activeTab, setActiveTab] = useState<ChartPanelTab>("chart");
  const isPerp = kind === "perp";
  const canShowChart = useCanShowTradeChart(kind);
  const canShowFunding = isPerp && showFundingTabs;
  const isFundingVisible = canShowFunding && activeTab === "funding";

  return (
    <div className="bg-card relative flex h-full min-h-0 flex-col">
      {canShowFunding && (
        // 稿：外层留 16px 左右内距，底边线跟着 TabsList 一起缩进，不通栏。
        <div className="shrink-0 px-4">
          <Tabs
            value={activeTab}
            onValueChange={(value) => setActiveTab(value as ChartPanelTab)}
            className="gap-0"
          >
            <FlatTabsList variant="trade" className="h-10">
              <TabsTrigger value="chart">
                <Trans>Chart</Trans>
              </TabsTrigger>
              <TabsTrigger value="funding" data-testid="chart-funding-tab">
                <Trans>Funding</Trans>
              </TabsTrigger>
            </FlatTabsList>
          </Tabs>
        </div>
      )}

      <div data-chart-pane hidden={isFundingVisible} className="min-h-0 flex-1">
        {canShowChart && <TradeChartHost />}
      </div>
      {canShowChart && isFundingVisible && (
        <div data-testid="funding-chart-panel" className="min-h-0 flex-1">
          <FundingChartPanel />
        </div>
      )}
    </div>
  );
}
