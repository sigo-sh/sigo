import { describe, expect, it } from "vitest";

import type { SessionStateKind } from "@sigla/account";
import { SESSION_STATE_KINDS } from "@sigla/account/testing";

import { isSignedOutForAccountData, sessionDisplay } from "./sessionDisplay";

describe("sessionDisplay — 会话态 → 显示判据", () => {
  it("🔴 「连接钱包」CTA ⟺ SignedOut（ADR-0055 Addendum 的硬不变量）", () => {
    // 遍历**全部** kind：任何一个新增态若默认落进 CTA，这条会红。
    for (const kind of SESSION_STATE_KINDS) {
      expect(sessionDisplay(kind).isSignedOut).toBe(kind === "SignedOut");
    }
  });

  it("🔴 Initializing / Preparing / Resolving → 骨架，且**不出 CTA**（别闪连接钱包）", () => {
    for (const kind of ["Initializing", "Preparing", "Resolving"] as const) {
      const display = sessionDisplay(kind);
      expect(display.isSessionResolving).toBe(true);
      expect(display.isSignedOut).toBe(false);
    }
  });

  it("🔴 NeedsApproval → 照常出数（只读查询不等 TradingSigner，ADR-0013）", () => {
    const display = sessionDisplay("NeedsApproval");
    // 既不是「未登录」也不是「解析中」⇒ 落到正常渲染分支。
    expect(display.isSignedOut).toBe(false);
    expect(display.isSessionResolving).toBe(false);
  });

  it("WrongRole → 照常出数（那是 HL 概念，对只读 Polymarket 面不该拦）", () => {
    const display = sessionDisplay("WrongRole");
    expect(display.isSignedOut).toBe(false);
    expect(display.isSessionResolving).toBe(false);
  });

  it("Ready → 照常出数（本页压根不关心 HL agent 是否 approve）", () => {
    const display = sessionDisplay("Ready");
    expect(display.isSignedOut).toBe(false);
    expect(display.isSessionResolving).toBe(false);
  });

  it("骨架与 CTA 互斥（同时为真 = 那个「闪 CTA」的 bug）", () => {
    for (const kind of SESSION_STATE_KINDS as readonly SessionStateKind[]) {
      const display = sessionDisplay(kind);
      expect(display.isSignedOut && display.isSessionResolving).toBe(false);
    }
  });
});

describe("isSignedOutForAccountData — 何时把用户当未登录看", () => {
  it("SignedOut 且无 DEV 覆盖 → true（余额块整块不渲的裁决点）", () => {
    expect(isSignedOutForAccountData("SignedOut", { isDebugOverride: false })).toBe(true);
  });

  /*
   * 🔴 覆盖的意义就是**脱离身份验数据链**——它生效时会话态不该遮蔽数据。
   * 漏掉这条 = 调试路径永远看不到数据，本仓的 seam bug 当年正是这样潜伏的。
   */
  it("SignedOut 但 DEV 覆盖生效 → false（覆盖不该被会话态遮蔽）", () => {
    expect(isSignedOutForAccountData("SignedOut", { isDebugOverride: true })).toBe(false);
  });

  it("其余全部会话态 → false（含 NeedsApproval / WrongRole：只读面不该被 HL 交易就绪门控）", () => {
    for (const kind of SESSION_STATE_KINDS as readonly SessionStateKind[]) {
      if (kind === "SignedOut") continue;
      expect(isSignedOutForAccountData(kind, { isDebugOverride: false })).toBe(false);
    }
  });
});
