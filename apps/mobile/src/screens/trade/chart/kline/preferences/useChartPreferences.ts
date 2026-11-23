import { useEffect, useState, useSyncExternalStore } from "react";

import {
  createChartPreferencesController,
  type ChartPreferencesController,
} from "./chartPreferencesController";

type UseChartPreferencesResult = readonly [
  ReturnType<ChartPreferencesController["getSnapshot"]>,
  ChartPreferencesController,
];

export function useChartPreferences(): UseChartPreferencesResult {
  const [controller] = useState(createChartPreferencesController);
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot,
  );

  useEffect(() => {
    void controller.hydrate();
  }, [controller]);

  return [state, controller];
}
