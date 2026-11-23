/**
 * 最近打开的市场（mobile 统一搜索空态「Recent」，SIGLA-2080）：从搜索里打开过的市场键（Selector Facets 的
 * `key`，跨 kind 唯一），新的在前、去重、封顶 {@link RECENT_MARKETS_LIMIT}。按设备记，不按网络隔离（同偏好）；
 * 当前网络下已不存在的键由壳在拼行时自然跳过。
 *
 * 与偏好同一个 storage 端口，各壳 bootstrap 时 {@link configureRecentMarketsStorage} 注入。
 */
import { create } from "zustand";

import { isPromiseLike, type MarketSelectorStorage } from "../storage";

export const RECENT_MARKETS_STORAGE_KEY = "sigla.market-selector.recent.v1";
export const RECENT_MARKETS_LIMIT = 8;

interface RecentMarketsState {
  readonly keys: ReadonlyArray<string>;
}

const useRecentMarketsStore = create<RecentMarketsState>()(() => ({ keys: [] }));

let storage: MarketSelectorStorage | null = null;
let hydrationGeneration = 0;
/** 恢复期间被清空过 ⇒ 恢复出来的旧列表作废。 */
let clearedDuringHydration = false;

function capped(keys: ReadonlyArray<string>): ReadonlyArray<string> {
  return [...new Set(keys)].slice(0, RECENT_MARKETS_LIMIT);
}

function parse(raw: string | null): ReadonlyArray<string> {
  if (raw === null) return [];
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null) return [];
    if (!("version" in value) || value.version !== 1 || !("keys" in value)) return [];
    const keys: unknown = value.keys;
    if (!Array.isArray(keys)) return [];
    return capped(keys.filter((key): key is string => typeof key === "string"));
  } catch {
    return [];
  }
}

function replace(keys: ReadonlyArray<string>): void {
  useRecentMarketsStore.setState({ keys });
  void storage?.setItem(RECENT_MARKETS_STORAGE_KEY, JSON.stringify({ version: 1, keys }));
}

function finishHydration(loaded: ReadonlyArray<string>, generation: number): void {
  if (generation !== hydrationGeneration) return;
  // 恢复期间新打开的排在旧列表前面；被清空过就不要旧列表。
  const current = useRecentMarketsStore.getState().keys;
  replace(clearedDuringHydration ? current : capped([...current, ...loaded]));
}

export function configureRecentMarketsStorage(next: MarketSelectorStorage): void | Promise<void> {
  storage = next;
  hydrationGeneration += 1;
  const generation = hydrationGeneration;
  clearedDuringHydration = false;
  useRecentMarketsStore.setState({ keys: [] });
  const raw = next.getItem(RECENT_MARKETS_STORAGE_KEY);
  if (!isPromiseLike<string | null>(raw)) {
    finishHydration(parse(raw), generation);
    return undefined;
  }
  return Promise.resolve(raw).then(
    (value) => finishHydration(parse(value), generation),
    () => finishHydration([], generation),
  );
}

export function recordRecentMarket(key: string): void {
  replace(capped([key, ...useRecentMarketsStore.getState().keys]));
}

export function clearRecentMarkets(): void {
  clearedDuringHydration = true;
  replace([]);
}

export function recentMarketKeysSnapshot(): ReadonlyArray<string> {
  return useRecentMarketsStore.getState().keys;
}

export function useRecentMarketKeys(): ReadonlyArray<string> {
  return useRecentMarketsStore((state) => state.keys);
}
