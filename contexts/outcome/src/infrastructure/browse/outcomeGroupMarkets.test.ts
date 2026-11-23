import { describe, expect, it } from "vitest";

import outcomeMeta from "../__fixtures__/mainnet-outcomeMeta.2026-10-04.json";
import type { OutcomeMetaDto, OutcomeMetaWire } from "../outcomeUniverseDto";
import { projectOutcomeGroupMarkets } from "./outcomeGroupMarkets";

// 夹具：2026-10-04 mainnet `outcomeMeta`（SIGLA-970 spike 录制）。
const dto: OutcomeMetaDto = {
  meta: outcomeMeta as unknown as OutcomeMetaWire,
  templates: [],
  perpCategories: [],
};

describe("projectOutcomeGroupMarkets（群聊绑定解析的 outcome 名单，SIGLA-2298）", () => {
  const entries = projectOutcomeGroupMarkets(dto);
  const byId = new Map(entries.map((entry) => [entry.outcomeId, entry]));

  it("question 的 named outcome 带所属 questionId；fallback 腿不可交易、不在名单里", () => {
    expect(byId.get(1473)).toMatchObject({ questionId: 198, series: null });
    expect(byId.get(1474)?.questionId).toBe(198);
    expect(byId.has(1472)).toBe(false);
  });

  it("recurring：standalone priceBinary 与 question priceBucket 各按 class / underlying / period 成系列", () => {
    const binary = entries.find(
      (entry) => entry.questionId === null && entry.series?.className === "priceBinary",
    );
    expect(binary?.series).toEqual({ className: "priceBinary", underlying: "BTC", period: "1d" });
    const bucket = entries.find((entry) => entry.series?.className === "priceBucket");
    expect(bucket?.questionId).not.toBeNull();
    expect(bucket?.series).toMatchObject({ className: "priceBucket", period: "1d" });
  });

  it("每个条目都有标题", () => {
    expect(entries.length).toBeGreaterThan(0);
    expect(entries.every((entry) => entry.title.trim() !== "")).toBe(true);
  });
});
