import { describe, expect, it } from "vitest";

import { contractProblems } from "@sigla/contract-kit";

import * as contract from "./index";

describe("users 契约（ADR-0319 §1）", () => {
  it("每个描述符都有样例，且样例合自己的 schema", () => {
    const descriptors = Object.fromEntries(
      Object.entries(contract).filter(
        ([, value]) =>
          typeof value === "object" &&
          value !== null &&
          "kind" in value &&
          (value.kind === "endpoint" || value.kind === "rpc"),
      ),
    );
    expect(Object.keys(descriptors).length).toBeGreaterThan(20);
    expect(contractProblems(descriptors as Parameters<typeof contractProblems>[0])).toEqual([]);
    for (const method of Object.values(contract.sessionRpcContract.methods))
      expect(method.examples.length).toBeGreaterThan(0);
  });

  it("SessionRpc 宽进：入参多带的字段剥掉不拒（新调用方先发也不回 denied）", () => {
    const { verifySession } = contract.sessionRpcContract.methods;
    expect(verifySession.input.parse({ bearer: "t", addedLater: 1 })).toEqual({ bearer: "t" });
    expect(
      verifySession.output.parse({
        userId: "u",
        walletAddress: "0x",
        sessionId: "s",
        client: "web",
        addedLater: true,
      }),
    ).toEqual({ userId: "u", walletAddress: "0x", sessionId: "s", client: "web" });
  });
});

describe("users 契约与领域常量同值", () => {
  it("待签种类与单次最多签几条", async () => {
    const { SIGN_REQUEST_KINDS, MAX_PHONE_SIGN_ACTIONS } = await import("../server");
    expect(contract.SIGN_REQUEST_KIND_VALUES).toEqual(SIGN_REQUEST_KINDS);
    expect(contract.MAX_PHONE_SIGN_ACTION_COUNT).toBe(MAX_PHONE_SIGN_ACTIONS);
  });
});
