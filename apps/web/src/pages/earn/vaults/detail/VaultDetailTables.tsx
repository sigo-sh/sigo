import { Trans } from "@lingui/react/macro";
import { RefreshCw } from "lucide-react";

import { usePerpMarkets } from "@sigla/perps";
import { DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES } from "@sigla/portfolio/shell";
import { isValidAddress } from "@sigla/shared-kernel";
import { Button } from "@sigla/uikit/ui/button";
import {
  useVaultAccountState,
  useVaultFundingHistory,
  useVaultLedgerUpdates,
  useVaultOpenOrders,
  useVaultOrderHistory,
  useVaultTradeHistory,
  useVaultTwapActivity,
  type VaultDetail,
} from "@sigla/vaults";
import { projectVaultDepositors } from "@sigla/vaults/shell";

import {
  AccountActivityView,
  useAccountActivityViewState,
  type AccountActivityConfig,
  type AccountActivityExtraTab,
} from "@/account";

import { vaultAccountActivityData } from "./vaultAccountActivityData";
import { VaultDepositorsTable, VaultLedgerUpdatesTable } from "./VaultLedgerTables";

/**
 * vault 详情底部 = 共享账户活动表的只读视角（SIGLA-983）。各 tab 吃 Vault Account State
 * （Parent Vault 合并全部 Component Vault）；右侧控件按官方：Balances = Asset，Positions = Side + Market，
 * Open Orders / TWAP / Order History = Type + Side + Market，Trade History = Type + Side + Role + Market +
 * Aggregate，Funding History = Side + Market；vault 专属的 Deposits and Withdrawals / Depositors 无控件，作为
 * 额外 tab 追加在标准 tab 之后。tab 顺序同官方。流水表不学官方 30 行窗口，展示读到的全部记录
 * （编排决策 4；挂单与 Depositors 另有 HL 侧 100 条上限）。
 */
const VAULT_ACCOUNT_ACTIVITY_CONFIG: AccountActivityConfig = {
  mode: "readOnly",
  historyRowLimit: null,
  // Trade / Funding History 开放 Export（SIGLA-1308）；vault 没有对应的 Portfolio 全量页，不给 View All。
  historyFooter: { viewAll: false, export: true },
  // 官方 vault 页空态文案（SIGLA-1309 实测）；交易页 / Portfolio 不设此字段，文案不变。
  emptyStateText: {
    positions: <Trans>No open positions yet</Trans>,
    funding: <Trans>No funding distributions yet</Trans>,
    orderHistory: <Trans>No order history yet</Trans>,
  },
  tabs: [
    { tab: "balances", controls: ["asset"] },
    { tab: "positions", controls: ["side", "market"] },
    { tab: "orders", controls: ["type", "side", "market"] },
    { tab: "twap", controls: ["type", "side", "market"] },
    { tab: "tradeHistory", controls: ["type", "side", "role", "market", "aggregate"] },
    { tab: "funding", controls: ["side", "market"] },
    { tab: "orderHistory", controls: ["type", "side", "market"] },
  ],
};

/** vault 专属 tab；value 不得与标准 tab 重名。 */
const VAULT_EXTRA_TABS = ["vault-deposits-withdrawals", "vault-depositors"] as const;

function VaultAccountStateError({ onRetry }: { readonly onRetry: () => void }): React.ReactElement {
  return (
    <div
      className="border-border text-muted-foreground text-label flex items-center justify-between gap-3 border-b px-3 py-2"
      data-testid="vault-account-state-error"
    >
      <Trans>Something went wrong fetching this data.</Trans>
      <Button
        type="button"
        variant="secondary"
        size="small"
        leftIcon={<RefreshCw className="size-3.5" />}
        onClick={onRetry}
      >
        <Trans>Retry</Trans>
      </Button>
    </div>
  );
}

export function VaultDetailTables({
  detail,
}: {
  readonly detail: VaultDetail;
}): React.ReactElement {
  const defaultPreferences = DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES;
  const vaultAddress = isValidAddress(detail.id) ? detail.id : undefined;
  const viewState = useAccountActivityViewState({
    config: VAULT_ACCOUNT_ACTIVITY_CONFIG,
    defaultTab: "positions",
    // tab 与各表排序跟交易页共用同一份浏览器偏好（官方口径）；筛选 / Aggregate 维持会话内，
    // 从契约默认偏好起步（SIGLA-1307）。
    persist: "tabAndOrdering",
    initialPreferences: defaultPreferences,
    extraTabs: VAULT_EXTRA_TABS,
  });
  const accountState = useVaultAccountState(detail);
  const openOrders = useVaultOpenOrders(detail);
  const orderHistory = useVaultOrderHistory(detail, {
    enabled: viewState.activeTab === "orderHistory",
  });
  // vault 读把 History 与 Fill History 绑在同一个开关上（context 契约），这里只能做到「停在 Active 子表
  // 时两张都不拉」；分开门控要改 `useVaultTwapActivity` 的签名（两壳共用）。
  const twap = useVaultTwapActivity(detail, {
    historyEnabled: viewState.activeTab === "twap" && viewState.twapSubTab !== "active",
  });
  const tradeHistory = useVaultTradeHistory(detail, {
    enabled: viewState.activeTab === "tradeHistory",
    // 本页挂了 Aggregate 控件且不持久化：偏好即用户在本页的选择。
    aggregate: viewState.preferences.tables.tradeHistory.aggregate,
  });
  const fundingHistory = useVaultFundingHistory(detail, {
    enabled: viewState.activeTab === "funding",
  });
  const ledgerUpdates = useVaultLedgerUpdates(detail, {
    enabled: viewState.activeTab === "vault-deposits-withdrawals",
  });
  const perpMarkets = usePerpMarkets();
  // 任一 Vault Account State 读失败：顶部错误条 + 一键重取失败的那几张，不把失败伪装成空表。
  const failedReads = [
    accountState,
    orderHistory,
    twap.history,
    twap.sliceFills,
    tradeHistory,
    fundingHistory,
    ledgerUpdates,
  ].filter((read) => read.isError);
  const depositors = projectVaultDepositors(detail.followers);
  const activityData = vaultAccountActivityData(vaultAddress, {
    accountState,
    openOrders,
    orderHistory,
    tradeHistory,
    fundingHistory,
    twap,
    perpMarkets: {
      byCoin: new Map(perpMarkets.markets.map((market) => [market.coin, market])),
      isLoading: perpMarkets.isLoading,
    },
  });
  const extraTabs: ReadonlyArray<AccountActivityExtraTab> = [
    {
      value: "vault-deposits-withdrawals",
      testId: "tab-vault-deposits-withdrawals",
      label: <Trans>Deposits and Withdrawals</Trans>,
      content: <VaultLedgerUpdatesTable read={ledgerUpdates} />,
    },
    {
      value: "vault-depositors",
      testId: "tab-vault-depositors",
      label: (
        <>
          <Trans>Depositors</Trans>
          {` (${depositors.countLabel})`}
        </>
      ),
      content: <VaultDepositorsTable view={depositors} />,
    },
  ];

  return (
    // 表格区限高 350px（官方）内部滚动：40px tab 栏 + 1px 底线 + 350px 表格视口。
    <section
      className="bg-card rounded-container flex h-[391px] flex-col overflow-hidden"
      data-testid="vault-account-activity"
    >
      {failedReads.length > 0 && (
        <VaultAccountStateError
          onRetry={() => {
            failedReads.forEach((read) => read.refetch());
          }}
        />
      )}
      <div className="min-h-0 flex-1">
        <AccountActivityView
          address={vaultAddress}
          data={activityData}
          state={viewState}
          config={VAULT_ACCOUNT_ACTIVITY_CONFIG}
          extraTabs={extraTabs}
        />
      </div>
    </section>
  );
}
