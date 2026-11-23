import { Trans } from "@lingui/react/macro";

import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { useStakingActionTable, useValidators } from "@sigla/staking";

import { useLocaleLang } from "@/platform/i18n/localeStore";

import { ActionHistoryTable } from "../ActionHistoryTable";
import { StakingFullPage } from "../StakingFullPage";
import { StakingTablePagination } from "../StakingTablePagination";
import { pageSlice } from "../stakingTableView";
import { useStakingTablePagination } from "../useStakingTablePagination";
import { useStakingHistoryRead } from "./useStakingHistoryRead";

export function ActionHistoryPage(): React.ReactElement {
  const locale = useLocaleLang();
  const validators = useValidators(ACTIVE_MARKET_DATA_DEMAND);
  const { data, emptyState } = useStakingHistoryRead();
  const { rows, sort, onSortChange } = useStakingActionTable(
    data?.actions ?? [],
    validators.data ?? [],
  );
  const pagination = useStakingTablePagination(rows.length);
  return (
    <StakingFullPage title={<Trans>Staking Action History</Trans>}>
      <div>
        <ActionHistoryTable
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
