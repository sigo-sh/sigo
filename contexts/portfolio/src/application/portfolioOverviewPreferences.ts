// Portfolio 总览卡偏好契约（SIGLA-1272）—— 统计卡 scope / 时间窗、图表卡时间窗的**平台中立**
// 形状、默认值与版本校验。两壳共用这一份；storage 只由各壳绑定（web → localStorage）。
// 范式照抄账户活动偏好（SIGLA-517，`./account-activity/accountActivityPreferences.ts`）。
//
// 恢复规则（与账户活动偏好一致）：
//   - 非法 JSON / 非对象 / 版本不匹配 → 整份回落默认值（不做半份合并）。
//   - 未知 enum → 该字段回落默认值，其余字段照常保留。
//   - storage 不可用（读或写抛）→ 用默认值继续，绝不阻断总览渲染。
//
// 🔒 值必须是语义 enum，不得用展示文案当存储值——文案要改（如本票 `Vault`→`Vaults`）时
// 不能牵动存储 schema，两壳渲染各自按 label 映射。

/** 统计卡 scope；图表卡不随它切换（官方实测两者无关联）。 */
export type PortfolioOverviewScope = "all" | "perps";

/** 统计卡时间窗与图表卡时间窗共用同一套档位，但两卡各存各的、不联动（官方实测）。 */
export type PortfolioOverviewTimeRange = "day" | "week" | "month" | "allTime";

export const PORTFOLIO_OVERVIEW_SCOPES: ReadonlyArray<PortfolioOverviewScope> = ["all", "perps"];

export const PORTFOLIO_OVERVIEW_TIME_RANGES: ReadonlyArray<PortfolioOverviewTimeRange> = [
  "day",
  "week",
  "month",
  "allTime",
];

/** 两壳共用的 storage 键；版本号在 payload 里，键本身不再带版本。 */
export const PORTFOLIO_OVERVIEW_PREFERENCES_KEY = "sigla-portfolio-overview-preferences-v1";

/** 当前契约版本。改形状时递增，旧 payload 整份回落默认值。 */
export const PORTFOLIO_OVERVIEW_PREFERENCES_VERSION = 1;

export interface PortfolioOverviewPreferences {
  readonly version: typeof PORTFOLIO_OVERVIEW_PREFERENCES_VERSION;
  readonly performanceScope: PortfolioOverviewScope;
  readonly performanceRange: PortfolioOverviewTimeRange;
  readonly chartRange: PortfolioOverviewTimeRange;
}

/** 官方默认：全账户 scope + 30D（`month`）两档时间窗（审计 SIGLA-1272）。 */
export const DEFAULT_PORTFOLIO_OVERVIEW_PREFERENCES: PortfolioOverviewPreferences = {
  version: PORTFOLIO_OVERVIEW_PREFERENCES_VERSION,
  performanceScope: "all",
  performanceRange: "month",
  chartRange: "month",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function enumValue<T extends string>(value: unknown, allowed: ReadonlySet<string>, fallback: T): T {
  return typeof value === "string" && allowed.has(value) ? (value as T) : fallback;
}

const SCOPE_VALUES = new Set<string>(PORTFOLIO_OVERVIEW_SCOPES);
const TIME_RANGE_VALUES = new Set<string>(PORTFOLIO_OVERVIEW_TIME_RANGES);

/**
 * 把任意 parse 出来的值归约成一份合法偏好。
 * 版本不匹配整份回落；单字段非法只回落该字段（见文件头恢复规则）。
 */
export function parsePortfolioOverviewPreferences(value: unknown): PortfolioOverviewPreferences {
  if (!isRecord(value) || value["version"] !== PORTFOLIO_OVERVIEW_PREFERENCES_VERSION) {
    return DEFAULT_PORTFOLIO_OVERVIEW_PREFERENCES;
  }
  const defaults = DEFAULT_PORTFOLIO_OVERVIEW_PREFERENCES;
  return {
    version: PORTFOLIO_OVERVIEW_PREFERENCES_VERSION,
    performanceScope: enumValue(value["performanceScope"], SCOPE_VALUES, defaults.performanceScope),
    performanceRange: enumValue(
      value["performanceRange"],
      TIME_RANGE_VALUES,
      defaults.performanceRange,
    ),
    chartRange: enumValue(value["chartRange"], TIME_RANGE_VALUES, defaults.chartRange),
  };
}

export interface StoredPortfolioOverviewPreferences {
  readonly preferences: PortfolioOverviewPreferences;
  /**
   * 存下来的串与归一化结果不一致（非法 JSON / 旧版本 / 被改坏的字段）。
   * 壳据此把修好的形状写回去，让下次读取不再走一遍修复。
   */
  readonly shouldRepairStorage: boolean;
}

/** 把 storage 里的原始串归约成偏好 + 是否需要回写修复。storage 读取失败由调用方传 `null` 并自行标记。 */
export function readPortfolioOverviewPreferences(
  serialized: string | null,
): StoredPortfolioOverviewPreferences {
  if (serialized === null) {
    return { preferences: DEFAULT_PORTFOLIO_OVERVIEW_PREFERENCES, shouldRepairStorage: false };
  }
  try {
    const preferences = parsePortfolioOverviewPreferences(JSON.parse(serialized));
    return {
      preferences,
      shouldRepairStorage: JSON.stringify(preferences) !== serialized,
    };
  } catch {
    return { preferences: DEFAULT_PORTFOLIO_OVERVIEW_PREFERENCES, shouldRepairStorage: true };
  }
}

export function serializePortfolioOverviewPreferences(
  preferences: PortfolioOverviewPreferences,
): string {
  return JSON.stringify(preferences);
}

/** 补丁合并（两壳共用，避免各写一套浅合并深浅不一）。 */
export function updatePortfolioOverviewPreferences(
  preferences: PortfolioOverviewPreferences,
  patch: Partial<Omit<PortfolioOverviewPreferences, "version">>,
): PortfolioOverviewPreferences {
  return { ...preferences, ...patch };
}
