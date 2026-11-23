/**
 * WS 帧调试 tap 单测。
 *
 * 核心回归（code review 发现）：per-channel ring 隔离——高频 channel 洪泛**不得**
 * 挤掉低频 channel（如账户推送）已录的帧，否则 `dump("clearinghouse")` 恒空、
 * 调「账户推送缺失」用例失效。另锁：默认关闭不录、dump 时刻升序、enabled 只读。
 */
import { describe, expect, it } from "vitest";

import { wsTap } from "./wsTap";

describe("wsTap", () => {
  it("默认关闭：record 不入帧", () => {
    wsTap.disable();
    wsTap.clear();
    wsTap.record("l2Book:ETH", { a: 1 });
    expect(wsTap.dump()).toHaveLength(0);
    expect(wsTap.enabled).toBe(false);
  });

  it("enabled 对外只读（无 setter，置位只能走 enable/disable）", () => {
    wsTap.disable();
    wsTap.clear();
    // getter-only：strict mode 下赋值抛 TypeError，sloppy 下静默忽略——两种都不得改动状态
    try {
      (wsTap as unknown as { enabled: boolean }).enabled = true;
    } catch {
      /* strict mode 抛错即预期 */
    }
    expect(wsTap.enabled).toBe(false); // 直接赋值无法开启录制
    wsTap.enable();
    expect(wsTap.enabled).toBe(true);
    wsTap.disable();
  });

  it("per-channel 隔离：高频 channel 洪泛不挤掉低频 channel 的帧", () => {
    wsTap.clear();
    wsTap.enable();

    // 低频 channel 先录一帧（模拟偶发账户推送）
    wsTap.record("clearinghouseState", { lowFreq: true });

    // 高频 channel 洪泛远超单 channel 容量（500）
    for (let i = 0; i < 5000; i++) wsTap.record("activeAssetCtx:ETH", { i });

    const account = wsTap.dump("clearinghouseState");
    expect(account).toHaveLength(1); // 低频帧仍在，未被高频淹没
    expect((account[0]!.raw as { lowFreq: boolean }).lowFreq).toBe(true);

    // 高频 channel 自身被裁到容量上限（500）
    expect(wsTap.stats()["activeAssetCtx:ETH"]).toBe(500);

    wsTap.disable();
    wsTap.clear();
  });

  it("dump 跨 channel 合并并按接收时刻升序", () => {
    wsTap.clear();
    wsTap.enable();
    wsTap.record("a", 1);
    wsTap.record("b", 2);
    wsTap.record("a", 3);
    const all = wsTap.dump();
    const times = all.map((f) => f.t);
    expect([...times].sort((x, y) => x - y)).toEqual(times); // 已升序
    expect(all).toHaveLength(3);
    wsTap.disable();
    wsTap.clear();
  });
});
