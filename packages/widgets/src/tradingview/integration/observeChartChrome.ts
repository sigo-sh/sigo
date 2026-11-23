import type { ChartChromeState } from "../types";

export const DEFAULT_CHART_CHROME: ChartChromeState = {
  topInset: 38,
  leftInset: 52,
  hasOpenOverlay: false,
};

function chromeInset(
  element: Element | null | undefined,
  edge: "right" | "bottom",
  fallback: number,
): number {
  if (!element) return fallback;
  return element.checkVisibility({ checkVisibilityCSS: true })
    ? element.getBoundingClientRect()[edge]
    : 0;
}

function isVisible(element: Element): boolean {
  const rect = element.getBoundingClientRect();
  return (
    rect.width > 0 &&
    rect.height > 0 &&
    element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
  );
}

/** TV v27 的 DOM 适配集中在此；iframe 重载与迟到的 chrome 节点也沿同一订阅重绑。 */
export function observeChartChrome(
  container: HTMLElement,
  onChange: (state: ChartChromeState) => void,
): () => void {
  let iframe: HTMLIFrameElement | null = null;
  let documentObserver: MutationObserver | null = null;
  let lastState: ChartChromeState | null = null;
  const resizeObserver = new ResizeObserver(() => publish());

  const publish = (): void => {
    // Funding pane 隐藏时没有可测几何；保留上次安全区，避免污染用户位置。
    if (container.getBoundingClientRect().width === 0) return;
    const doc = iframe?.contentDocument;
    const topToolbar = doc?.querySelector(".layout__area--top");
    const drawingToolbar = doc?.querySelector("#drawing-toolbar");
    const overlapRoot = doc?.querySelector("#overlap-manager-root");
    const state: ChartChromeState = {
      topInset: chromeInset(topToolbar, "bottom", DEFAULT_CHART_CHROME.topInset),
      leftInset: chromeInset(drawingToolbar, "right", DEFAULT_CHART_CHROME.leftInset),
      hasOpenOverlay: [...(overlapRoot?.querySelectorAll("*") ?? [])].some(
        (element) =>
          isVisible(element) &&
          doc?.defaultView?.getComputedStyle(element).pointerEvents !== "none",
      ),
    };
    if (
      lastState?.topInset === state.topInset &&
      lastState.leftInset === state.leftInset &&
      lastState.hasOpenOverlay === state.hasOpenOverlay
    )
      return;
    lastState = state;
    onChange(state);
  };

  const bindDocument = (): void => {
    documentObserver?.disconnect();
    resizeObserver.disconnect();
    resizeObserver.observe(container);
    const doc = iframe?.contentDocument;
    if (doc?.documentElement) {
      const observeChrome = (): void => {
        // 节点可能比 onChartReady 晚到，或被 vendor 替换。
        for (const element of doc.querySelectorAll(".layout__area--top, #drawing-toolbar")) {
          resizeObserver.observe(element);
        }
        publish();
      };
      documentObserver = new MutationObserver(observeChrome);
      documentObserver.observe(doc.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["class", "style", "hidden", "aria-hidden"],
      });
      observeChrome();
    } else {
      publish();
    }
  };

  const bindIframe = (): void => {
    const next = container.querySelector("iframe");
    if (next === iframe) return;
    iframe?.removeEventListener("load", bindDocument);
    iframe = next;
    iframe?.addEventListener("load", bindDocument);
    bindDocument();
  };
  const containerObserver = new MutationObserver(bindIframe);
  containerObserver.observe(container, { childList: true, subtree: true });
  bindIframe();

  return () => {
    containerObserver.disconnect();
    documentObserver?.disconnect();
    resizeObserver.disconnect();
    iframe?.removeEventListener("load", bindDocument);
    onChange(DEFAULT_CHART_CHROME);
  };
}
