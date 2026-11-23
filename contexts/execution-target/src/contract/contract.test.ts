import { describe, expect, it } from "vitest";

import { contractProblems } from "@sigla/contract-kit";

import * as contract from "./index";

describe("execution-target 契约（ADR-0319 §1）", () => {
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

  it("桌面节点帧逐字段（SIG-228）：未知 type 拒收、已知帧多余字段剥掉、缺字段拒收", () => {
    const up = contract.desktopNodeSocket.clientMessage;
    expect(up.safeParse({ type: "added_later" }).success).toBe(false);
    expect(up.parse({ type: "accepted", actionId: "a", extra: 1 })).toEqual({
      type: "accepted",
      actionId: "a",
    });
    expect(up.safeParse({ type: "accepted" }).success).toBe(false);
  });
});
