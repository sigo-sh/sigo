// K 线图表：WebView 承载 TradingView，从沙箱 file:// 加载本地 assets；candle 经 RN bridge
// 消费 composition root 的共享 HL realtime，不在 WebView 内另开连接。
// M2：原生周期 tab in-place 驱动 resolution（不重载）+ 蜡烛涨跌色跟 App。指标目录与 entity 状态走 runtime bridge。
// 纵向次序照 mockup screen-chart.jsx：**周期条 → OHLC 读数 → 图表 → 指标图例 → 拖拽提示**。
// 稿在周期条右端只有一枚 sliders 图标；我方比稿多出的图表类型 / 指标目录 / 绘图工具三样
// 全部收进它打开的「图表设置」sheet（见 ChartSettingsSheet），图表上下不留额外控件带。
// file:// 子资源加载依赖下面 4 个 prop（见 FINDINGS）。
import { useRef, useState } from "react";
import { Text, View } from "react-native";
import type { WebView } from "react-native-webview";
import { Trans, useLingui } from "@lingui/react/macro";

import {
  isTradingViewResolution,
  tvResolutionToHlInterval,
  type TradingViewResolution,
} from "@sigla/charting-library/datafeed";
import { toTradingViewLocale } from "@sigla/i18n-locales";
import type { CandleFeed, CandleInterval } from "@sigla/shared-kernel";

import { platformRuntime } from "../../../../boot/platformRuntime";
import { useMobileLocaleStore } from "../../../../platform/i18n/localeStore";
import { IconButton, Sheet, useSheet } from "../../../../ui";
import type { ChartMarketView } from "../chartMarket";
import type { ChartType } from "./chartControls";
import { ChartSettingsSheet } from "./ChartSettingsSheet";
import type { ChartDrawingMarketIdentity } from "./drawing-bridge/chartDrawingState";
import { useChartDrawingController } from "./drawing-bridge/useChartDrawingController";
import { IndicatorToolbar } from "./IndicatorToolbar";
import { IntervalTabs } from "./interval-tabs/IntervalTabs";
import { KLINE_INTERVALS } from "./intervals";
import { KlineChartHost } from "./KlineChartHost";
import { ChartOhlcReadout } from "./ohlc-readout/ChartOhlcReadout";
import type { ChartPreferencesController } from "./preferences/chartPreferencesController";
import type { MobileChartPreferences } from "./preferences/mobileChartPreferences";
import { useChartPreferences } from "./preferences/useChartPreferences";
import { createChartReadoutController } from "./runtime-bridge/chartReadoutController";
import { useChartReadoutState } from "./runtime-bridge/useChartReadoutState";
import { useKlineChartRuntimeBridge } from "./runtime-bridge/useKlineChartRuntimeBridge";
import { useChartStudyController } from "./useChartStudyController";
import { useChartStudyState } from "./useChartStudyState";

/** TV resolution → HL interval；未知值不抛错（读数行只是少一格，不该崩图表）。 */
function toCandleInterval(resolution: string): CandleInterval | undefined {
  return isTradingViewResolution(resolution) ? tvResolutionToHlInterval(resolution) : undefined;
}

function intervalDisplay(resolution: string): string {
  return KLINE_INTERVALS.find((interval) => interval.res === resolution)?.display ?? resolution;
}

interface KlineChartRuntimeProps {
  readonly market: ChartMarketView;
  readonly candleFeed: CandleFeed;
  readonly chart: {
    readonly coin: string;
    readonly szDecimals: number;
    readonly marketKind: ChartMarketView["kind"];
    readonly locale: string;
    readonly resolution: TradingViewResolution;
    readonly type: ChartType;
  };
  readonly drawingMarket: ChartDrawingMarketIdentity;
  readonly studyController: ReturnType<typeof useChartStudyController>;
  readonly preferencesController: ChartPreferencesController;
}

function KlineChartRuntime({
  market,
  candleFeed,
  chart,
  drawingMarket,
  studyController,
  preferencesController,
}: KlineChartRuntimeProps) {
  const { t } = useLingui();
  const webviewRef = useRef<WebView<object>>(null);
  const drawingController = useChartDrawingController(webviewRef, drawingMarket);
  const studyState = useChartStudyState(studyController);
  const [readoutController] = useState(createChartReadoutController);
  // 先于 resolution 注入同步周期：切周期先清掉上一周期的缓存，新一批 bar 才回得来。
  const readoutState = useChartReadoutState(readoutController, toCandleInterval(chart.resolution));
  const replayState = useKlineChartRuntimeBridge(
    webviewRef,
    studyController,
    chart.resolution,
    chart.type,
  );
  const isReadyToReveal = studyState.isReady && !studyState.isRestoring;
  const interval = intervalDisplay(chart.resolution);
  // 图表设置 sheet 由图表自持（ADR-0233）：body 直接拿得到本图的 study / drawing controller。
  const settingsSheet = useSheet();

  return (
    <>
      <View className="mx-gutter mt-3 flex-row items-center gap-2">
        <IntervalTabs value={chart.resolution} onChange={preferencesController.setResolution} />
        <IconButton
          name="options-outline"
          size={30}
          testID="chart-settings-trigger"
          accessibilityLabel={t`Chart settings`}
          onPress={() => void settingsSheet.present()}
        />
      </View>
      <Sheet controller={settingsSheet} testID="chart-settings-native-sheet">
        <ChartSettingsSheet
          chartType={chart.type}
          onChartType={preferencesController.setChartType}
          studyController={studyController}
          drawingController={drawingController}
          onClose={() => settingsSheet.confirm()}
        />
      </Sheet>
      <ChartOhlcReadout market={market} candle={readoutState.candle} />
      <View className="mx-1.5 h-[340px] overflow-hidden rounded-card bg-background">
        <KlineChartHost
          chart={chart}
          candleFeed={candleFeed}
          isReadyToReveal={isReadyToReveal}
          webviewRef={webviewRef}
          onLoadEnd={replayState}
          onCandles={readoutController.recordCandles}
          onHostMessage={(message) => {
            readoutController.handleHostMessage(message);
            studyController.handleHostMessage(message);
            const studyState = studyController.getSnapshot();
            if (studyState.isReady && Object.keys(studyState.pending).length === 0) {
              preferencesController.setIndicatorIds(Object.keys(studyState.entities));
            }
            drawingController.handleHostMessage(message);
          }}
        />
      </View>
      <View
        testID="chart-indicators-restore-gate"
        accessibilityElementsHidden={!isReadyToReveal}
        importantForAccessibility={isReadyToReveal ? "auto" : "no-hide-descendants"}
        pointerEvents={isReadyToReveal ? "auto" : "none"}
        className={isReadyToReveal ? undefined : "opacity-0"}
      >
        <IndicatorToolbar controller={studyController} />
      </View>
      {/* 稿的拖拽提示行，紧跟指标图例。整句进一条 msgid：分隔符与周期在 JSX 里拼会让译者
          无法调序（docs/localization/README.md 文案规则 6）。 */}
      <Text testID="chart-scrub-hint" className="mx-gutter mt-1 text-label text-text-3">
        <Trans>Drag chart to inspect · {interval}</Trans>
      </Text>
    </>
  );
}

interface HydratedKlineChartProps {
  readonly market: ChartMarketView;
  readonly candleFeed: CandleFeed;
  readonly preferences: MobileChartPreferences;
  readonly preferencesController: ChartPreferencesController;
}

function HydratedKlineChart({
  market,
  candleFeed,
  preferences,
  preferencesController,
}: HydratedKlineChartProps) {
  const { hlCoin, szDecimals, kind } = market;
  const appLocale = useMobileLocaleStore((localeState) => localeState.locale);
  const chartLocale = toTradingViewLocale(appLocale);
  const identity = JSON.stringify([hlCoin, szDecimals, chartLocale]);
  const drawingMarket: ChartDrawingMarketIdentity = {
    network: platformRuntime.network.getCurrentNetwork(),
    kind,
    identifier: hlCoin,
  };
  const drawingIdentity = JSON.stringify([
    drawingMarket.network,
    drawingMarket.kind,
    drawingMarket.identifier,
  ]);
  const studyController = useChartStudyController(preferences.indicatorIds);

  return (
    <View>
      <KlineChartRuntime
        key={`${identity}:${drawingIdentity}`}
        market={market}
        candleFeed={candleFeed}
        chart={{
          coin: hlCoin,
          szDecimals,
          marketKind: kind,
          locale: chartLocale,
          resolution: preferences.resolution,
          type: preferences.chartType,
        }}
        drawingMarket={drawingMarket}
        studyController={studyController}
        preferencesController={preferencesController}
      />
    </View>
  );
}

export function KlineChart({
  market,
  candleFeed,
}: {
  readonly market: ChartMarketView;
  readonly candleFeed: CandleFeed;
}) {
  const [preferencesState, preferencesController] = useChartPreferences();
  if (!preferencesState.isHydrated) return null;
  return (
    <HydratedKlineChart
      market={market}
      candleFeed={candleFeed}
      preferences={preferencesState.preferences}
      preferencesController={preferencesController}
    />
  );
}
