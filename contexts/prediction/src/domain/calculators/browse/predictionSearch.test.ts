import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { OutcomeToken } from "../../entities/OutcomeToken";
import { PredictionEvent } from "../../entities/PredictionEvent";
import { PredictionMarket } from "../../entities/PredictionMarket";
import {
  filterPredictionSearchEvents,
  projectPredictionSearchResult,
  sortPredictionSearchEvents,
} from "./predictionSearch";

function market(
  id: string,
  yesPrice: string,
  groupItemTitle: string | null = null,
  noPrice = "0.5",
): PredictionMarket {
  return new PredictionMarket({
    id,
    conditionId: `condition-${id}`,
    groupItemTitle,
    isResolved: false,
    tokens: [
      new OutcomeToken({ clobTokenId: `${id}-yes`, label: "Yes", price: yesPrice }),
      new OutcomeToken({ clobTokenId: `${id}-no`, label: "No", price: noPrice }),
    ],
  });
}

function event(
  id: string,
  values: {
    readonly volume?: string;
    readonly volume24hr?: string;
    readonly liquidity?: string;
    readonly endDateIso?: string | null;
    readonly createdAtIso?: string | null;
    readonly isResolved?: boolean;
    readonly isNew?: boolean;
    readonly metricsAvailable?: boolean;
    readonly markets?: PredictionMarket[];
  } = {},
): PredictionEvent {
  return new PredictionEvent({
    id,
    slug: `slug-${id}`,
    title: id,
    imageUrl: null,
    endDateIso: values.endDateIso ?? null,
    ...(values.createdAtIso === undefined ? {} : { createdAtIso: values.createdAtIso }),
    volume: values.volume ?? "0",
    volume24hr: values.volume24hr ?? "0",
    liquidity: values.liquidity ?? "0",
    ...(values.metricsAvailable === undefined ? {} : { metricsAvailable: values.metricsAvailable }),
    negRisk: false,
    isResolved: values.isResolved ?? false,
    isNew: values.isNew ?? false,
    markets: values.markets ?? [market(`${id}-market`, "0.6")],
  });
}

describe("predictionSearch domain", () => {
  const highVolume = event("high-volume", {
    volume: "900",
    volume24hr: "90",
    liquidity: "100",
    endDateIso: "2026-12-31T00:00:00Z",
    createdAtIso: "2026-01-01T00:00:00Z",
  });
  const highLiquidity = event("high-liquidity", {
    volume: "100",
    volume24hr: "10",
    liquidity: "900",
    endDateIso: "2026-08-20T00:00:00Z",
    createdAtIso: "2026-03-01T00:00:00Z",
  });
  const newest = event("newest", {
    volume: "10",
    volume24hr: "1",
    createdAtIso: "2026-08-01T00:00:00Z",
    isNew: true,
    endDateIso: "2026-09-01T00:00:00Z",
  });

  it("sorts product keys with BigNumber amounts and date fallbacks", () => {
    expect(
      sortPredictionSearchEvents([highLiquidity, highVolume], "trend").map((item) => item.id),
    ).toEqual(["high-volume", "high-liquidity"]);
    expect(
      sortPredictionSearchEvents([highVolume, highLiquidity], "liq").map((item) => item.id),
    ).toEqual(["high-liquidity", "high-volume"]);
    expect(sortPredictionSearchEvents([highLiquidity, highVolume], "new")[0]?.id).toBe(
      "high-liquidity",
    );
    expect(sortPredictionSearchEvents([highVolume, highLiquidity], "end")[0]?.id).toBe(
      "high-liquidity",
    );
    expect(sortPredictionSearchEvents([highVolume, newest], "new")[0]?.id).toBe("newest");
  });

  it("指标不可用时排在有真实指标的事件之后", () => {
    const unavailable = event("unavailable", {
      volume24hr: "999",
      metricsAvailable: false,
    });

    expect(
      sortPredictionSearchEvents([unavailable, highVolume], "trend").map((item) => item.id),
    ).toEqual(["high-volume", "unavailable"]);
  });

  it("competitive sort favors a probability near 50%", () => {
    const balanced = event("balanced", { markets: [market("balanced-market", "0.5")] });
    const oneSided = event("one-sided", {
      markets: [market("one-sided-market", "0.9", null, "0.1")],
    });

    expect(sortPredictionSearchEvents([oneSided, balanced], "comp").map((item) => item.id)).toEqual(
      ["balanced", "one-sided"],
    );
  });

  it("filters active/resolved/all from the event lifecycle flag", () => {
    const resolved = event("resolved", { isResolved: true });
    const active = event("active");

    expect(
      filterPredictionSearchEvents([resolved, active], "active").map((item) => item.id),
    ).toEqual(["active"]);
    expect(
      filterPredictionSearchEvents([resolved, active], "resolved").map((item) => item.id),
    ).toEqual(["resolved"]);
    expect(filterPredictionSearchEvents([resolved, active], "all").map((item) => item.id)).toEqual([
      "resolved",
      "active",
    ]);
  });

  it("projects the result-row lead without converting financial values to number", () => {
    const result = projectPredictionSearchResult(
      event("binary", { markets: [market("binary-market", "0.625")] }),
    );

    expect(result.marketCount).toBe(1);
    expect(result.leadLabel).toBe("Yes");
    expect(result.leadChance).toBeInstanceOf(BigNumber);
    expect(result.leadChance?.toFixed(3)).toBe("0.625");
  });
});
