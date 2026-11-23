import { useEffect, useRef, type RefObject } from "react";
import type { WebView } from "react-native-webview";

import {
  buildChartReplayScripts,
  buildChartTypeScript,
  buildResolutionScript,
  type ChartType,
} from "../chartControls";
import type { useChartStudyController } from "../useChartStudyController";

export function useKlineChartRuntimeBridge(
  webviewRef: RefObject<WebView<object> | null>,
  studyController: ReturnType<typeof useChartStudyController>,
  resolution: string,
  chartType: ChartType,
) {
  const replayStateRef = useRef({ resolution, chartType });

  useEffect(
    () =>
      studyController.connect((script) => {
        webviewRef.current?.injectJavaScript(script);
      }),
    [studyController, webviewRef],
  );

  useEffect(() => {
    replayStateRef.current.resolution = resolution;
    webviewRef.current?.injectJavaScript(buildResolutionScript(resolution));
  }, [resolution, webviewRef]);

  useEffect(() => {
    replayStateRef.current.chartType = chartType;
    webviewRef.current?.injectJavaScript(buildChartTypeScript(chartType));
  }, [chartType, webviewRef]);

  return () => {
    const webview = webviewRef.current;
    if (!webview) return;
    for (const script of buildChartReplayScripts(replayStateRef.current)) {
      webview.injectJavaScript(script);
    }
  };
}
