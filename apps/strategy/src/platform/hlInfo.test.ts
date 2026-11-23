import { describe, expect, it } from "vitest";

import type { InfoRequestTransport } from "@sigla/shared-kernel/server";

import { meteredInfoTransport } from "./hlInfo";
import type { HlUpstreamRequest } from "./metrics";

// HL 请求计量（SIGLA-1886，ADR-0231 §3）：每个打到上游的 `/info` 请求按官方权重表记一条（成功按返回条目，失败按基础权重），
// 交给调用方写进 Bot 的 dataset。权重表：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits

function fakeInner(respond: (payload: { type: string }) => Promise<unknown>): InfoRequestTransport {
  return {
    isTestnet: false,
    request: <T>(_endpoint: "info", payload: unknown) =>
      respond(payload as { type: string }) as Promise<T>,
  };
}

describe("meteredInfoTransport", () => {
  it("成功：按返回条目计权重（candleSnapshot 20 + 每 60 根 +1；meta 20），原样返回", async () => {
    const seen: HlUpstreamRequest[] = [];
    const transport = meteredInfoTransport(
      fakeInner((payload) =>
        Promise.resolve(payload.type === "meta" ? { universe: [] } : Array.from({ length: 125 })),
      ),
      (request) => seen.push(request),
    );
    const candles = await transport.request<unknown[]>("info", { type: "candleSnapshot", req: {} });
    expect(candles).toHaveLength(125);
    await transport.request("info", { type: "meta" });
    expect(seen).toEqual([
      { endpoint: "candleSnapshot", weight: 22, status: 200 },
      { endpoint: "meta", weight: 20, status: 200 },
    ]);
  });

  it("失败：按基础权重计、带上游状态（拿不到响应记 0），原样抛出", async () => {
    const seen: HlUpstreamRequest[] = [];
    const limited = Object.assign(new Error("rate limited"), {
      response: new Response(null, { status: 429 }),
    });
    const transport = meteredInfoTransport(
      fakeInner((payload) =>
        Promise.reject(payload.type === "fundingHistory" ? limited : new TypeError("network")),
      ),
      (request) => seen.push(request),
    );
    await expect(transport.request("info", { type: "fundingHistory", req: {} })).rejects.toBe(
      limited,
    );
    await expect(transport.request("info", { type: "allMids" })).rejects.toThrow("network");
    expect(seen).toEqual([
      { endpoint: "fundingHistory", weight: 20, status: 429 },
      { endpoint: "allMids", weight: 2, status: 0 },
    ]);
  });
});
