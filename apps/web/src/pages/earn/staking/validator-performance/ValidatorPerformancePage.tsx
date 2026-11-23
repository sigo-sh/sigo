import { Trans } from "@lingui/react/macro";

import { useMasterAddress } from "@sigla/account";
import { ACTIVE_MARKET_DATA_DEMAND, asAddress } from "@sigla/shared-kernel";
import { useStakingOverview, useValidators } from "@sigla/staking";

import { StakingFullPage } from "../StakingFullPage";
import { useStakingTablePagination } from "../useStakingTablePagination";
import { useValidatorPerformance } from "../useValidatorPerformance";
import { ValidatorPerformanceView } from "../ValidatorPerformanceView";

/** 独立只读全页；未连钱包仍保留 Your Stake 列，由包根 null 值显示缺值。 */
export function ValidatorPerformancePage(): React.ReactElement {
  const masterAddress = useMasterAddress();
  const address = masterAddress ? asAddress(masterAddress.toLowerCase()) : undefined;
  const validators = useValidators(ACTIVE_MARKET_DATA_DEMAND);
  const overview = useStakingOverview(address, ACTIVE_MARKET_DATA_DEMAND);
  const view = useValidatorPerformance(validators.data ?? [], overview.data?.delegations ?? []);
  const pagination = useStakingTablePagination(view.rows.length);

  return (
    <StakingFullPage title={<Trans>Validator Performance</Trans>}>
      <ValidatorPerformanceView
        view={view}
        readState={{
          isLoading: validators.data === undefined && validators.isPending,
          isError: validators.data === undefined && validators.isError,
          onRetry: () => void validators.refetch(),
        }}
        showYourStake
        pagination={pagination}
      />
    </StakingFullPage>
  );
}
