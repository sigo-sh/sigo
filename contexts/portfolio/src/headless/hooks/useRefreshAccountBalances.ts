// 资金动作的写后回读（C5）—— 提现 / Unit 提现 / Perps⇄Spot 划转 / Core token send 落地后，壳调这一个。
//
// 一笔资金动作改的是账户级余额：perps 账户摘要（withdrawable / 保证金）、spot 余额、以及本 context
// 的资金历史投影（账户价值历史 / 非 funding 账本）。「这笔写影响哪几份读」归这里——此前两壳各在
// ~12 处手写 perps + spot 组合、漏一份即该壳不刷（web 提现、web Core token send 的 perps 腿），
// 还有一处裸写 `["portfolio"]` key。
//
// 🔒 只回读，不判成败：成败由各读自己的状态去说；一条失败不挡其余（allSettled）。
// 🔒 perps 走「全部地址」射程：提现 / 划转发生时 vault 详情、跨账户活动等其他地址分片可能也在缓存里，
//    与旧实现按 key 前缀 invalidate 的射程一致；spot 按该地址（未就绪 ⇒ no-op）。
import { useQueryClient } from "@tanstack/react-query";

import { useRefreshPerpsAccounts } from "@sigla/perps";
import type { Address } from "@sigla/shared-kernel";
import { useRefreshSpotAccount } from "@sigla/spot";

/** portfolio 自有读的 query key 命名空间（`usePortfolioHistory` / `usePortfolioActivity`）。 */
const PORTFOLIO_READS_KEY = ["portfolio"] as const;

export function useRefreshAccountBalances(address: Address | undefined): () => Promise<void> {
  const queryClient = useQueryClient();
  const refreshPerpsAccounts = useRefreshPerpsAccounts();
  const refreshSpotAccount = useRefreshSpotAccount(address);
  return async () => {
    await Promise.allSettled([
      refreshPerpsAccounts(["account"]),
      refreshSpotAccount(),
      queryClient.invalidateQueries({ queryKey: PORTFOLIO_READS_KEY }),
    ]);
  };
}
