/**
 * fetchWithdrawalQuote — 提现前的报价（`POST bridge.polymarket.com/quote`）。
 *
 * 🔴 **它是纯读、纯展示**：`POST /withdraw` 不吃 `quoteId` ⇒ 报价既不是承诺、也无处设滑点。
 * 调用方**绝不许**拿它的失败去禁用提交（ADR-0082 决策 8）。
 *
 * 🔴 **源恒为 Polygon 上的 pUSD**：钱是从用户的账户合约里出去的，那个账户只在 Polygon 上。
 *
 * React-free（infrastructure 层铁律）。
 */
import { polygon } from "viem/chains";

import type { WithdrawalDestination } from "../../domain/entities/WithdrawalAddress";
import type { WithdrawalQuote } from "../../domain/entities/WithdrawalQuote";
import { toPusdBaseUnits } from "../../domain/value-objects/pusd";
import { PUSD_ADDRESS } from "../chain/PolygonChainReader";
import { bridgeClient } from "./bridgeClient";
import type { BridgeQuoteDto } from "./bridgeDto";
import { mapWithdrawalQuote } from "./mapWithdrawalQuote";

export interface FetchWithdrawalQuoteOptions {
  readonly destination: WithdrawalDestination;
  /** 提现额，human 单位 pUSD（换算在此内部一次做掉）。 */
  readonly amountPusd: string;
  /** 目标币精度——`estToTokenBaseUnit` 按它归一，**不是** pUSD 的 6 位。 */
  readonly toTokenDecimals: number;
  readonly signal?: AbortSignal;
}

/** 报价映射不出来（上游缺字段）→ `null`：**不编数字**，UI 那两行置「—」即可。 */
export async function fetchWithdrawalQuote(
  options: FetchWithdrawalQuoteOptions,
): Promise<WithdrawalQuote | null> {
  const { destination, amountPusd, toTokenDecimals, signal } = options;

  const dto = await bridgeClient
    .post("quote", {
      json: {
        fromChainId: String(polygon.id),
        fromTokenAddress: PUSD_ADDRESS,
        fromAmountBaseUnit: toPusdBaseUnits(amountPusd).toString(),
        toChainId: destination.chainId,
        toTokenAddress: destination.tokenAddress,
        recipientAddress: destination.recipient,
      },
      ...(signal ? { signal } : {}),
    })
    .json<BridgeQuoteDto>();

  return mapWithdrawalQuote(dto, toTokenDecimals);
}
