import type { TradingViewResolution } from "@sigla/charting-library/datafeed";

import type { ChartType } from "../chartControls";
import {
  DEFAULT_CHART_PREFERENCES,
  mobileChartPreferencesStorage,
  type MobileChartPreferences,
  type MobileChartPreferencesStorage,
} from "./mobileChartPreferences";

export interface ChartPreferencesState {
  readonly isHydrated: boolean;
  readonly preferences: MobileChartPreferences;
}

export interface ChartPreferencesController {
  readonly getSnapshot: () => ChartPreferencesState;
  readonly subscribe: (listener: () => void) => () => void;
  readonly hydrate: () => Promise<void>;
  readonly setResolution: (resolution: TradingViewResolution) => void;
  readonly setChartType: (chartType: ChartType) => void;
  readonly setIndicatorIds: (indicatorIds: ReadonlyArray<string>) => void;
  readonly flush: () => Promise<void>;
}

function areEqualIds(left: ReadonlyArray<string>, right: ReadonlyArray<string>): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

export function createChartPreferencesController(
  storage: MobileChartPreferencesStorage = mobileChartPreferencesStorage,
): ChartPreferencesController {
  let state: ChartPreferencesState = {
    isHydrated: false,
    preferences: DEFAULT_CHART_PREFERENCES,
  };
  let hydration: Promise<void> | undefined;
  let saveQueue = Promise.resolve();
  const listeners = new Set<() => void>();

  const publish = (preferences: MobileChartPreferences, isHydrated = true) => {
    state = { isHydrated, preferences };
    for (const listener of listeners) listener();
  };

  const persist = (preferences: MobileChartPreferences) => {
    saveQueue = saveQueue.then(async () => {
      await storage.save(preferences);
    });
  };

  const update = (preferences: MobileChartPreferences) => {
    if (!state.isHydrated) return;
    publish(preferences);
    persist(preferences);
  };

  return {
    getSnapshot: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    hydrate: () => {
      hydration ??= storage.load().then((preferences) => publish(preferences));
      return hydration;
    },
    setResolution: (resolution) => {
      if (resolution === state.preferences.resolution) return;
      update({ ...state.preferences, resolution });
    },
    setChartType: (chartType) => {
      if (chartType === state.preferences.chartType) return;
      update({ ...state.preferences, chartType });
    },
    setIndicatorIds: (indicatorIds) => {
      if (areEqualIds(indicatorIds, state.preferences.indicatorIds)) return;
      update({ ...state.preferences, indicatorIds: [...indicatorIds] });
    },
    flush: () => saveQueue,
  };
}
