/**
 * usePusdBalance — 读**任意一个地址**的 pUSD 余额（链上 `balanceOf`，免鉴权）。
 *
 * 🔴 **ADR-0065 砍 Cash 卡的理由已被证伪**：它当年记的是「链上 `balanceOf` 实测 whale proxy 也是 0」
 * ——地址没查错，**查错的是币种**。拿 USDC 去量一个以 **pUSD** 计价的账户当然是 0；同一地址的
 * pUSD 余额是 **12,689,119.11**（findings §3.3）。链上读 pUSD 免鉴权、任意地址可查
 * ⇒ `/balance-allowance` 要 L2 且不收 `user` 参数这条限制**绕得过去**。
 *
 * **与 `usePredictionAccount` 的余额分工**（两者都读 pUSD，但不是重复）：
 * - 本 hook = **一个地址的当前余额**，可高频刷新 —— Cash 卡 / 充值到账检测的数据源；
 * - `usePredictionAccount` = **5 个候选的一次普查**，用于选 active + 告知「别处还有钱」（07 票）。
 *
 * ⚠️ 本 hook 收的是**账户地址**（钱包），**不是 bridge 充值地址**——往 bridge 地址查余额毫无意义
 * （钱只在那儿过一道）。见 `BridgeAddress` 与 `PolymarketWallet` 的类型隔离（findings §7.5）。
 *
 * 平台中立（headless 层）：零 JSX、零 web 专属 API，两壳共用。
 */
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import type BigNumber from "bignumber.js";

import type { Address } from "@sigla/shared-kernel";

import { pusdUnitsToBalance } from "../../../domain/value-objects/pusd";
import { usePredictionRuntime } from "../../runtime/predictionRuntimeSlot";

/**
 * 充值期的刷新间隔。B 档实测跨链充值全程 **< 30 秒**（findings §9.2）⇒ 10s 足以让「钱到了」
 * 在用户还盯着页面时自然显形。
 */
const PUSD_REFETCH_MS = 10_000;

export interface UsePusdBalanceInput {
  /** 账户地址；`undefined` = 未就绪 ⇒ **不发请求**。 */
  readonly address: Address | undefined;
  /** 周期刷新（充值面开着时打开；只看余额时不必）。 */
  readonly refetch?: boolean;
}

export type UsePusdBalanceResult = UseQueryResult<BigNumber>;

/**
 * 查询 key 工厂——**别在别处手抄这个数组**。成交会改变买入力 ⇒ 提交路径要 invalidate 它
 * （`usePredictionSubmitOrder`），两处各写一份字面量迟早会漂成「刷了个不存在的 key」这种静默失效。
 */
export function pusdBalanceQueryKey(address: Address): readonly unknown[] {
  return ["prediction", "pusd-balance", address.toLowerCase()];
}

export function usePusdBalance({
  address,
  refetch = false,
}: UsePusdBalanceInput): UsePusdBalanceResult {
  const { chainReader } = usePredictionRuntime();
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- runtime 与 Provider 同寿；address 才是查询身份，实例不进持久查询 key
  return useQuery({
    queryKey: address === undefined ? ["prediction", "pusd-balance"] : pusdBalanceQueryKey(address),
    enabled: address !== undefined,
    queryFn: async () => {
      const [units] = await chainReader.readPusdBalances([address as Address]);
      // 归一走 domain 的唯一入口（精度常量只有一份，见 domain/value-objects/pusd.ts）。
      return pusdUnitsToBalance((units ?? 0n).toString());
    },
    refetchInterval: refetch ? PUSD_REFETCH_MS : false,
  });
}
