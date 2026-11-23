import type { InfoClient } from "@nktkas/hyperliquid";
import { describe, expect, it } from "vitest";

import type { RawInfoRequester } from "@sigla/shared-kernel";

import outcomeTemplates from "./__fixtures__/mainnet-outcomeTemplates.2026-10-04.json";
import { OutcomeInfoRepository } from "./OutcomeInfoRepository";

describe("getSettledOutcomeMarkets", () => {
  const spec = {
    outcome: 11569,
    name: "template:sportsContestWinner",
    description:
      "competition:US Midterms 2026|contestType:House majority race|participantA:Democrats|participantB:Republicans|sport:politics|stage:House Control",
    sideSpecs: [{ name: "template:Yes" }, { name: "template:No" }],
    quoteToken: "USDC",
  };
  const repoWith = (settled: unknown | Error) =>
    new OutcomeInfoRepository(
      {} as InfoClient,
      {
        request: <T>(payload: unknown) => {
          const { type } = payload as { type: string };
          if (type === "outcomeTemplates") return Promise.resolve(outcomeTemplates as T);
          if (settled instanceof Error) return Promise.reject(settled);
          return Promise.resolve(settled as T);
        },
      } as RawInfoRequester,
    );

  it("下架 outcome 的 spec 投影成 standalone 市场，名字走 template 渲染", async () => {
    const markets = await repoWith({
      spec,
      settleFraction: "0.5",
      details: "template",
    }).getSettledOutcomeMarkets(11569);

    expect(markets).toHaveLength(1);
    expect(markets[0]?.identity).toEqual({ kind: "standalone", outcomeId: 11569 });
    expect(markets[0]?.slots[0]?.yesCoin).toBe("#115690");
    expect(markets[0]?.name).not.toContain("template:");
  });

  it("未知 id（wire 为 null）或形状不符 → 空数组", async () => {
    expect(await repoWith(null).getSettledOutcomeMarkets(1)).toEqual([]);
    expect(await repoWith({ spec: { name: 1 } }).getSettledOutcomeMarkets(1)).toEqual([]);
  });

  it("请求失败向上抛，由 React Query 重试", async () => {
    await expect(repoWith(new Error("boom")).getSettledOutcomeMarkets(1)).rejects.toThrow("boom");
  });
});
