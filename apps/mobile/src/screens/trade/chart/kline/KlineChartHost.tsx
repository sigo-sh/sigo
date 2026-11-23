import type { RefObject } from "react";
import { Text, View } from "react-native";
import { WebView } from "react-native-webview";
import { useLingui } from "@lingui/react/macro";

import type { Candle, CandleFeed } from "@sigla/shared-kernel";

import { LoadingPanel, Spinner } from "../../../../ui";
import type { ChartType } from "./chartControls";
import type { ChartHostMessage } from "./chartHostProtocol";
import { isAllowedChartNavigation } from "./chartNavigationGuard";
import { useKlineChartHost } from "./useKlineChartHost";

// react-native-webview@14.0.1 的 index.d.ts 把泛型默认值从 13.x 的 `P = {}` 改成了 `P = undefined`，
// `WebViewProps & undefined` 归约成 never ⇒ 不显式给 P 时全部 props 类型报错。实例化回 13.x 的形状；
// ref 一侧同样写 `WebView<object>`。上游修回默认值后可删。
const ChartWebView = WebView<object>;

interface KlineChartHostProps {
  chart: {
    readonly coin: string;
    readonly szDecimals: number;
    readonly marketKind: "perp" | "spot";
    readonly locale: string;
    readonly resolution: string;
    readonly type: ChartType;
  };
  candleFeed: CandleFeed;
  isReadyToReveal: boolean;
  webviewRef: RefObject<WebView<object> | null>;
  onLoadEnd: () => void;
  onHostMessage: (message: ChartHostMessage) => void;
  onCandles: (candles: ReadonlyArray<Candle>) => void;
}

export function KlineChartHost({
  chart,
  candleFeed,
  isReadyToReveal,
  webviewRef,
  onLoadEnd,
  onHostMessage,
  onCandles,
}: KlineChartHostProps) {
  const { t } = useLingui();
  const { state, handleMessage, handleLoadError, replayTheme } = useKlineChartHost({
    coin: chart.coin,
    szDecimals: chart.szDecimals,
    marketKind: chart.marketKind,
    candleFeed,
    chartLocale: chart.locale,
    initialInterval: chart.resolution,
    initialChartType: chart.type,
    webviewRef,
    onHostMessage,
    onCandles,
  });

  if (state.status === "error") {
    return (
      <View className="flex-1 items-center justify-center px-6">
        <Text className="font-normal text-center text-body text-text-3">{t`Couldn’t load chart.`}</Text>
      </View>
    );
  }

  if (state.status === "preparing") {
    return <LoadingPanel fill />;
  }

  const document = state.document;

  return (
    <View className="flex-1">
      <ChartWebView
        ref={webviewRef}
        testID={`chart-webview-${chart.coin}`}
        source={{ uri: document.hostUri }}
        accessibilityLabel={`${t({ message: "Chart" })}: ${chart.coin}`}
        // 只放行本地 bundle 来源 + 导航闸（SIGLA-1398 包 K2）；file access 三项是本地 bundle 加载同目录资源所需，
        // 去掉 universal / file access 的可行性需上设备逐项验图表仍能渲染，本票未动。
        originWhitelist={["file://*", "about:*", "data:*", "blob:*"]}
        onShouldStartLoadWithRequest={(request) => isAllowedChartNavigation(request.url)}
        allowFileAccess
        allowFileAccessFromFileURLs
        allowUniversalAccessFromFileURLs
        allowingReadAccessToURL={document.dir}
        javaScriptEnabled
        domStorageEnabled
        scrollEnabled={false}
        onLoadEnd={() => {
          // 主题与 resolution/chartType 一样，都要在 document 加载完后补放一次（加载前注入是静默 no-op）。
          replayTheme();
          onLoadEnd();
        }}
        onError={(event) => {
          handleLoadError(event.nativeEvent.description);
        }}
        onMessage={(event) => {
          handleMessage(event.nativeEvent.data);
        }}
        style={{ backgroundColor: "transparent" }}
      />
      {(state.status === "loading" || !isReadyToReveal) && (
        <View className="absolute inset-0 items-center justify-center bg-background">
          <Spinner />
        </View>
      )}
    </View>
  );
}
