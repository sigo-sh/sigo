import {
  TV_SUPPORTED_RESOLUTIONS,
  type TradingViewResolution,
} from "@sigla/charting-library/datafeed";

import { kvStore } from "../../../../../platform/storage/kvStore";
import { CHART_TYPES, DEFAULT_CHART_TYPE, type ChartType } from "../chartControls";
import { DEFAULT_STUDY_NAMES } from "../chartStudyCatalog";
import { DEFAULT_INTERVAL } from "../intervals";

// v2：默认指标从 [] 改为常驻 VOLUME 副图（照稿），旧档按版本不匹配回落默认即可，无需迁移函数。
const CHART_PREFERENCES_STORAGE_VERSION = 2;
export const CHART_PREFERENCES_STORAGE_KEY = "sigla:mobile:chart-preferences:v1";

export interface MobileChartPreferences {
  readonly resolution: TradingViewResolution;
  readonly chartType: ChartType;
  readonly indicatorIds: ReadonlyArray<string>;
}

export const DEFAULT_CHART_PREFERENCES: MobileChartPreferences = {
  resolution: DEFAULT_INTERVAL,
  chartType: DEFAULT_CHART_TYPE,
  indicatorIds: DEFAULT_STUDY_NAMES,
};

export interface MobileChartPreferencesStringStorage {
  readonly getItem: (key: string) => Promise<string | null>;
  readonly setItem: (key: string, value: string) => Promise<void>;
}

export interface MobileChartPreferencesStorage {
  readonly load: () => Promise<MobileChartPreferences>;
  readonly save: (preferences: MobileChartPreferences) => Promise<boolean>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isTradingViewResolution(value: unknown): value is TradingViewResolution {
  return typeof value === "string" && TV_SUPPORTED_RESOLUTIONS.some((item) => item === value);
}

function parseResolution(value: unknown): TradingViewResolution {
  return isTradingViewResolution(value) ? value : DEFAULT_INTERVAL;
}

function parseChartType(value: unknown): ChartType {
  const descriptor = CHART_TYPES.find((item) => item.type === value);
  return descriptor?.type ?? DEFAULT_CHART_TYPE;
}

function parseIndicatorIds(value: unknown): ReadonlyArray<string> {
  if (!Array.isArray(value)) return [];
  return [
    ...new Set(value.filter((item): item is string => typeof item === "string" && item.length > 0)),
  ];
}

export function parseMobileChartPreferences(raw: string): MobileChartPreferences {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return DEFAULT_CHART_PREFERENCES;
  }
  if (!isRecord(value) || value.version !== CHART_PREFERENCES_STORAGE_VERSION) {
    return DEFAULT_CHART_PREFERENCES;
  }
  return {
    resolution: parseResolution(value.resolution),
    chartType: parseChartType(value.chartType),
    indicatorIds: parseIndicatorIds(value.indicatorIds),
  };
}

export function createMobileChartPreferencesStorage(
  backend: MobileChartPreferencesStringStorage = kvStore,
): MobileChartPreferencesStorage {
  return {
    async load() {
      try {
        const raw = await backend.getItem(CHART_PREFERENCES_STORAGE_KEY);
        return raw === null ? DEFAULT_CHART_PREFERENCES : parseMobileChartPreferences(raw);
      } catch (error) {
        console.warn("[Kline preferences] Local storage read failed", error);
        return DEFAULT_CHART_PREFERENCES;
      }
    },
    async save(preferences) {
      try {
        await backend.setItem(
          CHART_PREFERENCES_STORAGE_KEY,
          JSON.stringify({ version: CHART_PREFERENCES_STORAGE_VERSION, ...preferences }),
        );
        return true;
      } catch (error) {
        console.warn("[Kline preferences] Local storage write failed", error);
        return false;
      }
    },
  };
}

export const mobileChartPreferencesStorage = createMobileChartPreferencesStorage();
