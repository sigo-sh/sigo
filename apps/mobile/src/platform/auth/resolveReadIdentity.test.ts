import { describe, expect, it } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import type { ActiveAccountIdentity } from "./activeAccountStore";
import { resolveReadIdentity } from "./resolveReadIdentity";

const A = "0x1111111111111111111111111111111111111111" as Address;

const local: ActiveAccountIdentity = { address: A, loginMethod: "localWallet" };

describe("resolveReadIdentity", () => {
  it("没有活跃账户 → unauthenticated", () => {
    expect(resolveReadIdentity(undefined)).toEqual({
      status: "unauthenticated",
      address: undefined,
    });
  });

  it("活跃账户 → 已认证，身份就是记录本身（live）", () => {
    expect(resolveReadIdentity(local)).toEqual({
      status: "authenticated",
      address: A,
      loginMethod: "localWallet",
      provenance: "live",
    });
  });

  it("账户切换中 → 身份未定，不泄漏任何地址", () => {
    expect(resolveReadIdentity(local, { switching: true })).toEqual({
      status: "loading",
      address: undefined,
    });
  });
});
