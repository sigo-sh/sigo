// Portfolio 14D Volume / Fees 行 + Volume History sheet + Fees 屏的同一份读（SIGLA-1063 / SIGLA-788）—— HL `userFees`
// 一条查询的三态收口。
//
// 口径与 web `PortfolioRoutePage` 逐位一致：卡片 = `projectUserFeeOverview().rollingVolumeUsdc`，
// 费率 = `projectUserFeeOverview().perps / .spot`（HL 生效费率，staking 折扣协议已含、referral 折扣由 ACL 叠加），
// sheet = `projectDailyUserVolumeHistory`（最近 14 个已结束 UTC 日）、Fees 屏档位表 = `projectUserFeeTiers`；投影都在 `@sigla/perps`，
// 壳只做三态路由与格式化。
//
// 🔑 「今天」取查询的 `dataUpdatedAt`，不取渲染时的 `new Date()`：判「已结束 UTC 日」的基准是**这份
// 数据被拉下来的时刻**——HL 回的 `dailyUserVlm` 含拉取当日的未结束行，用拉取时刻切掉它才对得上；
// 渲染期读时钟还会让同一份数据跨零点重渲染时换一套行。
//
// 🔒 「没读到」不说成 0：首次加载中 = loading、失败且无缓存 = error（带 retry）；有缓存时后台
// refetch 失败仍展示缓存（与账户摘要 degraded 不同，费率档成交量按日结算、缓存不会误导）。
import type BigNumber from "bignumber.js";

import {
  useUserFees,
  type DailyUserVolumeHistory,
  type UserFeeRates,
  type UserFeeTiers,
} from "@sigla/perps";
import { projectUserFeeReadModel } from "@sigla/perps/shell";
import type { Address, MarketDataDemand } from "@sigla/shared-kernel";

export type VolumeHistoryRead =
  | { readonly kind: "loading" }
  | { readonly kind: "error"; readonly retry: () => void; readonly isRetrying: boolean }
  | {
      readonly kind: "ready";
      /** HL 未回 `dailyUserVlm` 时缺席——印 `--`，不臆造 0。 */
      readonly rollingVolumeUsdc: BigNumber | undefined;
      readonly perps: UserFeeRates;
      readonly spot: UserFeeRates;
      readonly history: ReadonlyArray<DailyUserVolumeHistory>;
      /** 档位表 / 当前档 / 折扣投影（SIGLA-1158）；响应没带 `feeSchedule` 时缺席——Fees 屏不画那几块。 */
      readonly tiers: UserFeeTiers | undefined;
    };

export function useVolumeHistoryRead(
  address: Address,
  demand: MarketDataDemand,
): VolumeHistoryRead {
  const userFees = useUserFees(address, demand);
  const { data } = userFees;
  const fetchedAt = new Date(userFees.dataUpdatedAt);
  const { overview, tiers, volumeHistory } = projectUserFeeReadModel(data, fetchedAt);

  if (data === undefined || overview === undefined) {
    if (userFees.isError) {
      return {
        kind: "error",
        retry: () => void userFees.refetch(),
        isRetrying: userFees.isFetching,
      };
    }
    return { kind: "loading" };
  }

  return {
    kind: "ready",
    rollingVolumeUsdc: overview.rollingVolumeUsdc,
    perps: overview.perps,
    spot: overview.spot,
    history: volumeHistory,
    tiers,
  };
}
