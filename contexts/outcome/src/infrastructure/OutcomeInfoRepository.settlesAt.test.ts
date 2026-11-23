import type { InfoClient } from "@nktkas/hyperliquid";
import { describe, expect, it } from "vitest";

import { OutcomeInfoRepository } from "./OutcomeInfoRepository";

describe("OutcomeInfoRepository 结算时刻", () => {
  it("recurring expiry 折成结算时刻，其余 metadata 不折进来", async () => {
    const infoClient = {
      outcomeMeta: () =>
        Promise.resolve({
          outcomes: [
            { outcome: 1, name: "A", description: "", sideSpecs: [] },
            { outcome: 2, name: "B", description: "", sideSpecs: [] },
            {
              outcome: 5,
              name: "Recurring",
              description:
                "class:priceBinary|underlying:BTC|expiry:20260927-0600|targetPrice:1|period:1d",
              sideSpecs: [{ name: "Yes" }, { name: "No" }],
            },
          ],
          questions: [
            {
              question: 10,
              name: "Sports",
              description: "resolutionDeadline:20270605-1200|sport:football",
              fallbackOutcome: 9,
              namedOutcomes: [1, 2],
              settledNamedOutcomes: [],
            },
          ],
        }),
      allMids: () => Promise.resolve({}),
      spotMetaAndAssetCtxs: () => Promise.resolve([{ tokens: [], universe: [] }, []]),
    } as unknown as InfoClient;

    const markets = await new OutcomeInfoRepository(infoClient).getOutcomeBrowseMarkets();
    const sports = markets.find((market) => market.name === "Sports");
    const recurring = markets.find((market) => market.identity.kind === "standalone");

    // resolutionDeadline 是截止期限、文档未定义语义，不折进结算时刻
    expect(sports?.settlesAt).toBeUndefined();
    expect(sports?.recurring).toBeUndefined();
    expect(recurring?.settlesAt).toBe(Date.UTC(2026, 8, 27, 6, 0));
    expect(recurring?.recurring).toEqual({ underlying: "BTC" });
  });
});
