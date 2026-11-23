import { describe, expect, it } from "vitest";

import { decodeRunDelivery } from "./deliveryWire";

describe("decodeRunDelivery（SIG-234 从核心线程 wire 收回）", () => {
  const delivery = {
    deliveryId: "d1",
    receivedAt: "2026-11-16T08:00:00.000Z",
    signal: { ticker: "BTCUSDT", action: "buy" as const, price: "64000" },
    extras: { rsi: 71.5 },
    notes: [{ kind: "invalid_field" as const, field: "size" }],
    rest: '{"size":"abc"}',
    restTruncated: false,
    test: false,
  };

  it("webhook 来件引用（SIGLA-2439 / 2440）；缺键 / null → null；坏形状 → undefined", () => {
    expect(decodeRunDelivery(delivery)).toEqual(delivery);
    expect(decodeRunDelivery(undefined)).toBeNull();
    expect(decodeRunDelivery(null)).toBeNull();
    expect(decodeRunDelivery({ deliveryId: 1 })).toBeUndefined();
    expect(decodeRunDelivery({ ...delivery, signal: { action: "hold" } })).toBeUndefined();
  });

  it("SIGLA-2439 旧形状（只有 id 与时刻）补空缺省；新服务端多带的键丢掉", () => {
    const old = { deliveryId: "d1", receivedAt: "2026-11-16T08:00:00.000Z" };
    expect(decodeRunDelivery({ ...old, future: 1 })).toEqual({
      ...old,
      signal: {},
      extras: {},
      notes: [],
      rest: "",
      restTruncated: false,
      test: false,
    });
  });
});
