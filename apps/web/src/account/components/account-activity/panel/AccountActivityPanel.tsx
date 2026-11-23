/** AccountActivityView 私有的 tab panel 组合。 */
import type { JSX, ReactNode } from "react";
import { Trans } from "@lingui/react/macro";

import { FlatTabsList } from "@sigla/uikit/ui/flat";
import { Tabs, TabsContent, TabsTrigger } from "@sigla/uikit/ui/tabs";

import type { ActivityTabValue } from "./useAccountActivityTab";

// 面板内自滚；溢出时滚动条常驻（不随 macOS 浮层条自动隐藏）。
const SCROLLABLE_TAB = "scrollbar-persistent min-h-0 flex-1 overflow-auto";

const TAB_LABELS: Readonly<Record<ActivityTabValue, ReactNode>> = {
  balances: <Trans>Balances</Trans>,
  positions: <Trans>Positions</Trans>,
  outcomes: <Trans context="market-kind">Outcomes</Trans>,
  orders: <Trans>Open Orders</Trans>,
  twap: <Trans>TWAP</Trans>,
  chase: <Trans>Chase</Trans>,
  tradeHistory: <Trans>Trade History</Trans>,
  funding: <Trans>Funding History</Trans>,
  orderHistory: <Trans>Order History</Trans>,
};

const TAB_TEST_IDS: Readonly<Record<ActivityTabValue, string>> = {
  balances: "tab-balances",
  positions: "tab-positions",
  outcomes: "tab-outcomes",
  orders: "tab-orders",
  twap: "tab-twap",
  chase: "tab-chase",
  tradeHistory: "tab-trade-history",
  funding: "tab-funding-history",
  orderHistory: "tab-order-history",
};

/** 宿主配置的一个标准 tab：顺序即渲染顺序。 */
export interface AccountActivityPanelTab {
  readonly tab: ActivityTabValue;
  /** 计数徽标；0 或缺省不显示。 */
  readonly count?: number;
  /** 计数只是下限（数据源被截断）：印 `(n+)`，如 vault 挂单 `(100+)`。 */
  readonly countIsLowerBound?: boolean;
  readonly content: ReactNode;
}

/** 宿主追加在标准 tab 之后的额外 tab（Portfolio：Interest / Deposits & Withdrawals）。 */
export interface AccountActivityExtraTab {
  /** 不得与标准 tab 重名。 */
  readonly value: string;
  readonly label: ReactNode;
  readonly testId: string;
  readonly content: ReactNode;
}

export interface AccountActivityPanelModel {
  /** 标准 tab 或某个额外 tab 的 value。 */
  readonly activeTab: string;
  readonly isMobile: boolean;
  readonly extra: ReactNode;
  readonly tabs: ReadonlyArray<AccountActivityPanelTab>;
  readonly extraTabs: ReadonlyArray<AccountActivityExtraTab>;
  readonly selectTab: (value: string) => void;
}

export function AccountActivityPanel({ model }: { model: AccountActivityPanelModel }): JSX.Element {
  return (
    <Tabs
      value={model.activeTab}
      onValueChange={model.selectTab}
      className="flex h-full min-h-0 flex-col gap-0"
      data-testid="bottom-tabs-content"
    >
      <FlatTabsList
        variant="trade"
        className="px-3"
        extra={model.isMobile ? undefined : model.extra}
        data-testid="account-activity-tab-list"
      >
        {model.tabs.map(({ tab, count = 0, countIsLowerBound = false }) => {
          return (
            <TabsTrigger key={tab} value={tab} data-testid={TAB_TEST_IDS[tab]}>
              {TAB_LABELS[tab]}
              {/* 稿：计数是纯文本「Positions (4)」，随 trigger 字色，不做胶囊 */}
              {count > 0 && ` (${String(count)}${countIsLowerBound ? "+" : ""})`}
            </TabsTrigger>
          );
        })}
        {model.extraTabs.map((tab) => (
          <TabsTrigger key={tab.value} value={tab.value} data-testid={tab.testId}>
            {tab.label}
          </TabsTrigger>
        ))}
      </FlatTabsList>
      {model.isMobile && model.extra && (
        <div className="border-border flex items-center justify-end gap-3 border-b px-3 py-2">
          {model.extra}
        </div>
      )}
      {model.tabs.map(({ tab, content }) => (
        <TabsContent key={tab} value={tab} className={SCROLLABLE_TAB}>
          {content}
        </TabsContent>
      ))}
      {model.extraTabs.map((tab) => (
        <TabsContent key={tab.value} value={tab.value} className={SCROLLABLE_TAB}>
          {tab.content}
        </TabsContent>
      ))}
    </Tabs>
  );
}
