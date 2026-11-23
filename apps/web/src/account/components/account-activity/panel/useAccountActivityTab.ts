/**
 * AccountActivityView 私有的浏览器级 Tab 偏好。
 *
 * 标准 tab 与宿主追加的额外 tab（Portfolio 的 Interest / Deposits & Withdrawals）读取时共用同一个 key
 * （官方 11 个 tab 一个 key，`hyperliquid.wide_account_table` 同口径）。交易页读到 Portfolio 专属的
 * 账本 tab 值时——合法但本宿主没配置——只回落本宿主默认，**不修复存储**：那是别的宿主的合法偏好，
 * 不是垫圾值（SIGLA-1288）。
 * 宿主可收窄标准 tab 集合（`tabs`）并关掉持久化（`persist: false`，测试隔离等场景）。标准 tab 的
 * 选择属于「停在哪个 tab」这类用户级界面偏好而非账户数据，vault 详情等第三方地址只读视角也共用本
 * key（SIGLA-1307，经由 `useAccountActivityViewState` 的 `persist: "tabAndOrdering"`）。
 * 额外 tab 是否也写同一个 key 由 `persistExtraTabs` 单独控制（缺省跟 `persist` 一致）：Portfolio 的
 * 账本 tab 要跟标准 tab 一样持久化，但 vault 专属 tab（Deposits and Withdrawals / Depositors）不在
 * 两壳共用的标准 tab 契约里，选中只留会话内，不写进去（同票 SIGLA-1307）。
 */
import { useEffect, useState } from "react";

const ACTIVITY_TABS = [
  "balances",
  "positions",
  "outcomes",
  "orders",
  "twap",
  "chase",
  "tradeHistory",
  "funding",
  "orderHistory",
] as const;

/**
 * Portfolio 专属的账本 tab（不是标准 `ActivityTabValue`）：官方同一个 key，本模块只按它们判定
 * 「合法存储值」。🔴 故意不从调用方传入的 `extraTabs` 派生——那个参数是「本次调用这个宿主收什么」，
 * 交易页调用时传的是空集，若靠它判定合法性，交易页读到 Portfolio 写的账本值会被误判成垫圾值并
 * 触发修复，刚好重犯 SIGLA-1288 要修的那个跨宿主覆写问题。这里要的是「全站任何宿主写过的合法值」，
 * 是独立于单次调用参数的静态注册表。新增第三个 Portfolio 账本 tab 时记得同步加一行。
 */
const LEDGER_TAB_VALUES = ["interest", "deposits-withdrawals"] as const;

const DEFAULT_ACTIVITY_TAB: ActivityTabValue = "balances";
const STORAGE_KEY = "sigla-account-activity-tab-v1";
const VALID_ACTIVITY_TABS: ReadonlySet<string> = new Set(ACTIVITY_TABS);
const KNOWN_STORED_TAB_TOKENS: ReadonlySet<string> = new Set([
  ...ACTIVITY_TABS,
  ...LEDGER_TAB_VALUES,
]);

export type ActivityTabValue = (typeof ACTIVITY_TABS)[number];

interface ActivityTabState {
  /** 标准 tab 或宿主额外 tab 的 value。 */
  readonly preferredTab: string;
  readonly shouldRepairStorage: boolean;
}

interface UseAccountActivityTabOptions {
  /** 宿主配置的标准 tab 集合；缺省为全部标准 tab。 */
  readonly tabs?: ReadonlyArray<ActivityTabValue>;
  /** 偏好缺失或不在 `tabs` 内时的首屏 tab；缺省 Balances。 */
  readonly defaultTab?: ActivityTabValue;
  /** 是否读写浏览器偏好；缺省 true。 */
  readonly persist?: boolean;
  /** 宿主追加的额外 tab value；选中与标准 tab 一样写同一个浏览器偏好 key。 */
  readonly extraTabs?: ReadonlyArray<string>;
  /**
   * 额外 tab 选中是否持久化；缺省跟 `persist` 一致。Portfolio 的账本 tab（`interest` /
   * `deposits-withdrawals`）要持久化，传默认即可；vault 专属 tab（Deposits and Withdrawals /
   * Depositors）不是浏览器级偏好，只在会话内生效，传 `false`（SIGLA-1307）。
   */
  readonly persistExtraTabs?: boolean;
  /** 首屏选中的 tab（深链）；非法值忽略，回落到浏览器偏好。 */
  readonly initialTab?: string | undefined;
}

interface UseAccountActivityTabResult {
  readonly activeTab: string;
  readonly selectTab: (value: string) => void;
}

export function isActivityTabValue(value: string | null): value is ActivityTabValue {
  return value !== null && VALID_ACTIVITY_TABS.has(value);
}

function readActivityTab(
  tabs: ReadonlyArray<ActivityTabValue>,
  defaultTab: ActivityTabValue,
  extraTabs: ReadonlyArray<string>,
): ActivityTabState {
  try {
    const storedTab = globalThis.localStorage.getItem(STORAGE_KEY);
    if (storedTab === null) {
      return { preferredTab: defaultTab, shouldRepairStorage: false };
    }
    if (KNOWN_STORED_TAB_TOKENS.has(storedTab)) {
      // 合法但本宿主没配的 tab（别的宿主写的，含 Portfolio 账本 tab）：不修复存储，只回落本宿主默认。
      const isConfigured = isActivityTabValue(storedTab)
        ? tabs.includes(storedTab)
        : extraTabs.includes(storedTab);
      return { preferredTab: isConfigured ? storedTab : defaultTab, shouldRepairStorage: false };
    }
    return { preferredTab: defaultTab, shouldRepairStorage: true };
  } catch {
    return { preferredTab: defaultTab, shouldRepairStorage: false };
  }
}

function persistActivityTab(tab: string): void {
  try {
    globalThis.localStorage.setItem(STORAGE_KEY, tab);
  } catch {
    // localStorage 不可用时保留当前会话内状态。
  }
}

const NO_EXTRA_TABS: ReadonlyArray<string> = [];

export function useAccountActivityTab({
  tabs = ACTIVITY_TABS,
  defaultTab = DEFAULT_ACTIVITY_TAB,
  persist = true,
  extraTabs = NO_EXTRA_TABS,
  persistExtraTabs = persist,
  initialTab,
}: UseAccountActivityTabOptions = {}): UseAccountActivityTabResult {
  const isConfiguredTab = (value: string): value is ActivityTabValue =>
    isActivityTabValue(value) && tabs.includes(value);
  const [state, setState] = useState<ActivityTabState>(() => {
    if (initialTab !== undefined && (isConfiguredTab(initialTab) || extraTabs.includes(initialTab)))
      return { preferredTab: initialTab, shouldRepairStorage: false };
    return persist
      ? readActivityTab(tabs, defaultTab, extraTabs)
      : { preferredTab: defaultTab, shouldRepairStorage: false };
  });

  useEffect(() => {
    // 修复写本宿主的 defaultTab（不是全局 DEFAULT_ACTIVITY_TAB）：Portfolio 的默认是 positions，
    // 垫圾值在 Portfolio 上被修复成 balances 会制造一次新的跨宿主漂移（SIGLA-1288 本就在修这类漂移）。
    if (state.shouldRepairStorage) persistActivityTab(defaultTab);
  }, [state.shouldRepairStorage, defaultTab]);

  const selectTab = (value: string): void => {
    if (isConfiguredTab(value)) {
      setState({ preferredTab: value, shouldRepairStorage: false });
      if (persist) persistActivityTab(value);
    } else if (extraTabs.includes(value)) {
      setState({ preferredTab: value, shouldRepairStorage: false });
      if (persistExtraTabs) persistActivityTab(value);
    }
  };

  return { activeTab: state.preferredTab, selectTab };
}
