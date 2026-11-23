import type { ChartToolbarAnchor } from "./types";

interface ContainerRect {
  readonly left: number;
  readonly top: number;
}

interface ButtonRect {
  readonly right: number;
  readonly bottom: number;
}

/** 把 TradingView iframe 内坐标换算成宿主 viewport 坐标。 */
export function resolveQuickOrderToolbarAnchor(
  container: ContainerRect,
  button: ButtonRect,
): ChartToolbarAnchor {
  return {
    left: container.left + button.right,
    top: container.top + button.bottom,
  };
}

/** PlusClick 的 clientY 已是 TradingView iframe viewport 内坐标。 */
export function resolveQuickOrderPointAnchorY(clientY: number): number {
  return clientY;
}
