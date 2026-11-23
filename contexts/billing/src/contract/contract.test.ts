import { describe, expect, it } from "vitest";

import { contractProblems } from "@sigla/contract-kit";

import * as contract from "./index";

describe("billing 契约（ADR-0319 §1）", () => {
  it("每个描述符都有样例，且样例合自己的 schema", () => {
    expect(
      contractProblems({
        placeCryptoOrderEndpoint: contract.placeCryptoOrderEndpoint,
        getCryptoOrderEndpoint: contract.getCryptoOrderEndpoint,
      }),
    ).toEqual([]);
  });

  it("下单入参严格：operationId 必须是 ULID，多带字段拒绝", () => {
    const { request } = contract.placeCryptoOrderEndpoint;
    expect(request.safeParse({ priceId: "p", operationId: "nope" }).success).toBe(false);
    expect(
      request.safeParse({ priceId: "p", operationId: "01JD3Z8V6Q0K4W5R7T9X1B2C3D", extra: 1 })
        .success,
    ).toBe(false);
  });
});
