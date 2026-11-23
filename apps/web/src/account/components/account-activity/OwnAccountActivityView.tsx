/**
 * OwnAccountActivityView — 当前账户视角（交易页底部 / Portfolio）的账户活动表装配。
 *
 * 被观察地址由调用方注入（交易页 / Portfolio 传当前 master 地址）；本组件只把视图状态、
 * 当前账户取数与可写配置接到共享表上。行操作作用于当前签名账户，故地址须是签名账户本身。
 */
import type { JSX } from "react";

import { DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES } from "@sigla/portfolio/shell";
import type { Address } from "@sigla/shared-kernel";

import {
  defaultActivityTabFor,
  effectiveAccountActivityPreferences,
  ownAccountActivityConfig,
  type AccountActivityKind,
  type OwnAccountActivityHost,
} from "./accountActivityConfig";
import { AccountActivityView } from "./AccountActivityView";
import type { AccountActivityExtraTab } from "./panel/AccountActivityPanel";
import { useAccountActivityViewState } from "./useAccountActivityViewState";
import { useOwnAccountActivityData } from "./useOwnAccountActivityData";

interface OwnAccountActivityViewProps {
  /** 当前签名账户地址；未连接时 undefined。 */
  readonly address: Address | undefined;
  readonly kind: AccountActivityKind;
  /** 宿主：交易页 / Portfolio（定 Market「Active」与历史表 View All，见 `ownAccountActivityConfig`）。 */
  readonly host: OwnAccountActivityHost;
  /** 宿主追加在标准 tab 之后的额外 tab（Portfolio：Interest / Deposits & Withdrawals）；选中写同一个 tab 偏好 key。 */
  readonly extraTabs?: ReadonlyArray<AccountActivityExtraTab>;
  /** 首屏选中的 tab（Portfolio 的 `?tab=` 深链）；缺省读浏览器偏好。 */
  readonly initialTab?: string | undefined;
  /** tab 实际切换后回调（Portfolio 用它回写 `?tab=`，replace 不堆历史）。 */
  readonly onActiveTabChange?: (value: string) => void;
}

export function OwnAccountActivityView({
  address,
  kind,
  host,
  extraTabs,
  initialTab,
  onActiveTabChange,
}: OwnAccountActivityViewProps): JSX.Element {
  const config = ownAccountActivityConfig(kind, host);
  const defaultPreferences = DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES;
  const state = useAccountActivityViewState({
    config,
    initialTab,
    defaultTab: defaultActivityTabFor(host, kind),
    ...(extraTabs ? { extraTabs: extraTabs.map((tab) => tab.value) } : {}),
  });
  // 回调只在值真的被接受时才触发——未配置的值会被 state.selectTab 静默忽略，不该跟着回写 URL。
  const acceptedTabs = new Set<string>([
    ...config.tabs.map((entry) => entry.tab),
    ...(extraTabs?.map((tab) => tab.value) ?? []),
  ]);
  const selectTab = onActiveTabChange
    ? (value: string): void => {
        state.selectTab(value);
        if (acceptedTabs.has(value)) onActiveTabChange(value);
      }
    : state.selectTab;
  const data = useOwnAccountActivityData(address, kind, {
    activeTab: state.activeTab,
    twapSubTab: state.twapSubTab,
    fundingScope: config.fundingScope ?? "recent",
    aggregateFills: effectiveAccountActivityPreferences(
      state.preferences,
      config,
      defaultPreferences,
    ).tables.tradeHistory.aggregate,
  });
  return (
    <AccountActivityView
      address={address}
      data={data}
      state={{ ...state, selectTab }}
      config={config}
      {...(extraTabs ? { extraTabs } : {})}
    />
  );
}
