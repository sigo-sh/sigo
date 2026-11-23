import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import type { AccountPosition } from "./AccountDto";
import { Position, positionFromAccountPosition, type PositionFields } from "./Position";

function makePosition(overrides: Partial<PositionFields> = {}): Position {
  return new Position({
    coin: "ETH",
    signedSize: "1.5",
    entryPrice: "2311",
    leverage: 10,
    marginMode: "cross",
    liquidationPrice: "1800",
    ...overrides,
  });
}

describe("Position — 构造 & 字段", () => {
  it("字段保真 + 金融值 BigNumber 化", () => {
    const p = makePosition();
    expect(p.coin).toBe("ETH");
    expect(p.signedSize).toBeInstanceOf(BigNumber);
    expect(p.signedSize.toFixed()).toBe("1.5");
    expect(p.entryPrice.toFixed()).toBe("2311");
    expect(p.leverage).toBe(10);
    expect(p.marginMode).toBe("cross");
    expect(p.liquidationPrice?.toFixed()).toBe("1800");
  });

  it("liquidationPrice null / undefined / 空串 → null", () => {
    expect(makePosition({ liquidationPrice: null }).liquidationPrice).toBeNull();
    expect(makePosition({ liquidationPrice: undefined }).liquidationPrice).toBeNull();
    expect(makePosition({ liquidationPrice: "" }).liquidationPrice).toBeNull();
  });

  it("marginUsed 采信 HL 快照（BigNumber 化），缺省 = 0", () => {
    expect(makePosition({ marginUsed: "2043.70" }).marginUsed.toFixed()).toBe("2043.7");
    expect(makePosition({ marginUsed: undefined }).marginUsed.toFixed()).toBe("0");
    expect(makePosition({ marginUsed: "" }).marginUsed.toFixed()).toBe("0");
  });

  it("cumFunding 三窗口采信 HL 快照（BigNumber，正值=已付），缺省全 0", () => {
    const funding = makePosition({
      cumFunding: { allTime: "1.20", sinceOpen: "0.86", sinceChange: "-0.17" },
    }).cumFunding;
    expect(funding.allTime.toFixed()).toBe("1.2");
    expect(funding.sinceOpen.toFixed()).toBe("0.86");
    expect(funding.sinceChange.toFixed()).toBe("-0.17");
    const missing = makePosition().cumFunding;
    expect(
      [missing.allTime, missing.sinceOpen, missing.sinceChange].map((v) => v.toFixed()),
    ).toEqual(["0", "0", "0"]);
  });
});

describe("Position — direction / isLong / isShort / isFlat", () => {
  it("正数 = long", () => {
    const p = makePosition({ signedSize: "1.5" });
    expect(p.isLong).toBe(true);
    expect(p.isShort).toBe(false);
    expect(p.isFlat).toBe(false);
    expect(p.direction).toBe("long");
  });

  it("负数 = short", () => {
    const p = makePosition({ signedSize: "-1.5" });
    expect(p.isLong).toBe(false);
    expect(p.isShort).toBe(true);
    expect(p.isFlat).toBe(false);
    expect(p.direction).toBe("short");
  });

  it("零 = flat", () => {
    const p = makePosition({ signedSize: "0" });
    expect(p.isLong).toBe(false);
    expect(p.isShort).toBe(false);
    expect(p.isFlat).toBe(true);
    expect(p.direction).toBe("flat");
  });

  it("空串 / null 等价 0 = flat", () => {
    expect(makePosition({ signedSize: "" }).direction).toBe("flat");
    expect(makePosition({ signedSize: null }).direction).toBe("flat");
  });
});

describe("Position — absSize / entryNotional", () => {
  it("absSize 取绝对值", () => {
    expect(makePosition({ signedSize: "1.5" }).absSize.toFixed()).toBe("1.5");
    expect(makePosition({ signedSize: "-1.5" }).absSize.toFixed()).toBe("1.5");
    expect(makePosition({ signedSize: "0" }).absSize.toFixed()).toBe("0");
  });

  it("entryNotional = |size| × entryPrice（BigNumber 精度）", () => {
    const p = makePosition({ signedSize: "-0.1", entryPrice: "2311" });
    expect(p.entryNotional.toFixed()).toBe("231.1");
  });
});

describe("Position — marginMode", () => {
  it("isCross / isIsolated 二选一", () => {
    expect(makePosition({ marginMode: "cross" }).isCross).toBe(true);
    expect(makePosition({ marginMode: "cross" }).isIsolated).toBe(false);
    expect(makePosition({ marginMode: "isolated" }).isCross).toBe(false);
    expect(makePosition({ marginMode: "isolated" }).isIsolated).toBe(true);
  });
});

describe("positionFromAccountPosition mapper", () => {
  function rawPosition(overrides: Partial<AccountPosition> = {}): AccountPosition {
    return {
      coin: "BTC",
      szi: "-0.5",
      entryPx: "74000",
      leverage: 25,
      marginMode: "isolated",
      liquidationPx: "82000",
      ...overrides,
    };
  }

  it("isolated short 全字段映射", () => {
    const p = positionFromAccountPosition(rawPosition());
    expect(p.coin).toBe("BTC");
    expect(p.signedSize.toFixed()).toBe("-0.5");
    expect(p.entryPrice.toFixed()).toBe("74000");
    expect(p.leverage).toBe(25);
    expect(p.marginMode).toBe("isolated");
    expect(p.isShort).toBe(true);
    expect(p.isIsolated).toBe(true);
    expect(p.liquidationPrice?.toFixed()).toBe("82000");
  });

  it("cross long + 无强平价（null）", () => {
    const p = positionFromAccountPosition(
      rawPosition({ szi: "2", marginMode: "cross", liquidationPx: null }),
    );
    expect(p.isLong).toBe(true);
    expect(p.isCross).toBe(true);
    expect(p.liquidationPrice).toBeNull();
  });

  it("无 liquidationPx 字段（undefined）→ null", () => {
    const { liquidationPx: _drop, ...rest } = rawPosition();
    const p = positionFromAccountPosition(rest as AccountPosition);
    expect(p.liquidationPrice).toBeNull();
  });

  it("透传 HL 权威 marginUsed / cumFunding", () => {
    const p = positionFromAccountPosition(
      rawPosition({
        marginUsed: "816.50",
        cumFunding: { allTime: "3.5", sinceOpen: "-0.17", sinceChange: "0.02" },
      }),
    );
    expect(p.marginUsed.toFixed()).toBe("816.5");
    expect(p.cumFunding.allTime.toFixed()).toBe("3.5");
    expect(p.cumFunding.sinceOpen.toFixed()).toBe("-0.17");
    expect(p.cumFunding.sinceChange.toFixed()).toBe("0.02");
  });

  it("DTO 缺 marginUsed / cumFunding → entity 回退 0", () => {
    const p = positionFromAccountPosition(rawPosition());
    expect(p.marginUsed.toFixed()).toBe("0");
    expect(p.cumFunding.sinceOpen.toFixed()).toBe("0");
    expect(p.cumFunding.allTime.toFixed()).toBe("0");
  });
});

describe("Position.notionalAt", () => {
  it("名义价值 = |size| × mark（空仓同样取绝对值）", () => {
    const short = new Position({
      coin: "ETH",
      signedSize: "-0.0046",
      entryPrice: "2353",
      leverage: 1,
      marginMode: "isolated",
    });
    expect(short.notionalAt("2407.1").toFixed()).toBe("11.07266");
  });
});
