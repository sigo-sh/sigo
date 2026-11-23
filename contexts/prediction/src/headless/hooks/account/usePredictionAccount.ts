/**
 * usePredictionAccount — 由 owner EOA 解析出该用户的 Polymarket 账户集合（含 pUSD 余额）。
 *
 * 🔴 **零签名**：只要一个地址（ADR-0013 读身份侧）——连上钱包即有，**不等 `TradingSigner` /
 * Enable Trading**。查询 key 打在 owner 地址上。
 *
 * 🔴 **产出是集合不是单值**（ADR-0066 决策 1）：`active`（充值/下单的那个）+ `otherFunded`
 * （别处的钱，只告知）。返回单值会让多账户用户的钱在 UI 里凭空消失（findings §3.2）。
 *
 * 集合里的 `pusdBalance` 是**普查快照**，用于「别处还有没有钱」的告知（07 票）。
 * ⚠️ **到账检测不看它**——那走 `usePusdBalance`（单地址、可高频刷新）。两者都读 pUSD 但用途不同，
 * 见 `usePusdBalance` 文件头的分工说明。
 *
 * 平台中立（headless 层）：零 JSX、零 web 专属 API，两壳共用。
 */
import { useQuery, type UseQueryResult } from "@tanstack/react-query";

import type { Address } from "@sigla/shared-kernel";

import { resolvePredictionAccounts } from "../../../application/resolvePredictionAccounts";
import type { PredictionAccountSet } from "../../../domain/calculators/account/predictionAccounts";
import { usePredictionRuntime } from "../../runtime/predictionRuntimeSlot";

export interface UsePredictionAccountInput {
  /** owner EOA；`undefined` = 身份未就绪（未登录）⇒ **不发请求**。 */
  readonly owner: Address | undefined;
}

export type UsePredictionAccountResult = UseQueryResult<PredictionAccountSet>;

/**
 * ⚠️ **本 hook 刻意不周期刷新**：它是「这个 owner 有哪些账户」的**一次普查**（5 个地址 × 2 个事实），
 * 而那是个慢变量——账户地址是确定性推导出来的、永不变；`deployed` 只会翻一次。
 * **到账检测不靠它**：那条路走 `usePusdBalance({ refetch: true })`（单地址、高频、便宜）。
 * 把普查也架上定时器 = 每 10 秒 10 次公共 RPC 读，只为看一个不会变的东西。
 */
export function usePredictionAccount({
  owner,
}: UsePredictionAccountInput): UsePredictionAccountResult {
  const { chainReader } = usePredictionRuntime();
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- runtime 与 Provider 同寿；owner 才是查询身份，实例不进持久查询 key
  return useQuery({
    queryKey: ["prediction", "accounts", owner?.toLowerCase()],
    enabled: owner !== undefined,
    queryFn: () => resolvePredictionAccounts(chainReader, owner as Address),
  });
}
