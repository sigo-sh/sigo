/**
 * fetchTickSize — CLOB `GET /tick-size?token_id=…`：一个 token 的最小价格变动单位（下单价网格）。
 *
 * 无鉴权公共 GET → 走 ky + React Query（ADR-0011 + ADR-0065 E-1：读面单一 ky idiom，SDK 只服务 authed 写）。
 * **必取、不可假设**：官方明写「You should always fetch the tick size rather than assuming a value」，
 * 且「if the tick size changes and you continue using the old tick size, your orders will be rejected」。
 * 见 https://docs.polymarket.com/api-reference/market-data/get-tick-size
 */
import type BigNumber from "bignumber.js";

import { safeBN } from "@sigla/shared-kernel";

import { clobClient } from "./clobClient";
import type { TickSizeDto } from "./clobDto";

export interface FetchTickSizeOptions {
  /** clobTokenId（77 位大整数字符串，惰性透传、不解析为 number）。 */
  readonly tokenId: string;
  readonly signal?: AbortSignal;
}

/**
 * 返回该 token 的 tick（BigNumber）。响应缺字段 / 脏值 → `safeBN` 兜底 0，调用方按「tick 未到位」处理
 * （domain 侧 tick ≤ 0 一律不臆造网格）——**绝不回退到硬编码 0.01**，那正是官方警告的拒单来源。
 */
export async function fetchTickSize(options: FetchTickSizeOptions): Promise<BigNumber> {
  const { tokenId, signal } = options;
  const dto = await clobClient
    .get("tick-size", {
      searchParams: { token_id: tokenId },
      ...(signal ? { signal } : {}),
    })
    .json<TickSizeDto>();
  return safeBN(dto.minimum_tick_size ?? 0);
}
