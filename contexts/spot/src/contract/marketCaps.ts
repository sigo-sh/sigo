import { z } from "zod";

import { defineEndpoint } from "@sigla/contract-kit";

/** 行情辅助读聚合面的路径前缀（ADR-0319 §3）。归属 spot：消费方是 HL 现货行情列。 */
export const MARKET_API_BASE = "/api/market/v1";

/**
 * 现货 Market Cap 的官方覆盖值（SIGLA-429）。值**恒字符串**（金融算术：壳侧直接 `BigNumber`，不经第二次浮点）。
 * 公开数据、零身份、边缘缓存 1h；上游挂了回 502（`upstream unavailable`）。
 */
export const spotMarketCapsEndpoint = defineEndpoint({
  method: "GET",
  path: `${MARKET_API_BASE}/spot-market-caps`,
  request: z.strictObject({}),
  response: z.object({ marketCaps: z.record(z.string(), z.string()) }),
  errors: ["upstream unavailable"],
  examples: [
    {
      name: "covered bases",
      request: {},
      response: { marketCaps: { BTC: "1750000000000", ETH: "420000000000" } },
    },
    { name: "empty (no overrides)", request: {}, response: { marketCaps: {} } },
  ],
});
