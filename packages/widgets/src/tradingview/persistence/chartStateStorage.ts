import type {
  EntityId,
  LineToolsAndGroupsState,
  LineToolsGroupState,
  LineToolState,
} from "@sigla/charting-library";

const LAYOUT_STORAGE_KEY = "sigla.chart.layout.v1";
const DRAWINGS_STORAGE_KEY_PREFIX = "sigla.chart.drawings.v1.";
const STORAGE_VERSION = 1;

interface PersistedLayout {
  readonly version: typeof STORAGE_VERSION;
  readonly state: object;
}

interface PersistedDrawings {
  readonly version: typeof STORAGE_VERSION;
  readonly symbol?: string;
  readonly sources: ReadonlyArray<readonly [string, LineToolState | null]> | null;
  readonly groups: ReadonlyArray<readonly [string, LineToolsGroupState | null]>;
}

function browserStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch (error) {
    console.warn("[tradingview] localStorage unavailable", error);
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPersistedLayout(value: unknown): value is PersistedLayout {
  return isRecord(value) && value["version"] === STORAGE_VERSION && isRecord(value["state"]);
}

function isOptionalStringOrNull(value: unknown): boolean {
  return value === undefined || value === null || typeof value === "string";
}

function isLineToolState(value: unknown): value is LineToolState | null {
  return (
    value === null ||
    (isRecord(value) &&
      typeof value["id"] === "string" &&
      typeof value["ownerSource"] === "string" &&
      "state" in value &&
      (value["symbol"] === undefined || typeof value["symbol"] === "string") &&
      (value["groupId"] === undefined || typeof value["groupId"] === "string") &&
      isOptionalStringOrNull(value["currencyId"]) &&
      isOptionalStringOrNull(value["unitId"]))
  );
}

function isLineToolsGroupState(value: unknown): value is LineToolsGroupState | null {
  return (
    value === null ||
    (isRecord(value) &&
      typeof value["id"] === "string" &&
      typeof value["name"] === "string" &&
      typeof value["symbol"] === "string" &&
      isOptionalStringOrNull(value["currencyId"]) &&
      isOptionalStringOrNull(value["unitId"]))
  );
}

function isEntryArray<T>(
  value: unknown,
  isEntryValue: (entryValue: unknown) => entryValue is T,
): value is ReadonlyArray<readonly [string, T]> {
  return (
    Array.isArray(value) &&
    value.every(
      (entry) =>
        Array.isArray(entry) &&
        entry.length === 2 &&
        typeof entry[0] === "string" &&
        isEntryValue(entry[1]),
    )
  );
}

function isPersistedDrawings(value: unknown): value is PersistedDrawings {
  return (
    isRecord(value) &&
    value["version"] === STORAGE_VERSION &&
    (value["symbol"] === undefined || typeof value["symbol"] === "string") &&
    (value["sources"] === null || isEntryArray(value["sources"], isLineToolState)) &&
    isEntryArray(value["groups"], isLineToolsGroupState)
  );
}

function readJson(key: string): unknown {
  const storage = browserStorage();
  if (!storage) return undefined;
  try {
    const raw = storage.getItem(key);
    return raw === null ? undefined : JSON.parse(raw);
  } catch (error) {
    console.warn(`[tradingview] failed to read ${key}`, error);
    return undefined;
  }
}

function writeJson(key: string, value: unknown): void {
  const storage = browserStorage();
  if (!storage) return;
  try {
    storage.setItem(key, JSON.stringify(value));
  } catch (error) {
    console.warn(`[tradingview] failed to write ${key}`, error);
  }
}

function drawingsStorageKey(ticker: string): string {
  return DRAWINGS_STORAGE_KEY_PREFIX + encodeURIComponent(ticker);
}

export function loadChartLayout(): object | undefined {
  const persisted = readJson(LAYOUT_STORAGE_KEY);
  return isPersistedLayout(persisted) ? persisted.state : undefined;
}

export function saveChartLayout(state: object): void {
  writeJson(LAYOUT_STORAGE_KEY, { version: STORAGE_VERSION, state } satisfies PersistedLayout);
}

export function loadChartDrawings(ticker: string): LineToolsAndGroupsState | undefined {
  const persisted = readJson(drawingsStorageKey(ticker));
  if (!isPersistedDrawings(persisted)) return undefined;

  const sources =
    persisted.sources === null
      ? null
      : new Map(
          // 兼容旧存档中的原生交易投影；entry=null 是合法删除记录，仍需保留。
          persisted.sources
            .filter(([, state]) => state === null || state.state !== null)
            .map(([id, state]) => [id as EntityId, state] as const),
        );
  return {
    sources,
    groups: new Map(persisted.groups),
    ...(persisted.symbol === undefined ? {} : { symbol: persisted.symbol }),
  };
}

export function saveChartDrawings(ticker: string, state: LineToolsAndGroupsState): void {
  const persisted: PersistedDrawings = {
    version: STORAGE_VERSION,
    sources:
      state.sources === null
        ? null
        : [...state.sources.entries()].map(([id, drawing]) => [String(id), drawing] as const),
    groups: [...state.groups.entries()],
    ...(state.symbol === undefined ? {} : { symbol: state.symbol }),
  };
  writeJson(drawingsStorageKey(ticker), persisted);
}
