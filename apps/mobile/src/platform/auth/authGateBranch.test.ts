// AuthGate 分支判定（SIGLA-822）—— 四态 ReadIdentity → 三分支的逐条覆盖。
// 重点是 `pending` 必须同时吃下两种「还不知道」：`loading`（SDK 未就绪 / 会话读回中）
// 与「已 `authenticated` 但 embedded 钱包地址未到位」——后者正是首页闪「连接钱包」的成因。
import { describe, expect, it } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import { selectAuthGateBranch } from "./authGateBranch";
import type { ReadIdentity } from "./readIdentityContext";

const ADDRESS = "0x1111111111111111111111111111111111111111" as Address;

describe("selectAuthGateBranch", () => {
  it("loading（SDK 未就绪）归 pending，不归 guest", () => {
    const identity: ReadIdentity = { status: "loading", address: undefined };
    expect(selectAuthGateBranch(identity)).toEqual({ kind: "pending" });
  });

  it("authenticated 但 address 未到位归 pending，不归 guest", () => {
    const identity: ReadIdentity = {
      status: "authenticated",
      address: undefined,
      loginMethod: "localWallet",
      provenance: "live",
    };
    expect(selectAuthGateBranch(identity)).toEqual({ kind: "pending" });
  });

  it("unauthenticated 归 guest，reason 为 unauthenticated", () => {
    const identity: ReadIdentity = { status: "unauthenticated", address: undefined };
    expect(selectAuthGateBranch(identity)).toEqual({ kind: "guest", reason: "unauthenticated" });
  });

  it("unconfigured（不在账户 provider 树内）归 guest，reason 为 unconfigured（SIGLA-824：诊断文案要能区分）", () => {
    const identity: ReadIdentity = { status: "unconfigured", address: undefined };
    expect(selectAuthGateBranch(identity)).toEqual({ kind: "guest", reason: "unconfigured" });
  });

  it("authenticated 且 address 到位归 authed，并带出地址", () => {
    const identity: ReadIdentity = {
      status: "authenticated",
      address: ADDRESS,
      loginMethod: "localWallet",
      provenance: "live",
    };
    expect(selectAuthGateBranch(identity)).toEqual({ kind: "authed", address: ADDRESS });
  });
});
