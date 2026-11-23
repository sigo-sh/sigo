import ky from "ky";
import { describe, expect, it, vi } from "vitest";

import {
  LeaderboardVaultsStatsRepository,
  leaderboardVaultsStatsUrl,
} from "./LeaderboardVaultsStatsRepository";
import { parseLeaderboardVaultsStats } from "./parseLeaderboardVaultsStats";

const summary = {
  vaultAddress: "0xA15099a30bbf2e68942d6f4c43d70d04faeab0a0",
  name: "Hyperliquidity Provider (HLP)",
  relationship: { type: "parent", data: { childAddresses: [] } },
};

describe("leaderboard vaults stats ACL", () => {
  it("只解码必要字段且地址归一化，保留未来 relationship type", () => {
    const [vault] = parseLeaderboardVaultsStats([
      { summary: { ...summary, relationship: { type: "future" } }, pnls: "ignored" },
    ]);

    expect(vault).toMatchObject({
      address: summary.vaultAddress.toLowerCase(),
      name: summary.name,
      relationshipType: "future",
    });
    expect(vault?.isProtocolVault).toBe(true);
  });

  it.each([
    {},
    [null],
    [{ summary: {} }],
    [{ summary: { ...summary, vaultAddress: "0x123" } }],
    [{ summary: { ...summary, name: null } }],
    [{ summary: { ...summary, relationship: null } }],
    [{ summary: { ...summary, relationship: { type: 1 } } }],
  ])("畸形快照原子失败", (raw) => {
    expect(() => parseLeaderboardVaultsStats(raw)).toThrow(
      "Invalid leaderboard vaults stats response",
    );
  });
});

describe("LeaderboardVaultsStatsRepository", () => {
  it.each([
    ["mainnet", "https://stats-data.hyperliquid.xyz/Mainnet/vaults"],
    ["testnet", "https://stats-data.hyperliquid.xyz/Testnet/vaults"],
  ] as const)("%s 使用同源 vaults URL", (network, expected) => {
    expect(leaderboardVaultsStatsUrl(network)).toBe(expected);
  });

  it("透传 abort signal 并解码快照", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify([{ summary }])));
    const repo = new LeaderboardVaultsStatsRepository(ky.create({ fetch: fetcher, retry: 0 }));
    const controller = new AbortController();

    expect(await repo.fetch("testnet", controller.signal)).toHaveLength(1);
    expect(fetcher).toHaveBeenCalledOnce();
    const request: Request = fetcher.mock.calls[0]?.[0];
    expect(request.url).toBe(leaderboardVaultsStatsUrl("testnet"));
    expect(request.signal).toBeInstanceOf(AbortSignal);
  });

  it.each([
    ["HTTP", () => Promise.resolve(new Response("no", { status: 503 }))],
    ["transport", () => Promise.reject(new TypeError("offline"))],
    ["JSON", () => Promise.resolve(new Response("{"))],
    ["schema", () => Promise.resolve(new Response("{}"))],
  ])("%s failure 收敛为稳定错误且不重试", async (_name, fetcher) => {
    const request = vi.fn(fetcher);
    const repo = new LeaderboardVaultsStatsRepository(ky.create({ fetch: request, retry: 0 }));

    await expect(repo.fetch("testnet")).rejects.toThrow("Leaderboard vaults data is unavailable");
    expect(request).toHaveBeenCalledOnce();
  });

  it("保留 abort 错误供取消请求", async () => {
    const abort = new Error("Aborted");
    abort.name = "AbortError";
    const repo = new LeaderboardVaultsStatsRepository(
      ky.create({ fetch: vi.fn().mockRejectedValue(abort), retry: 0 }),
    );

    await expect(repo.fetch("testnet")).rejects.toBe(abort);
  });
});
