import type { Network } from "@sigla/shared-kernel";

export type ChartDrawingMarketKind = "perp" | "spot";

export interface ChartDrawingMarketIdentity {
  readonly network: Network;
  readonly kind: ChartDrawingMarketKind;
  readonly identifier: string;
}

export interface SerializedLineToolState {
  readonly id: string;
  readonly ownerSource: string;
  readonly state: unknown;
  readonly symbol?: string;
  readonly groupId?: string;
  readonly currencyId?: string | null;
  readonly unitId?: string | null;
}

export interface SerializedLineToolsGroupState {
  readonly id: string;
  readonly name: string;
  readonly symbol: string;
  readonly currencyId?: string | null;
  readonly unitId?: string | null;
}

export interface SerializedChartDrawings {
  readonly sources: ReadonlyArray<readonly [string, SerializedLineToolState]> | null;
  readonly groups: ReadonlyArray<readonly [string, SerializedLineToolsGroupState | null]>;
  readonly symbol?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isOptionalStringOrNull(value: unknown): boolean {
  return value === undefined || value === null || typeof value === "string";
}

function isLineToolState(value: unknown): value is SerializedLineToolState {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.ownerSource === "string" &&
    "state" in value &&
    (value.symbol === undefined || typeof value.symbol === "string") &&
    (value.groupId === undefined || typeof value.groupId === "string") &&
    isOptionalStringOrNull(value.currencyId) &&
    isOptionalStringOrNull(value.unitId)
  );
}

function isLineToolsGroupState(value: unknown): value is SerializedLineToolsGroupState | null {
  return (
    value === null ||
    (isRecord(value) &&
      typeof value.id === "string" &&
      typeof value.name === "string" &&
      typeof value.symbol === "string" &&
      isOptionalStringOrNull(value.currencyId) &&
      isOptionalStringOrNull(value.unitId))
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

export function isSerializedChartDrawings(value: unknown): value is SerializedChartDrawings {
  return (
    isRecord(value) &&
    (value.symbol === undefined || typeof value.symbol === "string") &&
    (value.sources === null || isEntryArray(value.sources, isLineToolState)) &&
    isEntryArray(value.groups, isLineToolsGroupState)
  );
}

export function isChartDrawingMarketIdentity(value: unknown): value is ChartDrawingMarketIdentity {
  return (
    isRecord(value) &&
    (value.network === "mainnet" || value.network === "testnet") &&
    (value.kind === "perp" || value.kind === "spot") &&
    typeof value.identifier === "string" &&
    value.identifier.length > 0
  );
}
