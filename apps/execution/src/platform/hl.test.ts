import { describe, expect, it } from "vitest";

import { meteredExchangeFetch } from "./hl";
import type { HlUpstreamRequest } from "./metrics";

// approveAgent 的 `/exchange` 也计入 `hl_request`（SIGLA-2041，spec §12 第 8 条）：同出口 IP 的 REST 权重是 info 与 exchange 合计的。

function metered(inner: typeof fetch) {
  const recorded: HlUpstreamRequest[] = [];
  const fetcher = meteredExchangeFetch(
    async () => ({ record: (request) => recorded.push(request) }),
    "approveAgent",
    inner,
  );
  return { fetcher, recorded };
}

describe("meteredExchangeFetch", () => {
  it("拿到响应：按 HTTP 状态记一条，权重 1，响应原样透传", async () => {
    const { fetcher, recorded } = metered(async () => new Response("{}", { status: 429 }));

    const response = await fetcher("https://api.hyperliquid-testnet.xyz/exchange", {
      method: "POST",
    });

    expect(response.status).toBe(429);
    expect(recorded).toEqual([{ endpoint: "exchange:approveAgent", weight: 1, status: 429 }]);
  });

  it("没拿到响应：记 status 0，原样抛", async () => {
    const { fetcher, recorded } = metered(async () => {
      throw new TypeError("network");
    });

    await expect(
      fetcher("https://api.hyperliquid-testnet.xyz/exchange", { method: "POST" }),
    ).rejects.toThrow("network");
    expect(recorded).toEqual([{ endpoint: "exchange:approveAgent", weight: 1, status: 0 }]);
  });
});
