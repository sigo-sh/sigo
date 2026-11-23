import { useSyncExternalStore } from "react";

import type { ChartDrawingController } from "./chartDrawingController";

export function useChartDrawingState(controller: ChartDrawingController) {
  return useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
}
