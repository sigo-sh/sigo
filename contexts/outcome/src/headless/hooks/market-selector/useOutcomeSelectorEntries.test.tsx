// @vitest-environment jsdom
/** useOutcomeSelectorEntries（ADR-0179）：失焦冻结、从未就绪如实报 loading。 */
import { renderHook } from "@testing-library/react";
import BigNumber from "bignumber.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  ACTIVE_MARKET_DATA_DEMAND,
  IDLE_MARKET_DATA_DEMAND,
  type MarketDataDemand,
} from "@sigla/shared-kernel";

import type { StandaloneOutcome } from "../../../domain/entities/OutcomeQuestion";
import { useOutcomeSelectorEntries } from "./useOutcomeSelectorEntries";

const mocks = vi.hoisted(() => ({
  universe: { markets: [] as unknown[], isLoading: false },
  favorites: [] as string[],
}));

vi.mock("../useOutcomeUniverse", () => ({ useOutcomeUniverse: () => mocks.universe }));
vi.mock("../../stores/outcomeFavorites", () => ({ useOutcomeFavorites: () => mocks.favorites }));

function standalone(outcomeId: number): StandaloneOutcome {
  const slot = {
    outcomeId,
    name: "Yes",
    yesCoin: `#${String(outcomeId * 10)}`,
    yesChance: new BigNumber("0.5"),
    noChance: undefined,
    volume24h: new BigNumber("1"),
    noVolume24h: new BigNumber("1"),
    quoteToken: "USDC",
    sides: [
      { binarySide: 0 as const, side: "yes" as const, token: outcomeId * 10, label: "Yes" },
      { binarySide: 1 as const, side: "no" as const, token: outcomeId * 10 + 1, label: "No" },
    ] as const,
    sideSlugs: [`slot-${String(outcomeId)}-yes`, `slot-${String(outcomeId)}-no`] as const,
  };
  return {
    identity: { kind: "standalone", outcomeId },
    outcomeId,
    name: `Market ${String(outcomeId)}`,
    category: "other",
    subCategory: undefined,
    icon: undefined,
    settlementDetails: { kind: "unavailable", title: "x" },
    searchKeywords: [],
    slots: [slot],
    openInterest: new BigNumber(0),
    firstYesCoin: slot.yesCoin,
  };
}

function mount(initialDemand: MarketDataDemand) {
  return renderHook(
    ({ demand }: { demand: MarketDataDemand }) => useOutcomeSelectorEntries(demand),
    { initialProps: { demand: initialDemand } },
  );
}

beforeEach(() => {
  mocks.universe = { markets: [standalone(1)], isLoading: false };
  mocks.favorites = [];
});

describe("useOutcomeSelectorEntries", () => {
  it("失焦冻结：收藏变了也交回上一份快照；回焦追上最新", () => {
    const hook = mount(ACTIVE_MARKET_DATA_DEMAND);
    const before = hook.result.current.entries;
    expect(before.map((entry) => entry.facets.key)).toEqual(["outcome:standalone:1"]);

    mocks.favorites = ["standalone:1"];
    hook.rerender({ demand: IDLE_MARKET_DATA_DEMAND });
    expect(hook.result.current.entries).toBe(before);

    hook.rerender({ demand: ACTIVE_MARKET_DATA_DEMAND });
    expect(hook.result.current.entries[0]?.facets.isFavorite).toBe(true);
  });

  it("从未就绪过就失焦 ⇒ 空 entries + loading", () => {
    expect(mount(IDLE_MARKET_DATA_DEMAND).result.current).toEqual({
      entries: [],
      isLoading: true,
    });
  });
});
