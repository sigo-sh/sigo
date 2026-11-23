/**
 * 现货 Market Cap 的 CoinGecko 覆盖表取数（SIGLA-429）。
 *
 * 官方前端直连 CoinGecko 并缓存 1h；我们**不在客户端直连第三方行情源**（CORS / 逐用户打上游限流 /
 * 没有缓存层）——改打自家 BFF `/api/market/v1/spot-market-caps`，Worker 侧拉取 + 边缘缓存 1h
 * （`apps/server/src/routes/market/marketRoutes.ts`）。
 */
import type BigNumber from "bignumber.js";
import ky from "ky";

import { createContractClient } from "@sigla/contract-kit/client";
import { safeBNNullable, type ApiConfig } from "@sigla/shared-kernel";

import { spotMarketCapsEndpoint } from "../../contract";
import type { SpotMarketCapOverrides } from "../../domain/calculators/displayedSpotMarketCap";

export async function fetchSpotMarketCapOverrides(
  api: ApiConfig,
  signal: AbortSignal,
): Promise<SpotMarketCapOverrides> {
  // `retry: 0`（ky 默认 2 次）：打的是我方边缘端点，它 502 意味着上游 CoinGecko 挂了，立刻重打没意义；
  // 且上层 React Query 还有一次 retry，两层相乘就是给一个纯装饰品的列打 6 发。
  // 线格式由 `@sigla/spot/contract` 的描述符给（值恒字符串，宽松解析）；API origin 逐请求现读（ADR-0083 D8）。
  const client = createContractClient(
    ky.create({ retry: 0 }),
    { spotMarketCaps: spotMarketCapsEndpoint },
    { baseUrl: api.getBaseUrl() ?? "" },
  );
  const body = await client.spotMarketCaps({}, { signal });

  const overrides = new Map<string, BigNumber>();
  for (const [base, raw] of Object.entries(body.marketCaps)) {
    // 线格式守卫，不是把服务端那份规则再写一遍：客户端与 server 分别部署（ADR-0083）⇒ 存在
    // 「新客户端打旧 Worker」的偏斜窗口。覆盖值优先级最高，一个 NaN / 0 漏进来就会把那一行顶成假值。
    const value = safeBNNullable(raw);
    if (value !== null && value.gt(0)) overrides.set(base.toUpperCase(), value);
  }
  return overrides;
}
