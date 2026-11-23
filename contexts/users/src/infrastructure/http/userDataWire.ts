import type { FavoriteCache } from "../../application/favorites/favoriteSync.types";
import type { LoginDevice, LoginDevicePage } from "../../domain/devices/loginDevice.types";
import {
  isValidFavoriteKey,
  type FavoriteChange,
  type FavoritePage,
  type FavoriteResult,
  type UserFavorite,
} from "../../domain/favorites/favorites.types";
import { UserApiError } from "../../domain/userApiError";

function object(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new UserApiError("malformed");
  return value as Record<string, unknown>;
}
function text(value: unknown, max = 128): string {
  if (typeof value !== "string" || value.length === 0 || value.length > max)
    throw new UserApiError("malformed");
  return value;
}
function count(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
    throw new UserApiError("malformed");
  return value;
}
function flag(value: unknown): boolean {
  if (typeof value !== "boolean") throw new UserApiError("malformed");
  return value;
}
function list(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new UserApiError("malformed");
  return value;
}
function favorite(value: unknown): UserFavorite {
  const body = object(value);
  const marketType = body["marketType"];
  if (
    marketType !== "perps" &&
    marketType !== "spot" &&
    marketType !== "outcome" &&
    marketType !== "trader"
  )
    throw new UserApiError("malformed");
  const marketKey = text(body["marketKey"]);
  if (!isValidFavoriteKey(marketType, marketKey)) throw new UserApiError("malformed");
  return {
    marketType,
    marketKey,
    selected: flag(body["selected"]),
    version: count(body["version"]),
  };
}
function operation(value: unknown): FavoriteChange {
  const body = object(value);
  const item = favorite({ ...body, version: 0 });
  const id = text(body["id"]);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id))
    throw new UserApiError("malformed");
  return {
    marketType: item.marketType,
    marketKey: item.marketKey,
    selected: item.selected,
    id,
    baseVersion: count(body["baseVersion"]),
  };
}
/** 本机收藏缓存的存储形状（与 `decodeFavoriteCache` 成对；两壳同一份）。 */
export function encodeFavoriteCache(cache: FavoriteCache): string {
  return JSON.stringify({ v: 1, items: cache.items, pending: cache.pending });
}
export function decodeFavoriteCache(value: unknown): FavoriteCache {
  const body = object(value);
  if (body["v"] !== 1) throw new UserApiError("malformed");
  return {
    items: list(body["items"]).map(favorite),
    pending: list(body["pending"]).map(operation),
  };
}
export function decodeFavoritePage(value: unknown): FavoritePage {
  const body = object(value);
  return {
    items: list(body["items"]).map(favorite),
    nextCursor: body["nextCursor"] === null ? null : text(body["nextCursor"], 150),
  };
}
export function decodeFavoriteResults(value: unknown): {
  readonly results: readonly FavoriteResult[];
} {
  return {
    results: list(object(value)["results"]).map((entry) => {
      const body = object(entry);
      const status = body["status"];
      if (status !== "applied" && status !== "converged" && status !== "conflict")
        throw new UserApiError("malformed");
      return { id: text(body["id"]), status, item: favorite(body["item"]) };
    }),
  };
}
export function decodeLoginDevice(value: unknown): LoginDevice {
  const body = object(value);
  const platform = body["platform"];
  const status = body["status"];
  if (status !== "active" && status !== "revoking") throw new UserApiError("malformed");
  if (platform !== "ios" && platform !== "android") throw new UserApiError("malformed");
  const lastSeenAt = text(body["lastSeenAt"]);
  if (!Number.isFinite(Date.parse(lastSeenAt))) throw new UserApiError("malformed");
  return {
    deviceId: text(body["deviceId"]),
    name: text(body["name"], 80),
    platform,
    system: text(body["system"], 80),
    lastSeenAt,
    generation: count(body["generation"]),
    current: flag(body["current"]),
    status,
  };
}
export function decodeLoginDevices(value: unknown): LoginDevicePage {
  const body = object(value);
  return {
    items: list(body["items"]).map(decodeLoginDevice),
    nextCursor: body["nextCursor"] === null ? null : text(body["nextCursor"], 40),
  };
}
export function decodeDeviceRevocation(value: unknown): "revoking" | "revoked" {
  const status = object(value)["status"];
  if (status !== "revoking" && status !== "revoked") throw new UserApiError("malformed");
  return status;
}
