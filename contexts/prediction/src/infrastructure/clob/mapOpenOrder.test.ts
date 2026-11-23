import { describe, expect, it } from "vitest";

import type { ClobOpenOrderDto } from "./createClobOrdersClient";
import { mapOpenOrder } from "./mapOpenOrder";

const dto = (overrides: Partial<ClobOpenOrderDto> = {}): ClobOpenOrderDto => ({
  id: "0xoid",
  status: "live",
  market: "0xcond",
  asset_id: "tok-1",
  side: "BUY",
  original_size: "1000",
  size_matched: "0",
  price: "0.42",
  outcome: "Yes",
  expiration: "0",
  order_type: "GTC",
  ...overrides,
});

describe("mapOpenOrder", () => {
  it("字段直映 + 数值交给 entity 归一（total 从字符串价×量算出）", () => {
    const o = mapOpenOrder(dto({ price: "0.42", original_size: "1000", size_matched: "320" }));
    expect(o.id).toBe("0xoid");
    expect(o.asset).toBe("tok-1");
    expect(o.conditionId).toBe("0xcond");
    expect(o.total.toString()).toBe("420");
    expect(o.filledFraction.toString()).toBe("0.32");
  });

  it("GTC / expiration=0 → until-cancelled（null）", () => {
    expect(mapOpenOrder(dto({ order_type: "GTC", expiration: "0" })).expirationMs).toBeNull();
  });

  it("GTD + 正 unix 秒 → ms（×1000）", () => {
    const o = mapOpenOrder(dto({ order_type: "GTD", expiration: "1780000000" }));
    expect(o.expirationMs).toBe(1_780_000_000_000);
    expect(o.isUntilCancelled).toBe(false);
  });

  it("GTD 但 expiration=0/脏值 → null（不伪造到期）", () => {
    expect(mapOpenOrder(dto({ order_type: "GTD", expiration: "0" })).expirationMs).toBeNull();
    expect(mapOpenOrder(dto({ order_type: "GTD", expiration: "" })).expirationMs).toBeNull();
  });

  it("side 大小写归一；非 SELL 即 BUY", () => {
    expect(mapOpenOrder(dto({ side: "sell" })).side).toBe("SELL");
    expect(mapOpenOrder(dto({ side: "BUY" })).side).toBe("BUY");
    expect(mapOpenOrder(dto({ side: "" })).side).toBe("BUY");
  });

  it("meta 富化透传；缺 meta → title/subtitle/icon 全 null（降级）", () => {
    const enriched = mapOpenOrder(dto(), {
      title: "Will BTC close above $120k?",
      subtitle: "Crypto",
      icon: "https://img/x.png",
    });
    expect(enriched.title).toBe("Will BTC close above $120k?");
    expect(enriched.subtitle).toBe("Crypto");
    expect(enriched.icon).toBe("https://img/x.png");

    const bare = mapOpenOrder(dto());
    expect(bare.title).toBeNull();
    expect(bare.subtitle).toBeNull();
    expect(bare.icon).toBeNull();
  });
});
