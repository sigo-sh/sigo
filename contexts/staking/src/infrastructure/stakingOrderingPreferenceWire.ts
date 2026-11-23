// 三张 staking 表排序偏好的持久化形态：Sigla 自有版本化 key + 单 JSON(三张表共享一个 key,
// 各表一个子键)。整体版本不符、子键缺失、损坏或取值未知 —— 该子键独立回退各自出厂默认,
// 不拖累另外两张表;读写哪个 storage 由 headless store 决定(壳注入,照抄 `@sigla/leaderboard`)。
import {
  DEFAULT_ACTION_SORT,
  DEFAULT_REWARD_SORT,
  DEFAULT_VALIDATOR_SORT,
  type ActionSort,
  type ActionSortKey,
  type RewardSort,
  type RewardSortKey,
  type SortDirection,
  type TableSort,
  type ValidatorSort,
  type ValidatorSortKey,
} from "../application/stakingSort";

export const STAKING_ORDERING_STORAGE_KEY = "sigla.staking.ordering.v1";
const PREFERENCE_VERSION = 1;

export interface StakingOrderingPreference {
  readonly validator: ValidatorSort;
  readonly reward: RewardSort;
  readonly action: ActionSort;
}

export const DEFAULT_STAKING_ORDERING_PREFERENCE: StakingOrderingPreference = {
  validator: DEFAULT_VALIDATOR_SORT,
  reward: DEFAULT_REWARD_SORT,
  action: DEFAULT_ACTION_SORT,
};

const VALIDATOR_SORT_KEYS: readonly ValidatorSortKey[] = [
  "name",
  "description",
  "stake",
  "yourStake",
  "uptime",
  "apr",
  "status",
  "commission",
];
const REWARD_SORT_KEYS: readonly RewardSortKey[] = ["time", "source", "amount"];
const ACTION_SORT_KEYS: readonly ActionSortKey[] = ["time", "action", "validator", "amount"];

function isDirection(value: unknown): value is SortDirection {
  return value === "asc" || value === "desc";
}

function parseTableSort<K extends string>(
  value: unknown,
  keys: readonly K[],
  fallback: TableSort<K>,
): TableSort<K> {
  if (typeof value !== "object" || value === null) return fallback;
  const candidate = value as Record<string, unknown>;
  if (!keys.includes(candidate["key"] as K) || !isDirection(candidate["direction"])) {
    return fallback;
  }
  return { key: candidate["key"] as K, direction: candidate["direction"] };
}

export function parseStakingOrderingPreference(value: string | null): StakingOrderingPreference {
  if (value === null) return DEFAULT_STAKING_ORDERING_PREFERENCE;
  try {
    const parsed: unknown = JSON.parse(value);
    if (typeof parsed !== "object" || parsed === null) {
      return DEFAULT_STAKING_ORDERING_PREFERENCE;
    }
    const preference = parsed as Record<string, unknown>;
    if (preference["version"] !== PREFERENCE_VERSION) {
      return DEFAULT_STAKING_ORDERING_PREFERENCE;
    }
    return {
      validator: parseTableSort(
        preference["validator"],
        VALIDATOR_SORT_KEYS,
        DEFAULT_VALIDATOR_SORT,
      ),
      reward: parseTableSort(preference["reward"], REWARD_SORT_KEYS, DEFAULT_REWARD_SORT),
      action: parseTableSort(preference["action"], ACTION_SORT_KEYS, DEFAULT_ACTION_SORT),
    };
  } catch {
    return DEFAULT_STAKING_ORDERING_PREFERENCE;
  }
}

export function serializeStakingOrderingPreference(preference: StakingOrderingPreference): string {
  return JSON.stringify({ version: PREFERENCE_VERSION, ...preference });
}
