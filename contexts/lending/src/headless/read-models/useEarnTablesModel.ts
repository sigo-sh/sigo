import { useAccountMode } from "@sigla/account";
import { usePlatformRuntime } from "@sigla/runtime-registry";
import type { Address, MarketDataDemand } from "@sigla/shared-kernel";

import {
  earnRepayActionKind,
  projectEarnActionCandidates,
  resolveEarnDefaultTokens,
} from "../../application/earnActionSession";
import type { EarnSpotBalance, LendingTokenMetadata } from "../../application/earnTables";
import { projectEarnTablesState } from "../../application/earnTablesState";
import { calculateLendingSummary } from "../../domain/calculators/lendingSummary";
import {
  earnActionDisabledReason,
  type EarnActionDisabledReason,
} from "../../domain/earnActionEligibility";
import { useLendingAccountState, useLendingReserves } from "../useLendingState";

/** 页头四动作各自需向用户说明的禁用原因（可用或官方只置灰不解释 ⇒ undefined）。 */
export interface EarnHeaderDisabledReasons {
  readonly supply: EarnActionDisabledReason | undefined;
  readonly withdraw: EarnActionDisabledReason | undefined;
  readonly borrow: EarnActionDisabledReason | undefined;
  readonly repay: EarnActionDisabledReason | undefined;
}

/** 壳从 `@sigla/spot` Published Language 取来的两份读态（Lending 不依赖 spot，由壳组合）。 */
export interface EarnTablesSpotInput {
  readonly tokens: {
    readonly data: ReadonlyArray<LendingTokenMetadata>;
    readonly isLoading: boolean;
    readonly isError: boolean;
  };
  readonly spotBalances: {
    readonly data: ReadonlyArray<EarnSpotBalance>;
    readonly isLoading: boolean;
    readonly isError: boolean;
  };
}

/**
 * Earn 页（web Lend tab / mobile Explore › Earn）借贷读模型，两壳共用一份装配：
 * reserves / 账户状态（`onView`：挂载与聚焦总回读）+ 账户模式 → 表格三态投影、动作候选、页头默认 token、
 * Repay 路由、汇总与页头禁用原因。网络级借款闸取自注入的 platform runtime（ADR-0165 §5）。
 * 多处同参调用由 React Query 按 queryKey 去重，不多发请求。
 */
export function useEarnTablesModel(
  input: EarnTablesSpotInput & {
    readonly address: Address | undefined;
    readonly demand: MarketDataDemand;
  },
) {
  const reserves = useLendingReserves("onView");
  const account = useLendingAccountState(input.address, "onView");
  const accountMode = useAccountMode(input.address, input.demand);
  const { network } = usePlatformRuntime();

  const { tables, view } = projectEarnTablesState({
    address: input.address,
    reserves,
    tokens: input.tokens,
    accountMode,
    account: account.data,
    spotBalances: input.spotBalances,
    manualBorrowEnabled: network.isManualBorrowEnabled(),
  });
  const candidates = projectEarnActionCandidates(tables, accountMode.data);
  const header = tables?.header;
  const headerDisabledReasons: EarnHeaderDisabledReasons | undefined =
    header === undefined
      ? undefined
      : {
          supply: earnActionDisabledReason(header.supply),
          withdraw: earnActionDisabledReason(header.withdraw),
          borrow: earnActionDisabledReason(header.borrow),
          repay: earnActionDisabledReason(header.repay),
        };

  return {
    reserves,
    account,
    accountMode,
    tables,
    view,
    candidates,
    /** 页头默认 token：Supply 取 USDC、Borrow 取协议序首个 Quote Reserve；无候选 ⇒ undefined。 */
    defaultTokens: resolveEarnDefaultTokens(candidates),
    /** Repay 两条路由按账户模式分派：PM 卖币还款 / 其余 borrowLend。 */
    repayKind: earnRepayActionKind(accountMode.data),
    summary: calculateLendingSummary(account.data, reserves.data),
    headerDisabledReasons,
  };
}
