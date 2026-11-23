import { describe, expect, it } from "vitest";

import { classifyReject, normalizeRejectMessage } from "./orderRejectMessage";

describe("normalizeRejectMessage", () => {
  it.each([
    ["Order must have minimum value of $10. asset=4", "Order must have minimum value of $10."],
    ["Insufficient margin to place order. asset=4", "Insufficient margin to place order."],
  ])("剥掉 HL 拒单末尾的 asset index：`%s`", (raw, expected) => {
    expect(normalizeRejectMessage(raw)).toBe(expected);
  });

  it.each([
    "A new Hyperliquid rejection",
    "A new Hyperliquid rejection asset=abc",
    "A new Hyperliquid rejection asset=4 details",
    "asset=4",
  ])("未匹配协议尾巴时原样透出：`%s`", (raw) => {
    expect(normalizeRejectMessage(raw)).toBe(raw);
  });

  it("剥掉 HL 的 bbo 盘口尾巴（SIGLA-1266，改单穿价实测原文）", () => {
    expect(
      normalizeRejectMessage(
        "Error placing new order during modify: Post only order would have immediately matched, bbo was 0.003689@0.003696.",
      ),
    ).toBe("Error placing new order during modify: Post only order would have immediately matched");
  });

  it("asset= 与 bbo 尾巴同串时两段都剥掉（下单路径实测原文形状）", () => {
    expect(
      normalizeRejectMessage(
        "Post only order would have immediately matched, bbo was 0.003689@0.003696. asset=10000",
      ),
    ).toBe("Post only order would have immediately matched");
  });
});

describe("classifyReject", () => {
  it("已知 HTTP 429 transport 串 → rateLimited", () => {
    expect(classifyReject("429 Too Many Requests - null")).toEqual({ kind: "rateLimited" });
  });

  it("剥 SDK 注入的 `order N:` 子单索引前缀后归 raw", () => {
    expect(classifyReject("order 0: Something went wrong")).toEqual({
      kind: "raw",
      text: "Something went wrong",
    });
    expect(classifyReject("cancel 12: Order was never placed")).toEqual({
      kind: "raw",
      text: "Order was never placed",
    });
  });

  it("min-notional 实测原文 → minNotional，且取 HL 原文阈值（不硬编码 $10）", () => {
    expect(classifyReject("order 0: Order must have minimum value of $10. asset=4")).toEqual({
      kind: "minNotional",
      min: "10",
    });
  });

  it.each([
    "TWAP order value too small. Min is $100.",
    "TWAP order value too small. Min is 100 USDC.",
  ])("TWAP 名义额过小 `%s` → twapMinNotional（perps / spot 两种写法同类）", (raw) => {
    expect(classifyReject(raw)).toEqual({ kind: "twapMinNotional" });
  });

  it("市价 IOC 零成交 → noImmediateMatch", () => {
    expect(classifyReject("Order could not immediately match against any resting orders")).toEqual({
      kind: "noImmediateMatch",
    });
  });

  it.each([
    ["Insufficient margin to place order. asset=4", { kind: "insufficientMargin" }],
    ["Price must be divisible by tick size.", { kind: "invalidPriceTick" }],
    ["Reduce only order would increase position.", { kind: "reduceOnlyWouldIncrease" }],
  ] as const)("HL 官方拒单 `%s` → 结构化原因", (raw, expected) => {
    expect(classifyReject(raw)).toEqual(expected);
  });

  it("当前 User/API Wallet 不存在 → 保留地址供壳层核对 signer", () => {
    expect(
      classifyReject(
        "User or API Wallet 0x2222222222222222222222222222222222222222 does not exist.",
      ),
    ).toEqual({
      kind: "apiWalletMissing",
      address: "0x2222222222222222222222222222222222222222",
    });
  });

  it("builder fee 授权被外部撤销（SIGLA-1395 testnet 实证原文）→ builderFeeNotApproved，容忍 SDK 子单前缀", () => {
    expect(classifyReject("Builder fee has not been approved.")).toEqual({
      kind: "builderFeeNotApproved",
    });
    expect(classifyReject("order 0: Builder fee has not been approved.")).toEqual({
      kind: "builderFeeNotApproved",
    });
  });

  it("expiresAfter 过期（官方 FAQ 原文 Action already expired）→ actionExpired，容忍后缀与子单前缀", () => {
    expect(classifyReject("Action already expired")).toEqual({ kind: "actionExpired" });
    expect(classifyReject("order 0: Action already expired: 1791280196872")).toEqual({
      kind: "actionExpired",
    });
  });

  it("ALO/post-only 穿价被拒（下单路径，剥 bbo/asset 尾巴后）→ postOnlyWouldMatch", () => {
    expect(
      classifyReject(
        "Post only order would have immediately matched, bbo was 0.003689@0.003696. asset=10000",
      ),
    ).toEqual({ kind: "postOnlyWouldMatch" });
  });

  it("改单路径同一拒单带 modify 前缀，不落 postOnlyWouldMatch（官方只剥 bbo 不整句改写）", () => {
    expect(
      classifyReject(
        "Error placing new order during modify: Post only order would have immediately matched, bbo was 0.003689@0.003696.",
      ),
    ).toEqual({
      kind: "raw",
      text: "Error placing new order during modify: Post only order would have immediately matched",
    });
  });

  it("未知 reject → raw（剥前缀后原文兜底，绝不吞错）", () => {
    expect(classifyReject("order 0: Some brand new HL error we don't map yet")).toEqual({
      kind: "raw",
      text: "Some brand new HL error we don't map yet",
    });
    expect(classifyReject("A new Hyperliquid rejection")).toEqual({
      kind: "raw",
      text: "A new Hyperliquid rejection",
    });
  });
});
