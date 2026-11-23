import ky from "ky";
import { afterEach, describe, expect, it, vi } from "vitest";

import { LeaderboardStatsRepository, leaderboardStatsUrl } from "./LeaderboardStatsRepository";

describe("LeaderboardStatsRepository", () => {
  afterEach(() => vi.unstubAllGlobals());

  const createRepository = (fetcher: typeof fetch) =>
    new LeaderboardStatsRepository(ky.create({ fetch: fetcher, retry: 0 }));

  it.each([
    ["mainnet", "https://stats-data.hyperliquid.xyz/Mainnet/leaderboard"],
    ["testnet", "https://stats-data.hyperliquid.xyz/Testnet/leaderboard"],
  ] as const)("%s 映射到唯一 stats URL", (network, expected) => {
    expect(leaderboardStatsUrl(network)).toBe(expected);
  });

  it("成功时透传 abort signal 并返回 normalized rows", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ leaderboardRows: [] }), { status: 200 }));
    const repository = createRepository(fetcher);
    const controller = new AbortController();

    await expect(repository.fetch("testnet", controller.signal)).resolves.toEqual([]);
    expect(fetcher).toHaveBeenCalledOnce();
    const [request] = fetcher.mock.calls[0] as [Request];
    expect(request.url).toBe("https://stats-data.hyperliquid.xyz/Testnet/leaderboard");
    expect(request.signal).toBeInstanceOf(AbortSignal);
  });

  it.each([
    ["非 2xx", vi.fn().mockResolvedValue(new Response("no", { status: 503 }))],
    ["网络失败", vi.fn().mockRejectedValue(new TypeError("offline"))],
    ["非法 JSON", vi.fn().mockResolvedValue(new Response("{"))],
    ["schema failure", vi.fn().mockResolvedValue(new Response(JSON.stringify({ rows: [] })))],
  ])("将%s映射为稳定错误且只请求一次", async (_name, fetcher) => {
    const repository = createRepository(fetcher);
    await expect(repository.fetch("mainnet")).rejects.toThrow("Leaderboard data is unavailable");
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it("默认 client 失败时只请求一次", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response("no", { status: 503 }));
    vi.stubGlobal("fetch", fetcher);

    await expect(new LeaderboardStatsRepository().fetch("mainnet")).rejects.toThrow(
      "Leaderboard data is unavailable",
    );
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it("保留 AbortError 供 React Query 取消请求", async () => {
    const abort = new DOMException("Aborted", "AbortError");
    const repository = createRepository(vi.fn().mockRejectedValue(abort));
    await expect(repository.fetch("mainnet")).rejects.toBe(abort);
  });

  it("运行时没有 DOMException 全局（Hermes / RN）时照常映射错误", async () => {
    const original = Reflect.get(globalThis, "DOMException") as unknown;
    Reflect.deleteProperty(globalThis, "DOMException");
    try {
      const repository = createRepository(vi.fn().mockRejectedValue(new TypeError("offline")));
      await expect(repository.fetch("mainnet")).rejects.toThrow("Leaderboard data is unavailable");
    } finally {
      Reflect.defineProperty(globalThis, "DOMException", {
        configurable: true,
        writable: true,
        value: original,
      });
    }
  });
});
