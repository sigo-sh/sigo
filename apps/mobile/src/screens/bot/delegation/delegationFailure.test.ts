import { describe, expect, it } from "vitest";

import { DelegationError } from "@sigla/trade-execution/shell";

import { delegationFailureOf } from "./delegationFailure";

describe("delegationFailureOf", () => {
  it("名额满单独一档；其它未识别仍是重试档", () => {
    expect(delegationFailureOf(new DelegationError("agent_limit_reached"))).toBe("agentLimit");
    expect(delegationFailureOf(new DelegationError("rejected"))).toBe("unknown");
    expect(delegationFailureOf(new DelegationError("account_not_funded"))).toBe("unfunded");
  });
});
