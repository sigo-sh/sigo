/**
 * 选择器偏好 store。web picker、mobile picker sheet 与 Markets 屏共享同一份（spec §9）。
 * 各壳 bootstrap 时调用 {@link configureMarketSelectorPreferencesStorage} 注入平台 storage。
 */
import { create } from "zustand";

import type {
  MarketSelectorMainTab,
  MarketSelectorSortPreset,
  MarketSelectorSubTabGroup,
} from "../core/views";
import { isPromiseLike, type MarketSelectorStorage } from "../storage";
import {
  DEFAULT_MARKET_SELECTOR_PREFERENCES,
  withMainTab,
  withSortPreset,
  withStrict,
  withSubTab,
  type MarketSelectorPreferences,
} from "./preferencesSchema";
import {
  createMarketSelectorPreferencePersistence,
  type MarketSelectorPreferencePersistence,
} from "./preferencesStorage";

interface MarketSelectorPreferencesState {
  readonly preferences: MarketSelectorPreferences;
  /** 平台 storage 完成恢复（成功、空状态或失败均算完成）后为 true。 */
  readonly hydrated: boolean;
}

const memoryStorage: MarketSelectorStorage = {
  getItem: () => null,
  setItem: () => undefined,
  removeItem: () => undefined,
};

let persistence: MarketSelectorPreferencePersistence =
  createMarketSelectorPreferencePersistence(memoryStorage);
let hydrationGeneration = 0;
let mutationRevision = 0;

const useMarketSelectorPreferencesStore = create<MarketSelectorPreferencesState>()(() => ({
  preferences: DEFAULT_MARKET_SELECTOR_PREFERENCES,
  hydrated: false,
}));

function persistCurrentPreferences(): void {
  void persistence.save(useMarketSelectorPreferencesStore.getState().preferences);
}

function replacePreferences(preferences: MarketSelectorPreferences): void {
  if (preferences === marketSelectorPreferencesSnapshot()) return;
  mutationRevision += 1;
  useMarketSelectorPreferencesStore.setState({ preferences });
  persistCurrentPreferences();
}

function finishHydration(
  loaded: MarketSelectorPreferences,
  generation: number,
  startingRevision: number,
): void {
  if (generation !== hydrationGeneration) return;
  if (mutationRevision === startingRevision) {
    useMarketSelectorPreferencesStore.setState({ preferences: loaded, hydrated: true });
  } else {
    // 恢复期间用户已经操作过：以新交互为准，不让旧快照覆盖。
    useMarketSelectorPreferencesStore.setState({ hydrated: true });
  }
  persistCurrentPreferences();
}

/**
 * 壳级 bootstrap：安装该平台唯一 adapter。同步 storage 在返回前完成恢复（首帧前）；
 * 异步 storage 返回 hydration promise，恢复期间的用户写入优先于旧快照。
 */
export function configureMarketSelectorPreferencesStorage(
  storage: MarketSelectorStorage,
): void | Promise<void> {
  persistence = createMarketSelectorPreferencePersistence(storage);
  hydrationGeneration += 1;
  const generation = hydrationGeneration;
  mutationRevision = 0;
  useMarketSelectorPreferencesStore.setState({
    preferences: DEFAULT_MARKET_SELECTOR_PREFERENCES,
    hydrated: false,
  });
  const startingRevision = mutationRevision;
  const loaded = persistence.load();
  if (!isPromiseLike<MarketSelectorPreferences>(loaded)) {
    finishHydration(loaded, generation, startingRevision);
    return undefined;
  }
  return Promise.resolve(loaded).then((preferences) => {
    finishHydration(preferences, generation, startingRevision);
  });
}

export function useMarketSelectorPreferences(): MarketSelectorPreferences {
  return useMarketSelectorPreferencesStore((state) => state.preferences);
}

export function useMarketSelectorPreferencesHydrated(): boolean {
  return useMarketSelectorPreferencesStore((state) => state.hydrated);
}

export function marketSelectorPreferencesSnapshot(): MarketSelectorPreferences {
  return useMarketSelectorPreferencesStore.getState().preferences;
}

export function setMarketSelectorMainTab(mainTab: MarketSelectorMainTab): void {
  replacePreferences(withMainTab(marketSelectorPreferencesSnapshot(), mainTab));
}

export function setMarketSelectorSubTab(group: MarketSelectorSubTabGroup, value: string): void {
  replacePreferences(withSubTab(marketSelectorPreferencesSnapshot(), group, value));
}

export function setMarketSelectorSortPreset(sortPreset: MarketSelectorSortPreset): void {
  replacePreferences(withSortPreset(marketSelectorPreferencesSnapshot(), sortPreset));
}

export function setMarketSelectorStrict(strict: boolean): void {
  replacePreferences(withStrict(marketSelectorPreferencesSnapshot(), strict));
}
