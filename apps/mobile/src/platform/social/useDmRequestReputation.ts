// 消息请求卡的信誉数据（ADR-0252 §4，SIGLA-2138）：公开用户卡给账户年龄与「是否公开交易表现」，
// 交易数据按地址直读 HL（交易员页同一份读模型，HL 为权威源）；金额只给档位，具体数值不出现在卡上。
// 与 web 同一条判定规则（`accountValueTierOf` 在 @sigla/social），这里只做两壳各自的接线。
import type BigNumber from "bignumber.js";

import { useAccountSummary } from "@sigla/perps";
import { usePortfolioHistory } from "@sigla/portfolio";
import { rangeSummaryOf } from "@sigla/portfolio/shell";
import {
  ACTIVE_MARKET_DATA_DEMAND,
  asAddress,
  isValidAddress,
  safeBN,
  type MarketDataDemand,
} from "@sigla/shared-kernel";
import type { AccountValueTier } from "@sigla/social";
import { accountValueTierOf } from "@sigla/social/shell";
import { usePublicUserProfile } from "@sigla/users";

import { publicUserSource } from "../users/publicUserSource";

export interface DmRequestReputation {
  /** 账户创建时刻（ISO，公开资料）；读不到为 null。 */
  readonly joinedAt: string | null;
  /** 近 30 日成交量（HL）；无成交 / 未公开 / 读失败为 undefined（不印 0 冒充）。 */
  readonly volume30d: BigNumber | undefined;
  /** 账户价值档位（只给档位）；读不到为 null。 */
  readonly accountValueTier: AccountValueTier | null;
  /** 对方关闭了「公开交易表现」：不展示交易数据，也不去读 HL。 */
  readonly statsPrivate: boolean;
}

export function useDmRequestReputation(
  userId: string,
  enabled = true,
  demand: MarketDataDemand = ACTIVE_MARKET_DATA_DEMAND,
): DmRequestReputation {
  const profile = usePublicUserProfile(publicUserSource(), userId, enabled && userId !== "");
  const wallet = profile.data?.walletAddress;
  const address = wallet !== undefined && isValidAddress(wallet) ? asAddress(wallet) : undefined;
  const account = useAccountSummary(address, demand);
  const history = usePortfolioHistory(address);
  const monthly = rangeSummaryOf(history.data, "30D");
  return {
    joinedAt: profile.data?.joinedAt ?? null,
    volume30d: monthly === undefined ? undefined : safeBN(monthly.volumeUsdc),
    accountValueTier:
      account.data === undefined ? null : accountValueTierOf(account.data.accountValue),
    statsPrivate: profile.data !== undefined && address === undefined,
  };
}
