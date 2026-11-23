import { describe, expect, it } from "vitest";

import { contractProblems } from "@sigla/contract-kit";

import * as contract from "./index";

describe("trade-execution 契约（ADR-0319 §1）", () => {
  it("每个描述符都有样例，且样例合自己的 schema", () => {
    const descriptors = Object.fromEntries(
      Object.entries(contract).filter(
        ([, value]) =>
          typeof value === "object" &&
          value !== null &&
          "kind" in value &&
          ["endpoint", "socket", "rpc"].includes(String(value.kind)),
      ),
    );
    expect(Object.keys(descriptors).length).toBeGreaterThan(0);
    expect(contractProblems(descriptors as never)).toEqual([]);
  });
});
