import type { IChartingLibraryWidget } from "@sigla/charting-library";

import type { ChartHorizontalLineRequest } from "../types";

export function drawHorizontalLine(
  widget: IChartingLibraryWidget,
  request: ChartHorizontalLineRequest,
): void {
  // TradingView Drawing API 只接收 number；此转换仅用于展示，不进入金融计算或写路径。
  const vendorPrice = Number(request.price);
  if (!Number.isFinite(vendorPrice) || vendorPrice <= 0) return;
  widget.activeChart().createShape(
    { time: request.time, price: vendorPrice },
    {
      shape: "horizontal_line",
      lock: false,
      disableSelection: false,
      // 壳发起的快捷下单辅助线是瞬时 UI，不属于用户画线状态。
      disableSave: true,
    },
  );
}
