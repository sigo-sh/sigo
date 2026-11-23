import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import type { UserFill } from "./AccountDto";
import { Fill, fillFromUserFill, type FillFields } from "./Fill";

function makeFill(overrides: Partial<FillFields> = {}): Fill {
  return new Fill({
    oid: 123,
    tid: 9001,
    coin: "ETH",
    side: "buy",
    price: "1658.8",
    size: "0.1",
    timestamp: 1_700_000_000_000,
    dir: "Open Long",
    fee: "0.16",
    closedPnl: "0",
    hash: "0xabc123def456abc123def456abc123def456abc123def456abc123def456abcd",
    ...overrides,
  });
}

function makeFillWithoutDir(side: "buy" | "sell"): Fill {
  return new Fill({
    oid: 123,
    tid: 9001,
    coin: "ETH",
    side,
    price: "1658.8",
    size: "0.1",
    timestamp: 1_700_000_000_000,
    fee: "0.16",
    closedPnl: "0",
    hash: "0xabc123def456abc123def456abc123def456abc123def456abc123def456abcd",
  });
}

describe("Fill — 构造 & 字段", () => {
  it("字段保真 + 金融值 BigNumber 化", () => {
    const f = makeFill();
    expect(f.oid).toBe(123);
    expect(f.tid).toBe(9001);
    expect(f.coin).toBe("ETH");
    expect(f.side).toBe("buy");
    expect(f.price).toBeInstanceOf(BigNumber);
    expect(f.price.toFixed()).toBe("1658.8");
    expect(f.size.toFixed()).toBe("0.1");
    expect(f.fee.toFixed()).toBe("0.16");
    expect(f.closedPnl.toFixed()).toBe("0");
  });

  it("builderFee 缺省 → 0", () => {
    expect(makeFill().builderFee.toFixed()).toBe("0");
  });

  it("NaN/空串金融值守卫到 0", () => {
    const f = makeFill({ price: "abc", fee: "" });
    expect(f.price.toFixed()).toBe("0");
    expect(f.fee.toFixed()).toBe("0");
  });
});

describe("Fill — directionLabel", () => {
  it("HL dir 原文优先", () => {
    expect(makeFill({ dir: "Close Short" }).directionLabel).toBe("Close Short");
  });

  it("dir 缺省回退 Buy/Sell", () => {
    expect(makeFillWithoutDir("buy").directionLabel).toBe("Buy");
    expect(makeFillWithoutDir("sell").directionLabel).toBe("Sell");
  });
});

describe("Fill — tradeValue", () => {
  it("tradeValue = price × size（BigNumber 精度）", () => {
    const f = makeFill({ price: "1658.8", size: "0.1" });
    expect(f.tradeValue.toFixed()).toBe("165.88");
  });
});

describe("Fill — totalFee / netClosedPnl（净额口径）", () => {
  it("fee 已包含 builderFee，totalFee 不重复累加", () => {
    const f = makeFill({ fee: "0.181849", builderFee: "0.09571" });
    expect(f.totalFee.toFixed()).toBe("0.181849");
  });

  it("开仓 fill：netClosedPnl = -totalFee", () => {
    const f = makeFill({ fee: "0.16", closedPnl: "0" });
    expect(f.netClosedPnl.toFixed()).toBe("-0.16");
  });

  it("平仓 fill：netClosedPnl = closedPnl − fee", () => {
    const f = makeFill({ fee: "0.067589", builderFee: "0.035573", closedPnl: "0.542031" });
    expect(f.netClosedPnl.toFixed()).toBe("0.474442");
  });

  it("maker 返佣（负 fee）→ 净额加回", () => {
    const f = makeFill({ fee: "-0.05", closedPnl: "1" });
    expect(f.netClosedPnl.toFixed()).toBe("1.05");
  });
});

describe("Fill — hasRealizedPnl", () => {
  it("closedPnl ≠ 0 → true（平仓/减仓）", () => {
    expect(makeFill({ closedPnl: "1.98" }).hasRealizedPnl).toBe(true);
    expect(makeFill({ closedPnl: "-1.04" }).hasRealizedPnl).toBe(true);
  });

  it("closedPnl = 0 → false（开仓）", () => {
    expect(makeFill({ closedPnl: "0" }).hasRealizedPnl).toBe(false);
  });
});

describe("Fill — hasExplorerLink", () => {
  it("正常 hash → true", () => {
    expect(makeFill().hasExplorerLink).toBe(true);
  });

  it("TWAP 全 0 占位 hash → false", () => {
    const zero = `0x${"0".repeat(64)}`;
    expect(makeFill({ hash: zero }).hasExplorerLink).toBe(false);
  });

  it("空串 → false", () => {
    expect(makeFill({ hash: "" }).hasExplorerLink).toBe(false);
  });
});

describe("Fill — key", () => {
  it("用完整稳定 wire fingerprint 区分同 tx、同 order、tid=0 的部分成交", () => {
    const first = makeFill({
      oid: 949_632_907_431,
      tid: 0,
      coin: "HYPE",
      side: "sell",
      price: "43.125",
      size: "123.45",
      timestamp: 1_756_091_458_143,
      hash: "0xb8d8f33e9ca107634184acf8013809cf6cb094cc430b3bc3c18ee38decd9c5b4",
    });
    const second = makeFill({
      oid: 949_632_907_431,
      tid: 0,
      coin: "HYPE",
      side: "sell",
      price: "43.124",
      size: "67.89",
      timestamp: 1_756_091_458_144,
      hash: "0xb8d8f33e9ca107634184acf8013809cf6cb094cc430b3bc3c18ee38decd9c5b4",
    });

    expect(first.key).toBe(
      '["0xb8d8f33e9ca107634184acf8013809cf6cb094cc430b3bc3c18ee38decd9c5b4",0,949632907431,1756091458143,"HYPE","43.125","123.45","sell"]',
    );
    expect(second.key).not.toBe(first.key);
  });
});

describe("fillFromUserFill", () => {
  it("DTO → entity 映射保真（含可选字段缺省）", () => {
    const dto: UserFill = {
      oid: 7,
      tid: 42,
      coin: "SOL",
      side: "sell",
      px: "221.4",
      sz: "38",
      timestamp: 1_700_000_001_000,
      fee: "0.47",
      closedPnl: "-1.04",
      hash: "0xdeadbeef00000000000000000000000000000000000000000000000000000001",
    };
    const f = fillFromUserFill(dto);
    expect(f.tid).toBe(42);
    expect(f.price.toFixed()).toBe("221.4");
    expect(f.builderFee.toFixed()).toBe("0");
    expect(f.dir).toBeUndefined();
    expect(f.directionLabel).toBe("Sell");
    expect(f.netClosedPnl.toFixed()).toBe("-1.51");
  });
});
