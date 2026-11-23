import { useEffect, useRef, useState, type RefObject } from "react";
import type { WebView } from "react-native-webview";
import { File } from "expo-file-system";

import type { Candle, CandleFeed } from "@sigla/shared-kernel";
import { useNumberFormat } from "@sigla/trade-settings";

import { useResolvedTheme } from "../../../../platform/theme/themeState";
import { useThemeColors } from "../../../../platform/theme/useThemeColors";
import type { ChartType } from "./chartControls";
import { buildChartHostHtml, buildChartThemeScript } from "./chartHost";
import { parseChartHostMessage, type ChartHostMessage } from "./chartHostProtocol";
import { ensureChartLibrary, writeDatafeedBundle } from "./chartLibrary";
import { NativeCandleBridge } from "./nativeCandleBridge";

export interface HostDocument {
  bridgeSession: string;
  hostUri: string;
  dir: string;
}

export type ChartHostState =
  | { status: "preparing" }
  | { status: "loading"; document: HostDocument }
  | { status: "ready"; document: HostDocument }
  | { status: "error"; error: string };

interface UseKlineChartHostOptions {
  coin: string;
  szDecimals: number;
  /** 市场类型：决定 datafeed 的价格精度规则（perp / spot）。 */
  marketKind: "perp" | "spot";
  /** 本屏市场所属 context 的 candle feed（perps / spot 各自 `.` 门取，宿主不自己选）。 */
  candleFeed: CandleFeed;
  chartLocale: string;
  initialInterval: string;
  initialChartType: ChartType;
  webviewRef: RefObject<WebView<object> | null>;
  onHostMessage: (message: ChartHostMessage) => void;
  /** 旁听转发给 WebView 的 candle（OHLC 读数行取值用，SIGLA-545）；引用必须稳定。 */
  onCandles: (candles: ReadonlyArray<Candle>) => void;
}

let nextHostGeneration = 0;

function allocateHostGeneration(): number {
  nextHostGeneration += 1;
  return nextHostGeneration;
}

function removeHostFile(hostFile: File | undefined): void {
  if (hostFile === undefined || !hostFile.exists) return;
  try {
    hostFile.delete();
  } catch (error) {
    console.warn("[Kline] Failed to remove obsolete host document", error);
  }
}

export function useKlineChartHost({
  coin,
  szDecimals,
  marketKind,
  candleFeed,
  chartLocale,
  initialInterval,
  initialChartType,
  webviewRef,
  onHostMessage,
  onCandles,
}: UseKlineChartHostOptions) {
  const theme = useResolvedTheme();
  const colors = useThemeColors();
  // 数字格式档写进 host document（价格轴 formatter 构造期选项），同 locale：切档即重建宿主。
  const numberFormat = useNumberFormat();
  const [state, setState] = useState<ChartHostState>({ status: "preparing" });
  const [hostInterval] = useState(initialInterval);
  const [hostChartType] = useState(initialChartType);
  // 与 interval / chartType 同一手法：只把**首帧**主题写进 host document。后续换主题走下面的
  // in-place 注入，绝不进 host 重建 effect 的依赖——重建会换掉 bridgeSession 并让 candle feed 重开。
  const [hostTheme] = useState(theme);
  const [hostPalette] = useState(colors);
  const [candleBridge] = useState(() => new NativeCandleBridge(candleFeed));

  useEffect(
    () =>
      candleBridge.attach((script) => {
        webviewRef.current?.injectJavaScript(script);
      }),
    [candleBridge, webviewRef],
  );

  useEffect(() => candleBridge.observeCandles(onCandles), [candleBridge, onCandles]);

  useEffect(() => {
    let cancelled = false;
    let hostFile: File | undefined;
    const hostGeneration = allocateHostGeneration();
    const bridgeSession = `${coin}:${chartLocale}:${hostGeneration}`;
    candleBridge.startSession(bridgeSession);

    void (async () => {
      try {
        const base = await ensureChartLibrary();
        await writeDatafeedBundle(base);
        const html = buildChartHostHtml({
          coin,
          szDecimals,
          marketKind,
          bridgeSession,
          interval: hostInterval,
          initialChartType: hostChartType,
          theme: hostTheme,
          pageBg: hostPalette.background,
          grid: hostPalette.chartGrid,
          axisText: hostPalette.chartAxisText,
          candleUp: hostPalette.longFill,
          candleDown: hostPalette.shortFill,
          locale: chartLocale,
          numberFormat,
        });
        const file = new File(base, `host-${chartLocale}-${hostGeneration}.html`);
        // SDK 58 起 `write()` 异步：必须等落盘完成再把 hostUri 交给 WebView，否则可能加载到空文件。
        // 写完才登记给 cleanup，免得卸载时的删除与在途写赛跑；写完发现已卸载由下面那条删掉。
        await file.write(html);
        hostFile = file;
        if (cancelled) {
          removeHostFile(hostFile);
          return;
        }
        setState({
          status: "loading",
          document: { bridgeSession, hostUri: hostFile.uri, dir: base.uri },
        });
      } catch (error) {
        if (!cancelled) setState({ status: "error", error: String(error) });
      }
    })();

    return () => {
      cancelled = true;
      candleBridge.endSession(bridgeSession);
      removeHostFile(hostFile);
    };
  }, [
    candleBridge,
    chartLocale,
    coin,
    hostChartType,
    hostInterval,
    hostPalette,
    hostTheme,
    marketKind,
    numberFormat,
    szDecimals,
  ]);

  const themeScript = buildChartThemeScript({
    theme,
    pageBg: colors.background,
    grid: colors.chartGrid,
    axisText: colors.chartAxisText,
    candleUp: colors.longFill,
    candleDown: colors.shortFill,
  });
  // 最新一份主题脚本——供 onLoadEnd 补放（见下）。ref 而非闭包，保证补放的是**当前**主题。
  // ⚠️ 只准在 effect 里写它（渲染期写 ref 撞 `react-hooks/refs`）。
  const themeScriptRef = useRef(themeScript);

  // 主题切换 → 在**现有 chart session 内**换 TradingView 主题 + 重打 token override。
  // 首帧也会跑一次，但 host document 本就带同一份主题，等于幂等 no-op（widget 未 ready 时脚本自排队）。
  useEffect(() => {
    themeScriptRef.current = themeScript;
    webviewRef.current?.injectJavaScript(themeScript);
  }, [themeScript, webviewRef]);

  /**
   * WebView document 尚未加载完时 `injectJavaScript` 是静默 no-op —— 与 resolution / chartType 同一个坑，
   * 那两者靠 `useKlineChartRuntimeBridge` 的 onLoadEnd 重放兜底，主题也必须进同一道兜底，
   * 否则「开图那一秒内切主题」会让图表卡在旧主题直到组件重挂。
   */
  const replayTheme = () => {
    webviewRef.current?.injectJavaScript(themeScriptRef.current);
  };

  const handleMessage = (data: string) => {
    candleBridge.handleMessage(data);
    const message = parseChartHostMessage(data);
    if (state.status !== "loading" && state.status !== "ready") return;
    if (message?.session !== state.document.bridgeSession) return;
    onHostMessage(message);
    if (message.type === "chart-ready") {
      setState({ status: "ready", document: state.document });
      return;
    }
    if (message.type === "host-error") {
      console.warn("[Kline]", data);
      if (state.status === "loading") {
        candleBridge.endSession(state.document.bridgeSession);
        setState({ status: "error", error: message.error });
      }
    }
  };

  const handleLoadError = (description: string) => {
    if (state.status === "loading" || state.status === "ready") {
      candleBridge.endSession(state.document.bridgeSession);
    }
    setState({ status: "error", error: description });
  };

  return { state, handleMessage, handleLoadError, replayTheme };
}
