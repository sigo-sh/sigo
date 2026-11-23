// 账户活动偏好的 **原生 storage 绑定**（SIGLA-517）。
//
// 形状 / 默认值 / 版本校验 / 恢复规则全在 `@sigla/portfolio` 的平台中立契约里，两壳共用；
// 本文件只负责把它接到 `expo-sqlite/kv-store` 上（web 侧接 localStorage）。
//
// 走 React Query 而不是 `useEffect` + `useState` 手写水合：查询缓存天然给出「读一次、跨挂载共享、
// 失败回落」的语义，也避免了在 effect 里 setState。读失败（storage 不可用 / 被禁用）→ query 报错
// → 用默认值继续，绝不阻断历史读取。
//
// 🔴 本文件是全仓**唯一**用同步读的面（ADR-0125 决策 3）：`tradeHistory.aggregate` 真实改变 fills
// 读取（HL `aggregateByTime`），首帧拿默认值 = 冷启动进历史页先发一次参数错的 HL 请求、偏好落地
// 后再改参数重发。`getItemSync()` 喂 `initialData` 把那一帧消掉。其余无门面一律不改签名。
import { useQuery, useQueryClient } from "@tanstack/react-query";

import type {
  AccountActivityFilterableTableKey,
  AccountActivityPreferences,
  AccountActivityPreferenceTables,
} from "@sigla/portfolio";
import {
  ACCOUNT_ACTIVITY_PREFERENCES_KEY,
  clearAccountActivityFilters,
  DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES,
  readAccountActivityPreferences,
  serializeAccountActivityPreferences,
  updateAccountActivityPreferenceTable,
} from "@sigla/portfolio/shell";

import { kvStore } from "../storage/kvStore";

type MaybePromise<Value> = Value | Promise<Value>;

/**
 * 🔓 收 `MaybePromise` 而不是硬 `Promise`（ADR-0125 决策 3）：同步底座（`getItemSync`）与异步底座
 * 都能喂进来，是**放宽**不是破坏——原先的全异步实现仍然满足本契约。
 */
export interface AccountActivityPreferenceStorage {
  readonly getItem: (key: string) => MaybePromise<string | null>;
  readonly setItem: (key: string, value: string) => MaybePromise<void>;
}

/** 默认底座：读走同步档（首帧要真值），写照旧异步 fire-and-forget。 */
const kvStoreBackend: AccountActivityPreferenceStorage = {
  getItem: (key) => kvStore.getItemSync(key),
  setItem: (key, value) => kvStore.setItem(key, value),
};

const QUERY_KEY = ["account-activity", "preferences"] as const;

async function persist(
  storage: AccountActivityPreferenceStorage,
  preferences: AccountActivityPreferences,
): Promise<void> {
  try {
    await storage.setItem(
      ACCOUNT_ACTIVITY_PREFERENCES_KEY,
      serializeAccountActivityPreferences(preferences),
    );
  } catch {
    // 写不进去时仍保留当前会话内状态——偏好是便利，不该拖垮这一屏。
  }
}

/**
 * 同步底座下的首帧真值，喂 React Query 的 `initialData`；拿不到就返回 `undefined`，让查询照旧走
 * 异步 `queryFn`。返回 undefined 只有两种情形：底座是异步的（`getItem` 返回 Promise），或同步读
 * 抛错（storage 不可用）——后者交给 `queryFn` 去报错并回落默认值。
 *
 * 🔴 **解析成功就一定要把结果交出去，`shouldRepairStorage` 不作数**：那个标志判的是「回写串与原串
 * **逐字**相等」（`readAccountActivityPreferences`），坏档命中它，**可解析但非规范的档**（旧版本写
 * 下、之后契约加过字段的那种）同样命中。按标志退回异步路径，就等于每次契约改形状之后的头一次冷
 * 启动又退回「先发一次参数错的 HL 请求」——正是本票要消灭的那一帧。
 *
 * 修复写回随之落在这里（与旧 `queryFn` 同义、同样 fire-and-forget）：初值工厂只在查询缓存没命中时
 * 跑，配合 `gcTime: Infinity` 即每次启动至多一次，不是每帧一次。
 */
function readSyncPreferences(
  storage: AccountActivityPreferenceStorage,
): AccountActivityPreferences | undefined {
  let raw: MaybePromise<string | null>;
  try {
    raw = storage.getItem(ACCOUNT_ACTIVITY_PREFERENCES_KEY);
  } catch {
    return undefined;
  }
  // 联合里除了 `string | null` 只剩 Promise，据此判异步底座，不必 `instanceof`。
  if (raw !== null && typeof raw !== "string") return undefined;
  const stored = readAccountActivityPreferences(raw);
  // 被修过的串写回去，下次启动不再走一遍修复。
  if (stored.shouldRepairStorage) void persist(storage, stored.preferences);
  return stored.preferences;
}

export interface AccountActivityPreferencesRead {
  readonly preferences: AccountActivityPreferences;
  readonly updateTable: <K extends keyof AccountActivityPreferenceTables>(
    table: K,
    patch: Partial<AccountActivityPreferenceTables[K]>,
  ) => void;
  readonly clearFilters: (table: AccountActivityFilterableTableKey) => void;
}

export function useAccountActivityPreferences(
  storage: AccountActivityPreferenceStorage = kvStoreBackend,
): AccountActivityPreferencesRead {
  const queryClient = useQueryClient();
  const defaults = DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES;
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- storage adapter 与 App 同寿；键只有一份
  const query = useQuery({
    queryKey: QUERY_KEY,
    queryFn: async () => {
      const stored = readAccountActivityPreferences(
        await storage.getItem(ACCOUNT_ACTIVITY_PREFERENCES_KEY),
      );
      // 被修过的串写回去，下次启动不再走一遍修复。
      if (stored.shouldRepairStorage) await persist(storage, stored.preferences);
      return stored.preferences;
    },
    // 同步底座下首帧就有真值 ⇒ 配合 `staleTime: Infinity`，queryFn 连补读都不会跑。
    initialData: () => readSyncPreferences(storage),
    staleTime: Infinity,
    gcTime: Infinity,
    retry: false,
  });
  const preferences = query.data ?? defaults;

  /**
   * 用 updater 而不是拿渲染期闭包里的 `preferences` 直接写：
   *   - 同一帧里连点两下（切筛选 + 切排序）时，后一次不会把前一次算没；
   *   - 水合的 queryFn 还在飞的时候用户就点了，`cancelQueries` 让它落地时不再把用户
   *     刚做的选择顶掉——否则内存里被还原、storage 里却已经写进去了，两边分叉到下次启动。
   */
  const commit = (update: (current: AccountActivityPreferences) => AccountActivityPreferences) => {
    void queryClient.cancelQueries({ queryKey: QUERY_KEY });
    const next = update(
      queryClient.getQueryData<AccountActivityPreferences>(QUERY_KEY) ?? defaults,
    );
    queryClient.setQueryData(QUERY_KEY, next);
    void persist(storage, next);
  };

  return {
    preferences,
    updateTable: (table, patch) =>
      commit((current) => updateAccountActivityPreferenceTable(current, table, patch)),
    clearFilters: (table) => commit((current) => clearAccountActivityFilters(current, table)),
  };
}
