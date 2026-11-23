import { kvStore } from "../../../../../platform/storage/kvStore";
import {
  isChartDrawingMarketIdentity,
  isSerializedChartDrawings,
  type ChartDrawingMarketIdentity,
  type SerializedChartDrawings,
} from "./chartDrawingState";

const DRAWING_STORAGE_VERSION = 1;
const DRAWING_STORAGE_PREFIX = "sigla:mobile:chart-drawings:v1";
const EMPTY_DRAWINGS: SerializedChartDrawings = { sources: [], groups: [] };

interface PersistedChartDrawings {
  readonly version: typeof DRAWING_STORAGE_VERSION;
  readonly market: ChartDrawingMarketIdentity;
  readonly drawings: SerializedChartDrawings;
}

function persistedPayload(
  market: ChartDrawingMarketIdentity,
  drawings: SerializedChartDrawings,
): PersistedChartDrawings {
  return { version: DRAWING_STORAGE_VERSION, market, drawings };
}

export interface MobileDrawingStringStorage {
  readonly getItem: (key: string) => Promise<string | null>;
  readonly setItem: (key: string, value: string) => Promise<void>;
}

export interface MobileChartDrawingStorage {
  readonly load: (
    market: ChartDrawingMarketIdentity,
  ) => Promise<SerializedChartDrawings | undefined>;
  readonly save: (
    market: ChartDrawingMarketIdentity,
    drawings: SerializedChartDrawings,
  ) => Promise<boolean>;
  readonly clear: (market: ChartDrawingMarketIdentity) => Promise<boolean>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isSameMarket(
  left: ChartDrawingMarketIdentity,
  right: ChartDrawingMarketIdentity,
): boolean {
  return (
    left.network === right.network &&
    left.kind === right.kind &&
    left.identifier === right.identifier
  );
}

function parsePersistedDrawings(
  raw: string,
  expectedMarket: ChartDrawingMarketIdentity,
): SerializedChartDrawings | undefined {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (
    !isRecord(value) ||
    value.version !== DRAWING_STORAGE_VERSION ||
    !isChartDrawingMarketIdentity(value.market) ||
    !isSameMarket(value.market, expectedMarket) ||
    !isSerializedChartDrawings(value.drawings)
  ) {
    return undefined;
  }
  return value.drawings;
}

export function chartDrawingStorageKey(market: ChartDrawingMarketIdentity): string {
  return [
    DRAWING_STORAGE_PREFIX,
    encodeURIComponent(market.network),
    encodeURIComponent(market.kind),
    encodeURIComponent(market.identifier),
  ].join(":");
}

export function createMobileChartDrawingStorage(
  backend: MobileDrawingStringStorage = kvStore,
): MobileChartDrawingStorage {
  return {
    async load(market) {
      try {
        const raw = await backend.getItem(chartDrawingStorageKey(market));
        return raw === null ? undefined : parsePersistedDrawings(raw, market);
      } catch (error) {
        console.warn("[Kline drawings] Local storage read failed", error);
        return undefined;
      }
    },
    async save(market, drawings) {
      try {
        await backend.setItem(
          chartDrawingStorageKey(market),
          JSON.stringify(persistedPayload(market, drawings)),
        );
        return true;
      } catch (error) {
        console.warn("[Kline drawings] Local storage write failed", error);
        return false;
      }
    },
    async clear(market) {
      try {
        await backend.setItem(
          chartDrawingStorageKey(market),
          JSON.stringify(persistedPayload(market, EMPTY_DRAWINGS)),
        );
        return true;
      } catch (error) {
        console.warn("[Kline drawings] Local storage clear failed", error);
        return false;
      }
    },
  };
}

export const mobileChartDrawingStorage = createMobileChartDrawingStorage();
