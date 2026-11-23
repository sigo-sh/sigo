import { useEffect, useRef, useState, type RefObject } from "react";
import type { WebView } from "react-native-webview";

import { createChartDrawingController } from "./chartDrawingController";
import type { ChartDrawingMarketIdentity } from "./chartDrawingState";
import { mobileChartDrawingStorage } from "./mobileChartDrawingStorage";

export function useChartDrawingController(
  webviewRef: RefObject<WebView<object> | null>,
  market: ChartDrawingMarketIdentity,
) {
  const lastAttachedWebviewRef = useRef<WebView<object>>(null);
  const [injectCurrentWebview] = useState(() => (script: string): boolean => {
    const currentWebview = webviewRef.current;
    if (currentWebview !== null) lastAttachedWebviewRef.current = currentWebview;
    const targetWebview = currentWebview ?? lastAttachedWebviewRef.current;
    if (targetWebview === null) return false;
    targetWebview.injectJavaScript(script);
    return true;
  });
  const [controller] = useState(() =>
    createChartDrawingController({
      market,
      storage: mobileChartDrawingStorage,
      initialTransport: injectCurrentWebview,
    }),
  );

  useEffect(() => controller.connect(injectCurrentWebview), [controller, injectCurrentWebview]);
  useEffect(
    () => () => {
      lastAttachedWebviewRef.current = null;
    },
    [],
  );

  return controller;
}
