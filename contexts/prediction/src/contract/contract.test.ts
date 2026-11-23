import { describe, expect, it } from "vitest";

import { contractProblems } from "@sigla/contract-kit";

import * as contract from "./index";

const endpoints = {
  cryptoSurfaceEventsEndpoint: contract.cryptoSurfaceEventsEndpoint,
  cryptoSurfaceCountsEndpoint: contract.cryptoSurfaceCountsEndpoint,
  cryptoWindowEndpoint: contract.cryptoWindowEndpoint,
  updownWindowsEndpoint: contract.updownWindowsEndpoint,
  weatherSurfaceEventsEndpoint: contract.weatherSurfaceEventsEndpoint,
  trendingSurfaceEndpoint: contract.trendingSurfaceEndpoint,
  predictionSearchEndpoint: contract.predictionSearchEndpoint,
  predictionCommentsEndpoint: contract.predictionCommentsEndpoint,
  surfaceEventsEndpoint: contract.surfaceEventsEndpoint,
  surfaceCountsEndpoint: contract.surfaceCountsEndpoint,
  builderSignEndpoint: contract.builderSignEndpoint,
};

describe("prediction 契约（ADR-0319 §1）", () => {
  it("每个描述符都有样例，且样例合自己的 schema", () => {
    expect(contractProblems(endpoints)).toEqual([]);
  });

  it("所有路径都带 /v1", () => {
    for (const endpoint of Object.values(endpoints))
      expect(endpoint.path).toMatch(/^\/api\/(prediction|builder)\/v1\//);
  });

  it("事件线格式宽进：未知字段剥掉不拒，只有 id / slug 也合法", () => {
    expect(contract.eventWireSchema.parse({ id: "1", slug: "s", addedLater: { a: 1 } })).toEqual({
      id: "1",
      slug: "s",
    });
  });
});
