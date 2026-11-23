// 三张 staking 表的排序偏好：storage 由壳在启动期注入(web 注 localStorage；mobile 注同步 kv-store
// 适配器),形态照抄 `@sigla/leaderboard` 的 `leaderboardOrderingPreference`。未注入或 storage 抛错时
// 退化为本会话内存态,不阻断排序交互。
import { useSyncExternalStore } from "react";

import type { ActionSort, RewardSort, ValidatorSort } from "../../application/stakingSort";
import {
  DEFAULT_STAKING_ORDERING_PREFERENCE,
  parseStakingOrderingPreference,
  serializeStakingOrderingPreference,
  STAKING_ORDERING_STORAGE_KEY,
  type StakingOrderingPreference,
} from "../../infrastructure/stakingOrderingPreferenceWire";

/**
 * 壳注入的同步字符串 storage。每次 snapshot 都直读 storage(与偏好在别处被改写保持一致),
 * 故只收同步实现;`subscribe` 可选,用于跨实例变更通知(如 mobile 异步预取落地)。
 * `preload` 可选:注入时按本 context 的键清单调用,壳的异步预取底座据此预取(键名不出 context)。
 */
export interface StakingPreferenceStorage {
  readonly getItem: (key: string) => string | null;
  readonly setItem: (key: string, value: string) => void;
  readonly subscribe?: (key: string, onChange: () => void) => () => void;
  readonly preload?: (keys: readonly string[]) => void;
}

const listeners = new Set<() => void>();
let storage: StakingPreferenceStorage | undefined;
// storage 变更通知在注入时挂一次、换注入时随之切换,不随消费方挂载重复订阅。
let unsubscribeStorage: (() => void) | undefined;
let sessionPreference: StakingOrderingPreference = DEFAULT_STAKING_ORDERING_PREFERENCE;
// 上次解析过的原始串：原串未变就复用同一 preference 引用,满足 useSyncExternalStore 的 snapshot 稳定性。
let lastRaw: string | null | undefined;

function notify(): void {
  for (const listener of listeners) listener();
}

function readPreference(): StakingOrderingPreference {
  if (storage === undefined) return sessionPreference;
  try {
    const raw = storage.getItem(STAKING_ORDERING_STORAGE_KEY);
    if (raw !== lastRaw) {
      lastRaw = raw;
      sessionPreference = parseStakingOrderingPreference(raw);
    }
  } catch {
    // storage 不可用时仍保留本次会话内的选择。
  }
  return sessionPreference;
}

function persist(): void {
  try {
    const raw = serializeStakingOrderingPreference(sessionPreference);
    storage?.setItem(STAKING_ORDERING_STORAGE_KEY, raw);
    lastRaw = raw;
  } catch {
    // storage 不可用时仍保留本次会话内的选择。
  }
}

// 三个 setter 都是 `useState` updater 签名(`(current) => next`),与两壳既有调用点
// `setXxxSort((current) => nextStakingSort(current, key))` 逐字兼容,换源不改调用点。
function setValidatorSort(update: (current: ValidatorSort) => ValidatorSort): void {
  const current = readPreference();
  sessionPreference = { ...current, validator: update(current.validator) };
  persist();
  notify();
}

function setRewardSort(update: (current: RewardSort) => RewardSort): void {
  const current = readPreference();
  sessionPreference = { ...current, reward: update(current.reward) };
  persist();
  notify();
}

function setActionSort(update: (current: ActionSort) => ActionSort): void {
  const current = readPreference();
  sessionPreference = { ...current, action: update(current.action) };
  persist();
  notify();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** 壳在启动期注入平台 storage;已挂载的消费方立即按新 storage 重读。 */
export function bindStakingPreferenceStorage(next: StakingPreferenceStorage | undefined): void {
  unsubscribeStorage?.();
  storage = next;
  next?.preload?.([STAKING_ORDERING_STORAGE_KEY]);
  unsubscribeStorage = next?.subscribe?.(STAKING_ORDERING_STORAGE_KEY, notify);
  sessionPreference = DEFAULT_STAKING_ORDERING_PREFERENCE;
  lastRaw = undefined;
  notify();
}

/** 验证人表当前排序 + `useState` 同签名 setter,选择即落盘(三张表共享同一偏好)。 */
export function useStakingValidatorSort(): readonly [
  ValidatorSort,
  (update: (current: ValidatorSort) => ValidatorSort) => void,
] {
  const preference = useSyncExternalStore(subscribe, readPreference, readPreference);
  return [preference.validator, setValidatorSort];
}

/** Reward History 表当前排序 + setter。 */
export function useStakingRewardSort(): readonly [
  RewardSort,
  (update: (current: RewardSort) => RewardSort) => void,
] {
  const preference = useSyncExternalStore(subscribe, readPreference, readPreference);
  return [preference.reward, setRewardSort];
}

/** Action History 表当前排序 + setter。 */
export function useStakingActionSort(): readonly [
  ActionSort,
  (update: (current: ActionSort) => ActionSort) => void,
] {
  const preference = useSyncExternalStore(subscribe, readPreference, readPreference);
  return [preference.action, setActionSort];
}
