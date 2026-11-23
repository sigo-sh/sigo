/**
 * **Live 契约闸**：官网私有 BFF `crypto-price` 的响应形状与 `variant` 语义是否仍成立
 * （ADR-0065 Addendum 9 / PRD D-E 第 ① 层）。
 *
 * 为什么必须有这道闸：Price to Beat 依赖的是一个**官方文档未收录的私有 BFF**——外部约定，
 * 我们无权也无从收到变更通知。它挂掉我们会知道（502 + 降级显 `—`），但它**悄悄改形状**
 * 不会有任何声响：`openPrice` 换成字符串、字段改名、`completed` 语义翻转，代码不报错、
 * 单测不红，**用户只会看到一条错的参考线**。本域已有**两次** d.ts / 文档撒谎前科
 * （承诺的导出被运行时摇掉、参数被静默忽略）⇒ 契约测试不是可选项。
 *
 * **默认跳过**（ADR-0050/0051 分层：确定性层进 CI、Live 层手动）——CI 不该依赖外网。
 * 跑法：`LIVE_POLY_BFF=1 pnpm --filter @sigla/prediction test cryptoWindowContract`
 */
import { describe, expect, it } from "vitest";

import {
  isAllowedWindowVariant,
  windowVariantForCadence,
} from "../../domain/value-objects/cryptoWindowVariant";
import { fetchCryptoWindow } from "./fetchCryptoWindow";

/** 对齐到最近的 5m 边界。 */
function floorTo(seconds: number, bucketSeconds: number): number {
  return Math.floor(seconds / bucketSeconds) * bucketSeconds;
}

const iso = (epochSeconds: number): string => new Date(epochSeconds * 1000).toISOString();

describe.skipIf(!process.env["LIVE_POLY_BFF"])("crypto-price 契约（Live）", () => {
  const nowSeconds = Math.floor(Date.now() / 1000);
  const liveStart = floorTo(nowSeconds, 300);

  it("直播窗口：openPrice 是有限数、closePrice 为 null、completed 为 false", async () => {
    const dto = await fetchCryptoWindow({
      symbol: "BTC",
      variant: "fiveminute",
      eventStartTime: iso(liveStart),
      endDate: iso(liveStart + 300),
    });

    // 🔴 形状断言——`openPrice` 一旦变成字符串 / 改名，这条立刻红。
    expect(typeof dto.openPrice).toBe("number");
    expect(Number.isFinite(dto.openPrice!)).toBe(true);
    expect(dto.completed).toBe(false);

    // 语义 sanity：BTC 不可能是 0 或负数。抓「换成另一个源 / 单位」这类漂移的粗闸。
    expect(dto.openPrice!).toBeGreaterThan(0);
  });

  it("已结算窗口：completed 翻 true 且 closePrice 落地", async () => {
    // 往回两个窗口，确保已结算。
    const settledStart = liveStart - 600;
    const dto = await fetchCryptoWindow({
      symbol: "BTC",
      variant: "fiveminute",
      eventStartTime: iso(settledStart),
      endDate: iso(settledStart + 300),
    });

    expect(dto.completed).toBe(true);
    expect(typeof dto.closePrice).toBe("number");
    expect(Number.isFinite(dto.closePrice!)).toBe(true);
  });

  it("🔴 `fifteen` 与 `fifteenminute` 仍是**两个不同的东西** —— 白名单的存在理由", async () => {
    // 若哪天上游把两者统一了，这条会红 ⇒ 提示我们可以放宽白名单（好消息，但要人来判）。
    // 若上游反过来把 `fifteen` 废掉，上一条 / 直播那条会先红。
    const start = floorTo(nowSeconds, 900);
    const params = { symbol: "BTC", eventStartTime: iso(start), endDate: iso(start + 900) };

    const correct = await fetchCryptoWindow({ ...params, variant: "fifteen" });
    const wrong = await fetchCryptoWindow({ ...params, variant: "fifteenminute" });

    // 关键不是「哪个对」，而是**两者不同** ⇒ variant 是语义参数，写错会静默拿到别的数。
    expect(correct.openPrice).not.toBe(wrong.openPrice);
    // 且我们的白名单确实只放行前者。
    expect(isAllowedWindowVariant("fifteen")).toBe(true);
    expect(isAllowedWindowVariant("fifteenminute")).toBe(false);
    expect(windowVariantForCadence("15M")).toBe("fifteen");
  });

  it("未开始的未来窗口：openPrice 为 null（**不是错误**，下注开放）", async () => {
    const futureStart = liveStart + 600;
    const dto = await fetchCryptoWindow({
      symbol: "BTC",
      variant: "fiveminute",
      eventStartTime: iso(futureStart),
      endDate: iso(futureStart + 300),
    });

    expect(dto.openPrice).toBeNull();
    expect(dto.completed).toBe(false);
  });
});
