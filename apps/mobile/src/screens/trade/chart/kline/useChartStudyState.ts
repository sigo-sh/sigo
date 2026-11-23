import { useSyncExternalStore } from "react";

import type { ChartStudyController } from "./chartStudyController";

export function useChartStudyState(controller: ChartStudyController) {
  return useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
}
