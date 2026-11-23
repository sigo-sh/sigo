import { describe, expect, it, vi } from "vitest";

import { normalizeNotificationFill, recoverNotificationFills } from "./fillSource";

const fill = { coin: "xyz:BRK.B", time: 1000, tid: 1, oid: 2, hash: "0xabc", px: "999", sz: "123" };
describe("HL notification source", () => {
  it("去重键包含钱包/coin/时间/order/hash，不把 tid 误认为全局唯一", () => {
    const first = normalizeNotificationFill("0xABC", fill);
    expect(first).toEqual({
      account: "0xabc",
      coin: "xyz:BRK.B",
      occurredAt: 1000,
      eventKey: "0xabc|xyz:BRK.B|1000|1|2|0xabc",
    });
    expect(normalizeNotificationFill("0xDEF", fill).eventKey).not.toBe(first.eventKey);
    expect(normalizeNotificationFill("0xABC", { ...fill, coin: "#10" }).eventKey).not.toBe(
      first.eventKey,
    );
    expect(first).not.toHaveProperty("px");
  });
  it("满页重叠边界；同毫秒饱和显式报恢复失败，不能跳过该毫秒", async () => {
    const received = vi.fn();
    const read = vi
      .fn()
      .mockResolvedValue(Array.from({ length: 2000 }, (_, tid) => ({ ...fill, tid })));
    await expect(recoverNotificationFills(read, "0xabc", 1000, 2000, received)).rejects.toThrow(
      "timestamp saturated",
    );
    expect(read).toHaveBeenCalledExactlyOnceWith(1000, 2000);
  });
  it("保留官方首个现货交易对 PURR/USDC 的协议 coin", () => {
    expect(normalizeNotificationFill("0xabc", { ...fill, coin: "PURR/USDC" }).coin).toBe(
      "PURR/USDC",
    );
  });
  it("补查只取最近五分钟；小页结束", async () => {
    const read = vi.fn().mockResolvedValue([]);
    await recoverNotificationFills(read, "0xabc", 0, 400_000, vi.fn());
    expect(read).toHaveBeenCalledExactlyOnceWith(100_000, 400_000);
  });
});
