import type {
  ChartActionId,
  CrossHairMovedEventParams,
  IChartingLibraryWidget,
  PlusClickParams,
} from "@sigla/charting-library";

import {
  resolveQuickOrderPointAnchorY,
  resolveQuickOrderToolbarAnchor,
} from "../quickOrderToolbar";
import type { ChartQuickOrderPoint, ChartToolbarAnchor } from "../types";

const TOGGLE_QUICK_ORDER_PLUS =
  "Chart.PriceScale.ToggleAddOrderPlusButtonVisibility" as ChartActionId;
const QUICK_ORDER_SETTINGS_ICON_URL = new URL("../assets/quick-order-settings.svg", import.meta.url)
  .href;

export interface QuickOrderChartBridge {
  readonly setPlusEnabled: (enabled: boolean) => void;
  readonly dispose: () => void;
}

export function installQuickOrderChartBridge(
  widget: IChartingLibraryWidget,
  plusEnabled: boolean,
  onPoint: (point: ChartQuickOrderPoint) => void,
): QuickOrderChartBridge {
  let latestCrosshairTime = 0;
  let plusVisible = true;
  const chart = widget.activeChart();
  const crosshairSubscription = chart.crossHairMoved();
  const handleCrosshair = (params: CrossHairMovedEventParams): void => {
    latestCrosshairTime = params.time;
  };
  const handlePlusClick = (params: PlusClickParams): void => {
    onPoint({
      rawPrice: params.price,
      time: latestCrosshairTime || Math.floor(Date.now() / 1000),
      anchorY: resolveQuickOrderPointAnchorY(params.clientY),
    });
  };

  crosshairSubscription.subscribe(null, handleCrosshair);
  widget.subscribe("onPlusClick", handlePlusClick);

  const setPlusEnabled = (enabled: boolean): void => {
    if (plusVisible === enabled) return;
    chart.executeActionById(TOGGLE_QUICK_ORDER_PLUS);
    plusVisible = enabled;
  };
  setPlusEnabled(plusEnabled);

  return {
    setPlusEnabled,
    dispose: () => {
      crosshairSubscription.unsubscribe(null, handleCrosshair);
      widget.unsubscribe("onPlusClick", handlePlusClick);
    },
  };
}

export function installQuickOrderSettingsButton(
  widget: IChartingLibraryWidget,
  container: HTMLElement,
  title: string,
  onOpen: (anchor: ChartToolbarAnchor) => void,
): () => void {
  const button = widget.createButton({ align: "left", useTradingViewStyle: false });
  button.style.cursor = "pointer";
  button.setAttribute("title", title);
  button.setAttribute("aria-label", title);
  button.setAttribute("data-name", "quick-order-settings");
  button.setAttribute("role", "button");
  button.tabIndex = 0;

  const iconButton = button.ownerDocument.createElement("div");
  iconButton.dataset["role"] = "button";
  Object.assign(iconButton.style, {
    alignItems: "center",
    display: "flex",
    height: "28px",
    justifyContent: "center",
    width: "28px",
  });
  const icon = button.ownerDocument.createElement("img");
  icon.src = QUICK_ORDER_SETTINGS_ICON_URL;
  icon.alt = "";
  icon.setAttribute("aria-hidden", "true");
  Object.assign(icon.style, { display: "block", height: "16px", width: "16px" });
  iconButton.append(icon);
  button.replaceChildren(iconButton);

  const handleClick = (): void => {
    onOpen(
      resolveQuickOrderToolbarAnchor(
        container.getBoundingClientRect(),
        button.getBoundingClientRect(),
      ),
    );
  };
  const handleKeydown = (event: KeyboardEvent): void => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    handleClick();
  };
  button.addEventListener("click", handleClick);
  button.addEventListener("keydown", handleKeydown);

  // 卸载要连按钮 DOM 一起摘掉：本按钮按「当前 kind 有没有快捷下单」动态装/卸
  // （ADR-0085 D7），只摘监听会在工具栏上留一个点不动的空齿轮。
  return () => {
    button.removeEventListener("click", handleClick);
    button.removeEventListener("keydown", handleKeydown);
    button.remove();
  };
}
