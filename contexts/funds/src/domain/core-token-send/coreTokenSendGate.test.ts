import { describe, expect, it } from "vitest";

import { decideCoreTokenSendGate, toDestinationPreTransferCheck } from "./coreTokenSendGate";

const check = (raw: Partial<Parameters<typeof toDestinationPreTransferCheck>[0]> = {}) =>
  toDestinationPreTransferCheck({
    fee: "0.0",
    isSanctioned: false,
    userExists: true,
    userHasSentTx: true,
    ...raw,
  });

describe("decideCoreTokenSendGate", () => {
  it("制裁名单直接拒发，压过收费与新地址", () => {
    expect(decideCoreTokenSendGate(check({ isSanctioned: true, fee: "1.0" }))).toEqual({
      kind: "blocked",
    });
  });

  it("不收费且目的地已发过交易时直签，不要求确认", () => {
    expect(decideCoreTokenSendGate(check())).toEqual({ kind: "proceed" });
  });

  it("fee ≠ 0 要求确认并带出接口返回的费用金额", () => {
    const gate = decideCoreTokenSendGate(check({ fee: "1.0", userExists: false }));
    expect(gate.kind).toBe("confirm");
    if (gate.kind !== "confirm") throw new Error("unreachable");
    expect(gate.feeUsdc?.toFixed()).toBe("1");
    expect(gate.isNewDestination).toBe(false);
  });

  it("目的地从未发过交易时即使不收费也要求确认", () => {
    const gate = decideCoreTokenSendGate(check({ userHasSentTx: false }));
    expect(gate.kind).toBe("confirm");
    if (gate.kind !== "confirm") throw new Error("unreachable");
    expect(gate.feeUsdc).toBeNull();
    expect(gate.isNewDestination).toBe(true);
  });

  it("userExists 为假但已发过交易且不收费时仍直签——两个字段不混为一谈", () => {
    expect(decideCoreTokenSendGate(check({ userExists: false }))).toEqual({ kind: "proceed" });
  });
});

describe("toDestinationPreTransferCheck", () => {
  it("费用读返回值而不是写死常量", () => {
    expect(check({ fee: "0.25" }).feeUsdc?.toFixed()).toBe("0.25");
  });

  it("费用不可解析时保守当作有费用走确认，但不编一个接口没给的金额", () => {
    const gate = decideCoreTokenSendGate(check({ fee: "not-a-number" }));
    expect(gate.kind).toBe("confirm");
    if (gate.kind !== "confirm") throw new Error("unreachable");
    expect(gate.feeUsdc).toBeNull();
  });
});
