// Outcome 交易面「Open Orders」的读装配：账户全部 Outcome 挂单（不混 perps / spot）。
//
// 数据源 = `@sigla/portfolio` 的跨市场挂单投影（与 History / Account 同一份行），不另起订单状态；
// 「仅当前市场」走投影的共享身份键（`outcome:<outcomeId>`），口径与持仓一致：question 覆盖名下全部 slot
// （`activeOutcomeMarketKeys`），不按标题匹配。
// 本面是视图态过滤，不读写 History 屏那份持久化偏好（否则会改掉用户在 History 里选好的筛选）。
import {
  useAccountActivity,
  type AccountHistoryRead,
  type AccountOpenOrderRow,
} from "@sigla/portfolio";
import { projectAccountOpenOrders } from "@sigla/portfolio/shell";
import type { Address } from "@sigla/shared-kernel";

import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";

export type OutcomeOpenOrderRow = Extract<AccountOpenOrderRow, { type: "outcomes" }>;

export interface OutcomeOpenOrdersRead {
  /** 读状态：零行只有 `ready` 才是真空态；`loading` / `error` 不许印「没有挂单」。 */
  readonly state: AccountHistoryRead<AccountOpenOrderRow>["kind"];
  /** 过滤后的可见行（计数、列表、空态同源）。 */
  readonly rows: ReadonlyArray<OutcomeOpenOrderRow>;
  /** `error` / `degraded` 时的重试入口。 */
  readonly retry: (() => void) | undefined;
}

export function useOutcomeOpenOrdersRead(
  address: Address | undefined,
  onlyActiveMarket: boolean,
): OutcomeOpenOrdersRead {
  const activity = useAccountActivity(address, {
    surface: "outcome",
    screenDemand: useScreenDemand(),
    // 本面只要挂单：三张历史表全关，`aggregateFills` 是「不要 fills」的那根杆（同 useOpenOrdersProjection）。
    aggregateFills: true,
    demand: { orderHistory: false, tradeHistory: false, fundingHistory: false },
  });
  const read = activity.openOrdersRead;
  const sourceRows = read.kind === "ready" || read.kind === "degraded" ? read.rows : [];
  const { visibleRows } = projectAccountOpenOrders({
    rows: sourceRows,
    filter: {
      type: "outcomes",
      side: "all",
      market: onlyActiveMarket ? "active" : "all",
      activeMarketKeys: activity.activeOutcomeMarketKeys,
    },
    hasActiveFilters: onlyActiveMarket,
    ordering: null,
  });
  return {
    state: read.kind,
    rows: visibleRows.filter((row): row is OutcomeOpenOrderRow => row.type === "outcomes"),
    retry: read.kind === "error" || read.kind === "degraded" ? read.retry : undefined,
  };
}
