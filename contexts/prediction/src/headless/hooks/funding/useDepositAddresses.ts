/**
 * useDepositAddresses — 拿到当前账户的四个 bridge 充值地址。
 *
 * 🔴 **只收 `PolymarketWallet` VO**（不是地址字符串）——「传错地址 = 静默丢钱」这条头号风险的类型闸，
 * 见 `fetchDepositAddresses`。正常传 `usePredictionAccount(...).data.active.wallet`。
 *
 * **地址幂等**（实测：同一账户重复调返回相同地址）⇒ 可随时展示、关掉页面回来仍是同一个
 * （PRD user story 19）。故 `staleTime: Infinity`：这不是「缓存一个会变的值」，而是**它本来就不会变**。
 *
 * ⚠️ **不重试 EOA 拒绝**：那是我们自己的防呆错误、不是网络故障，重试 100 次也还是同一个结果。
 *
 * 平台中立（headless 层）：零 JSX、零 web 专属 API，两壳共用。
 */
import { useQuery, type UseQueryResult } from "@tanstack/react-query";

import type { PolymarketWallet } from "../../../domain/entities/PolymarketWallet";
import {
  fetchDepositAddresses,
  PredictionEoaDepositTargetError,
  type DepositAddressesResult,
} from "../../../infrastructure/bridge/fetchDepositAddresses";

export interface UseDepositAddressesInput {
  /** 收款账户（应为 active account 的 wallet）；`undefined` = 账户未解析 ⇒ **不发请求**。 */
  readonly wallet: PolymarketWallet | undefined;
}

export type UseDepositAddressesResult = UseQueryResult<DepositAddressesResult>;

export function useDepositAddresses({
  wallet,
}: UseDepositAddressesInput): UseDepositAddressesResult {
  // key 取 `wallet.address` 而非 `wallet` 本身：钱包的 identity **就是**它的地址（同址即同钱包，
  // 见 `PolymarketWallet.equals`），而 VO 是每次解析都新建的类实例 —— 塞进 key 会让 key 每渲染一变，
  // 缓存与「地址幂等」这条卖点一起失效。
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- 见上：wallet 的 identity 是它的 address
  return useQuery({
    queryKey: ["prediction", "deposit-addresses", wallet?.address.toLowerCase()],
    enabled: wallet !== undefined,
    queryFn: ({ signal }) => fetchDepositAddresses({ wallet: wallet as PolymarketWallet, signal }),
    // 地址幂等 ⇒ 永不陈旧（不是缓存策略，是事实陈述）。
    staleTime: Infinity,
    retry: (failureCount, error) =>
      error instanceof PredictionEoaDepositTargetError ? false : failureCount < 2,
  });
}
