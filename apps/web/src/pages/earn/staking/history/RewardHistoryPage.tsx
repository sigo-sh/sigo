import { Trans } from "@lingui/react/macro";

import { useStakingRewardTable } from "@sigla/staking";

import { useLocaleLang } from "@/platform/i18n/localeStore";

import { RewardHistoryTable } from "../RewardHistoryTable";
import { StakingFullPage } from "../StakingFullPage";
import { StakingTablePagination } from "../StakingTablePagination";
import { pageSlice } from "../stakingTableView";
import { useStakingTablePagination } from "../useStakingTablePagination";
import { useStakingHistoryRead } from "./useStakingHistoryRead";

export function RewardHistoryPage(): React.ReactElement {
  const locale = useLocaleLang();
  const { data, emptyState } = useStakingHistoryRead();
  const { rows, sort, onSortChange } = useStakingRewardTable(data?.rewards ?? []);
  const pagination = useStakingTablePagination(rows.length);
  return (
    <StakingFullPage title={<Trans>Staking Reward History</Trans>}>
      <div>
        <RewardHistoryTable
          rows={pageSlice(rows, pagination.pageIndex, pagination.pageSize)}
          sort={sort}
          onSortChange={onSortChange}
          locale={locale}
          emptyState={emptyState}
        />
      </div>
      <StakingTablePagination {...pagination} total={rows.length} />
    </StakingFullPage>
  );
}
