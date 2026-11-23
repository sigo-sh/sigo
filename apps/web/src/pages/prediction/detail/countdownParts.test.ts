import { describe, expect, it } from "vitest";

import { closingNoticeSeconds, countdownParts } from "./countdownParts";

describe("countdownParts — 大时钟 / Closing 警示条共用的那一份拆分（A-18 D3/D9）", () => {
  it("不足 1h 的窗不出 HRS 段（5m/15m 档就是稿画的那两段）", () => {
    expect(countdownParts(2 * 60_000 + 17_000)).toEqual({
      hours: null,
      minutes: 2,
      seconds: 17,
      totalSeconds: 137,
      urgent: false,
      closingSoon: false,
    });
  });

  it("🔴 ≥1h 的窗多出 HRS 段——稿只画到 mm:ss，而 1H/4h/daily 档存在", () => {
    // 3h 07m 09s。分钟位必须是**小时内的余数**（7），不是总分钟（187）。
    const parts = countdownParts((3 * 3600 + 7 * 60 + 9) * 1000)!;
    expect(parts.hours).toBe(3);
    expect(parts.minutes).toBe(7);
    expect(parts.seconds).toBe(9);
  });

  it("恰好 1h 就开始出 HRS 段（边界在 3600s 不在 3599s）", () => {
    expect(countdownParts(3_600_000)!.hours).toBe(1);
    expect(countdownParts(3_599_000)!.hours).toBeNull();
  });

  it("≤30s 转 urgent（稿的时钟红色阈值）；31s 不算", () => {
    expect(countdownParts(30_000)!.urgent).toBe(true);
    expect(countdownParts(31_000)!.urgent).toBe(false);
  });

  it("🔴 `closingSoon` 是**另一个**阈值（≤20s），不与时钟红色的 30s 共用", () => {
    // 稿的 `UDHeader` 在 30s 转红、`UDQuickTicket` 在 20s 才挂警示条——两个数不是笔误，
    // 合并成一个会让警示条早出 10 秒。
    expect(countdownParts(20_000)!.closingSoon).toBe(true);
    expect(countdownParts(21_000)!.closingSoon).toBe(false);
    // 25s：时钟已红，但还不该挂警示条。
    const midway = countdownParts(25_000)!;
    expect(midway.urgent).toBe(true);
    expect(midway.closingSoon).toBe(false);
  });

  it("🔴 已过期 / 无窗口 → null，**不出 `00:00`**：那是在骗用户还有 0 秒可交易", () => {
    expect(countdownParts(0)).toBeNull();
    expect(countdownParts(-1)).toBeNull();
    expect(countdownParts(null)).toBeNull();
  });

  it("秒数向下取整（剩 1.9s 显 1s，不四舍五入成 2s 虚报余量）", () => {
    expect(countdownParts(1_900)!.seconds).toBe(1);
    expect(countdownParts(1_900)!.totalSeconds).toBe(1);
  });
});

describe("closingNoticeSeconds — `Closing in Ns` 出不出（A-18 D9）", () => {
  const live = { isLiveWindow: true, isOpen: true, remainingMs: 15_000 };

  it("直播窗 + 盘还开着 + 剩 ≤20s ⇒ 出，且给的是秒数", () => {
    expect(closingNoticeSeconds(live)).toBe(15);
  });

  it("🔴 未来窗不出——那 20 秒是**要开盘**，不是要收单", () => {
    expect(closingNoticeSeconds({ ...live, isLiveWindow: false })).toBeNull();
  });

  it("🔴 盘已终结不出——已经没有「快来不及了」这回事", () => {
    expect(closingNoticeSeconds({ ...live, isOpen: false })).toBeNull();
  });

  it("还早（>20s）不出；已过期不出", () => {
    expect(closingNoticeSeconds({ ...live, remainingMs: 21_000 })).toBeNull();
    expect(closingNoticeSeconds({ ...live, remainingMs: null })).toBeNull();
  });
});
