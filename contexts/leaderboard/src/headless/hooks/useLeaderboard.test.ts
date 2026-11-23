import { QueryClient } from "@tanstack/react-query";
import ky from "ky";
import { describe, expect, it, vi } from "vitest";

import { LeaderboardStatsRepository } from "../../infrastructure/LeaderboardStatsRepository";
import { LeaderboardVaultsStatsRepository } from "../../infrastructure/LeaderboardVaultsStatsRepository";
import { leaderboardQueryOptions } from "./useLeaderboard";

const HLP = "0xa15099a30bbf2e68942d6f4c43d70d04faeab0a0";
const USER = "0x1111111111111111111111111111111111111111";

function leaderboardResponse() {
  return new Response(
    JSON.stringify({
      leaderboardRows: [
        HLP,
        "0xffffffffffffffffffffffffffffffffffffffff",
        "0x8ac07902383196B25a8A48eFEB5A59E317da789e",
        USER,
      ].map((ethAddress) => ({
        ethAddress,
        accountValue: "1",
        displayName: null,
        windowPerformances: ["day", "week", "month", "allTime"].map((window) => [
          window,
          { pnl: "1", roi: "0", vlm: "0" },
        ]),
      })),
    }),
  );
}

describe("leaderboardQueryOptions", () => {
  it("多个消费者并发复用同一个完整 payload 请求", async () => {
    const fetcher = vi
      .fn()
      .mockImplementation((request: Request) =>
        Promise.resolve(
          request.url.endsWith("/vaults") ? new Response("[]") : leaderboardResponse(),
        ),
      );
    const client = ky.create({ fetch: fetcher, retry: 0 });
    const repository = new LeaderboardStatsRepository(client);
    const queryClient = new QueryClient();
    const options = leaderboardQueryOptions(
      "testnet",
      repository,
      new LeaderboardVaultsStatsRepository(client),
    );

    await Promise.all([queryClient.fetchQuery(options), queryClient.fetchQuery(options)]);

    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("两份 stats 并发发起并在进入下游前排除动态和静态地址", async () => {
    let releaseLeaderboard: (response: Response) => void = () => {
      throw new Error("未发起 leaderboard 请求");
    };
    const fetcher = vi.fn((input: RequestInfo | URL) =>
      new Request(input).url.endsWith("/vaults")
        ? Promise.resolve(
            new Response(
              JSON.stringify([
                {
                  summary: {
                    vaultAddress: HLP,
                    name: "Hyperliquidity Provider (HLP)",
                    relationship: { type: "parent" },
                  },
                },
              ]),
            ),
          )
        : new Promise<Response>((resolve) => {
            releaseLeaderboard = resolve;
          }),
    );
    const client = ky.create({ fetch: fetcher, retry: 0 });
    const options = leaderboardQueryOptions(
      "testnet",
      new LeaderboardStatsRepository(client),
      new LeaderboardVaultsStatsRepository(client),
    );
    const result = new QueryClient().fetchQuery(options);

    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
    releaseLeaderboard(leaderboardResponse());
    expect((await result).map(({ address }) => address)).toEqual([USER]);
  });

  it("vaults 请求失败只失去动态排除，静态系统地址仍排除", async () => {
    const fetcher = vi.fn((input: RequestInfo | URL) =>
      Promise.resolve(
        new Request(input).url.endsWith("/vaults")
          ? new Response("no", { status: 503 })
          : leaderboardResponse(),
      ),
    );
    const client = ky.create({ fetch: fetcher, retry: 0 });
    const options = leaderboardQueryOptions(
      "testnet",
      new LeaderboardStatsRepository(client),
      new LeaderboardVaultsStatsRepository(client),
    );

    const rows = await new QueryClient().fetchQuery(options);

    expect(rows.map(({ address }) => address)).toEqual([HLP, USER]);
  });

  it("vaults abort 不吞成成功快照", async () => {
    const abort = new Error("Aborted");
    abort.name = "AbortError";
    const fetcher = vi.fn((input: RequestInfo | URL) =>
      new Request(input).url.endsWith("/vaults")
        ? Promise.reject(abort)
        : Promise.resolve(leaderboardResponse()),
    );
    const client = ky.create({ fetch: fetcher, retry: 0 });
    const options = leaderboardQueryOptions(
      "testnet",
      new LeaderboardStatsRepository(client),
      new LeaderboardVaultsStatsRepository(client),
    );

    await expect(new QueryClient().fetchQuery(options)).rejects.toBe(abort);
  });
});
