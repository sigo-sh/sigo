/**
 * useWithdrawalQuote — 「我最终能收到多少目标币 / 费用花在哪 / 大概多久到」。
 *
 * 🔴 **失败不阻断提交**（ADR-0082 决策 8）：`POST /withdraw` 不吃 `quoteId` ⇒ 报价纯展示、不参与执行，
 * 也无处设滑点（换币发生在钱到桥之后）。拿它当闸 = 拿供应商故障惩罚用户，本 hook 因此**不暴露
 * 任何 `canSubmit` 之类的东西**——它只回答「有没有报价可显示」。
 *
 * **四项齐了才打**（金额 / 币 / 链 / 收款地址）：`recipientAddress` 是必填入参，缺一项就不该发请求。
 * **debounce**：用户在金额框里打字会一秒钟改好几次，每一次都打一发报价既吵又慢。
 *
 * 平台中立（headless 层）：零 JSX、零 web 专属 API，两壳共用。
 */
import { useEffect, useState } from "react";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";

import type { WithdrawalDestination } from "../../../domain/entities/WithdrawalAddress";
import type { WithdrawalQuote } from "../../../domain/entities/WithdrawalQuote";
import { fetchWithdrawalQuote } from "../../../infrastructure/bridge/fetchWithdrawalQuote";

/** 打字停下来多久才去问价。350ms ≈ 一次停顿，短到感觉不出延迟、长到吃掉连续按键。 */
const QUOTE_DEBOUNCE_MS = 350;

export interface UseWithdrawalQuoteInput {
  /** 提现额（human 单位 pUSD 的字符串）；空 / 0 ⇒ 不问价。 */
  readonly amountPusd: string;
  /** 目的地；`null` = 币或链还没选齐 ⇒ 不问价。 */
  readonly destination: WithdrawalDestination | null;
  /** 目标币精度——到账额按它归一，**不是** pUSD 的 6 位。 */
  readonly toTokenDecimals: number | undefined;
}

/** `data === null` = 上游给了响应但报价映射不出来（两行置「—」）。 */
export type UseWithdrawalQuoteResult = UseQueryResult<WithdrawalQuote | null>;

export function useWithdrawalQuote({
  amountPusd,
  destination,
  toTokenDecimals,
}: UseWithdrawalQuoteInput): UseWithdrawalQuoteResult {
  // debounce 的是**入参**而不是请求：query key 由稳定下来的值组成 ⇒ React Query 的缓存/去重
  // 天然跟着走，不必自己管 timer 与在途请求的竞态。
  const debouncedAmount = useDebounced(amountPusd, QUOTE_DEBOUNCE_MS);

  const ready =
    destination !== null && toTokenDecimals !== undefined && Number(debouncedAmount) > 0;

  return useQuery({
    // 目的地整个进 key（React Query 的序列化是确定性的）：**三元组任何一项变了报价都作废**，
    // 逐字段摊开只会给「漏摊一个 ⇒ 换了目的地还在显示旧报价」留缝。
    // `toTokenDecimals` 同样进 key：同一笔线上值按不同精度归一是两个数量级不同的答案。
    queryKey: ["prediction", "withdrawal-quote", debouncedAmount, destination, toTokenDecimals],
    enabled: ready,
    // 报价是**时效性读**：它会随池子深度变，缓存久了就是在报一个过期的数（但也不必自动轮询——
    // 用户改任何一项都会换 key 重取）。
    staleTime: 30_000,
    // 失败不重试到天荒地老：它不阻断提交，快点把「—」显示出来比反复重试有用。
    retry: 1,
    queryFn: ({ signal }) =>
      fetchWithdrawalQuote({
        destination: destination as WithdrawalDestination,
        amountPusd: debouncedAmount,
        toTokenDecimals: toTokenDecimals as number,
        signal,
      }),
  });
}

/**
 * 把一个高频变化的值延后到「停下来之后」。
 *
 * ⚠️ 这是 useEffect 的**正当用途**（与外部系统 = 定时器同步），不是「派生进 state」：
 * 输出不是输入的函数，而是输入**加上时间**的函数。
 */
function useDebounced(value: string, delayMs: number): string {
  const [settled, setSettled] = useState(value);

  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);

  return settled;
}
