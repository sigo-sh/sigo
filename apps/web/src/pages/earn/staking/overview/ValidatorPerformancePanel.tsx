import { useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { Download } from "lucide-react";

import {
  useStakingActionTable,
  useStakingRewardTable,
  type Delegation,
  type StakingAction,
  type StakingRewardEntry,
  type Validator,
} from "@sigla/staking";
import { downloadCsv } from "@sigla/uikit/lib/csv";
import { Button } from "@sigla/uikit/ui/button";
import { toast } from "@sigla/uikit/ui/sonner";
import { Tabs, TabsList, TabsTrigger } from "@sigla/uikit/ui/tabs";

import { useLocaleLang } from "@/platform/i18n/localeStore";
import { useLocalizedPath } from "@/platform/routing/useLocalizedPath";

import { ActionHistoryTable } from "../ActionHistoryTable";
import { RewardHistoryTable } from "../RewardHistoryTable";
import { StakingReadFeedback, type StakingReadState } from "../StakingReadFeedback";
import { StakingTablePagination } from "../StakingTablePagination";
import { DEFAULT_STAKING_PAGE_SIZE, pageSlice } from "../stakingTableView";
import { useValidatorPerformance } from "../useValidatorPerformance";
import { ValidatorPerformanceView } from "../ValidatorPerformanceView";

type PanelTab = "validators" | "rewards" | "actions";

interface ValidatorPerformancePanelProps {
  readonly readStates: {
    readonly validators: StakingReadState;
    readonly history: StakingReadState;
  };
  readonly validators: readonly Validator[];
  readonly delegations: readonly Delegation[];
  readonly rewards: readonly StakingRewardEntry[];
  readonly actions: readonly StakingAction[];
  readonly showYourStake: boolean;
  readonly onSelectValidator?: ((address: string) => void) | undefined;
}

/**
 * 三张表 + 统计窗口选择器。
 *
 * 窗口默认 **7D**(官方默认 week);切窗口换的是 Uptime / Est. APR 两列的数字,
 * 「N/A」由 `projectValidatorRows` 的样本齐位判据给出,壳里不自造兜底。
 */
export function ValidatorPerformancePanel({
  readStates,
  validators,
  delegations,
  rewards,
  actions,
  showYourStake,
  onSelectValidator,
}: ValidatorPerformancePanelProps): React.ReactElement {
  const { t } = useLingui();
  const locale = useLocaleLang();
  const localize = useLocalizedPath();
  const validatorView = useValidatorPerformance(validators, delegations);
  const [tab, setTab] = useState<PanelTab>("validators");
  const rewardTable = useStakingRewardTable(rewards);
  const actionTable = useStakingActionTable(actions, validators);
  const [pageIndex, setPageIndex] = useState(0);
  const pageSize = DEFAULT_STAKING_PAGE_SIZE;

  const total =
    tab === "validators"
      ? validatorView.rows.length
      : tab === "rewards"
        ? rewardTable.rows.length
        : actionTable.rows.length;
  const safePageIndex = Math.min(pageIndex, Math.max(0, Math.ceil(total / pageSize) - 1));

  const readState = readStates.history;
  const emptyState =
    readState.isError || readState.isLoading ? (
      <StakingReadFeedback
        state={readState}
        loadingMessage={t`Loading staking history…`}
        errorMessage={t`Staking history is unavailable.`}
      />
    ) : undefined;

  const switchTab = (next: PanelTab) => {
    setTab(next);
    setPageIndex(0);
  };

  const tabs = (
    <Tabs value={tab} onValueChange={(value) => switchTab(value as PanelTab)}>
      <TabsList>
        <TabsTrigger value="validators">
          <Trans>Validator Performance</Trans>
        </TabsTrigger>
        <TabsTrigger value="rewards">
          <Trans>Staking Reward History</Trans>
        </TabsTrigger>
        <TabsTrigger value="actions">
          <Trans>Staking Action History</Trans>
        </TabsTrigger>
      </TabsList>
    </Tabs>
  );

  if (tab === "validators") {
    return (
      <div className="bg-card rounded-container mt-2 p-3">
        <ValidatorPerformanceView
          view={validatorView}
          readState={readStates.validators}
          header={tabs}
          showYourStake={showYourStake}
          onSelectValidator={onSelectValidator}
          viewAllHref={localize("/staking/validatorPerformance")}
          pagination={{ pageIndex, pageSize, onPageIndexChange: setPageIndex }}
        />
      </div>
    );
  }

  return (
    <div className="bg-card rounded-container mt-2 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {tabs}
        <Button
          type="button"
          variant="secondary"
          size="small"
          leftIcon={<Download className="size-3.5" />}
          onClick={() => {
            const { csv } = tab === "rewards" ? rewardTable : actionTable;
            downloadCsv(csv.build(locale), csv.fileName);
            toast.success(t`Exported to CSV`);
          }}
        >
          <Trans>Export CSV</Trans>
        </Button>
      </div>
      <div className="mt-3">
        {tab === "rewards" ? (
          <RewardHistoryTable
            emptyState={emptyState}
            rows={pageSlice(rewardTable.rows, safePageIndex, pageSize)}
            sort={rewardTable.sort}
            onSortChange={rewardTable.onSortChange}
            locale={locale}
          />
        ) : (
          <ActionHistoryTable
            emptyState={emptyState}
            rows={pageSlice(actionTable.rows, safePageIndex, pageSize)}
            sort={actionTable.sort}
            onSortChange={actionTable.onSortChange}
            locale={locale}
          />
        )}
      </div>
      <div className="flex items-center justify-end gap-3">
        <a
          href={localize(tab === "rewards" ? "/staking/rewardHistory" : "/staking/actionHistory")}
          className="text-primary text-label mr-auto pt-2 hover:underline"
        >
          <Trans>View All</Trans>
        </a>
        <StakingTablePagination
          total={total}
          pageIndex={safePageIndex}
          pageSize={pageSize}
          onPageIndexChange={setPageIndex}
        />
      </div>
    </div>
  );
}
