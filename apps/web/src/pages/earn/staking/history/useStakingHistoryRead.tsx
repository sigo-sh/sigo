import { useLingui } from "@lingui/react/macro";

import { useMasterAddress } from "@sigla/account";
import { ACTIVE_MARKET_DATA_DEMAND, asAddress } from "@sigla/shared-kernel";
import { useStakingOverview } from "@sigla/staking";

import { StakingReadFeedback } from "../StakingReadFeedback";

/** 访客沿用原空态；只有无缓存初读才占位或报错，缓存继续展示。 */
export function useStakingHistoryRead() {
  const { t } = useLingui();
  const masterAddress = useMasterAddress();
  const address = masterAddress ? asAddress(masterAddress.toLowerCase()) : undefined;
  const overview = useStakingOverview(address, ACTIVE_MARKET_DATA_DEMAND);
  const isUnknown = address !== undefined && overview.data === undefined;
  const readState = {
    isLoading: isUnknown && overview.isPending,
    isError: isUnknown && overview.isError,
    onRetry: () => void overview.refetch(),
  };
  const emptyState =
    readState.isLoading || readState.isError ? (
      <StakingReadFeedback
        state={readState}
        loadingMessage={t`Loading staking history…`}
        errorMessage={t`Staking history is unavailable.`}
      />
    ) : undefined;
  return { data: overview.data, emptyState };
}
