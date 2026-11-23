// 余额列表的手势刷新通道（SIGLA-1060）—— 壳的 Assets 子视图下拉刷新消费它。
//
// 余额行（`usePortfolioActivity().activity.balances`）由两条来源合成：spot 账户帧（数量）+ spot
// mark（估值），外加 spot meta 拓扑（Contract 身份）。后两者是 WS 推价 / 拓扑轮询、无可刷之物，
// 故手势只刷前者。🔒 不扇出到账户活动的其余来源
// （挂单 / 成交 / 历史表 / 账户摘要各有自己的通道）——「这份读由哪几条组成」归 context，
// 壳自己挑来源刷会漂。
import type { Address } from "@sigla/shared-kernel";
import { useRefreshSpotAccount } from "@sigla/spot";

import { usePullRefreshFlight, type PullRefreshFlight } from "./usePullRefreshFlight";

export type PortfolioBalancesRefresh = PullRefreshFlight;

export function usePortfolioBalancesRefresh(user: Address | undefined): PortfolioBalancesRefresh {
  const refreshSpotAccount = useRefreshSpotAccount(user);
  // 失败不外抛：成败由余额读自己的状态（`balancesStatus`）去说，手势只管「这一发落地了没有」。
  return usePullRefreshFlight(() => refreshSpotAccount().catch(() => undefined));
}
