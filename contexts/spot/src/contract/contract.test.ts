import { describe, expect, it } from "vitest";

import { contractProblems } from "@sigla/contract-kit";

import * as contract from "./index";

describe("spot 契约（ADR-0319 §1）", () => {
  it("每个描述符都有样例，且样例合自己的 schema", () => {
    expect(contractProblems({ spotMarketCapsEndpoint: contract.spotMarketCapsEndpoint })).toEqual(
      [],
    );
  });

  it("响应宽进：多出来的字段剥掉不拒", () => {
    expect(
      contract.spotMarketCapsEndpoint.response.parse({ marketCaps: { BTC: "1" }, addedLater: 1 }),
    ).toEqual({ marketCaps: { BTC: "1" } });
  });
});
