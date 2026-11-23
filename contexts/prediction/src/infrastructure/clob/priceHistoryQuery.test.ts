import { describe, expect, it } from "vitest";

import { priceHistoryRangeForWindow, priceHistorySearchParams } from "./priceHistoryQuery";

/**
 * 判官 = <https://docs.polymarket.com/api-reference/markets/get-prices-history.md>：
 * `interval` 是**以当下为终点**的时长，与 `startTs`/`endTs` **互斥**。
 *
 * 🔴 这条互斥不是纸面规矩——2026-07-29 实测一个已结算 updown 窗（`bitcoin-up-or-down-on-july-26-2026`
 * 的 UP token）：`interval=1h` 返 `{"history":[]}`（窗口早不在「最近 1 小时」里），
 * 同一 token 换 `startTs`/`endTs` 取窗口区间即返满段曲线。
 */
describe("priceHistorySearchParams — interval 与 startTs/endTs 互斥（官方 spec）", () => {
  it("interval 档：带默认 fidelity，**不带** startTs/endTs", () => {
    expect(priceHistorySearchParams({ interval: "1h" })).toEqual({ interval: "1h", fidelity: 1 });
  });

  it("区间档：带 startTs/endTs，**不带** interval（否则上游按 interval 解释、区间被忽略）", () => {
    const params = priceHistorySearchParams({ startTs: 1_784_995_200, endTs: 1_785_081_600 });
    expect(params["startTs"]).toBe(1_784_995_200);
    expect(params["endTs"]).toBe(1_785_081_600);
    expect(params).not.toHaveProperty("interval");
  });

  it("区间档的默认 fidelity 按跨度查表：1 天窗 → 15 分钟", () => {
    const startTs = 1_784_995_200;
    expect(priceHistorySearchParams({ startTs, endTs: startTs + 24 * 3600 })["fidelity"]).toBe(15);
  });

  it("🔴 短窗（5 分钟）落最细那档 = 1 分钟——采粗了整段窗口会塌成一两个点", () => {
    const startTs = 1_784_995_200;
    expect(priceHistorySearchParams({ startTs, endTs: startTs + 5 * 60 })["fidelity"]).toBe(1);
  });

  it("显式 fidelity 覆盖默认（两档都是）", () => {
    expect(priceHistorySearchParams({ interval: "1d" }, 3)["fidelity"]).toBe(3);
    expect(
      priceHistorySearchParams({ startTs: 1_784_995_200, endTs: 1_785_081_600 }, 3)["fidelity"],
    ).toBe(3);
  });
});

describe("priceHistoryRangeForWindow — 已过去的窗按区间取（票 06）", () => {
  const windowStartMs = 1_784_995_200_123;
  const windowEndMs = 1_785_081_600_456;

  it("窗口已过 → 区间档（ms 换成 unix 秒）", () => {
    expect(priceHistoryRangeForWindow({ windowStartMs, windowEndMs, windowEnded: true })).toEqual({
      startTs: 1_784_995_200,
      endTs: 1_785_081_600,
    });
  });

  it("窗口没过（直播 / 未开始）→ 看最近 1 小时的实时尾巴", () => {
    expect(priceHistoryRangeForWindow({ windowStartMs, windowEndMs, windowEnded: false })).toEqual({
      interval: "1h",
    });
  });

  it("🔴 判据是「窗口过了没」而**不是** phase：官方卡着没 resolve 的旧窗照样按区间取", () => {
    // 该态的 `phase` 是 `awaiting` / 甚至 null（代理挂），但历史早就不在最近 1 小时里。
    // 按 phase 分派会让这类窗静默显示「无概率历史」（PRD US 6/8/32）。
    expect(
      priceHistoryRangeForWindow({ windowStartMs, windowEndMs, windowEnded: true }),
    ).not.toHaveProperty("interval");
  });

  it("窗口两端缺任一 → 回退实时尾巴（没有区间可取，不编一个）", () => {
    expect(
      priceHistoryRangeForWindow({ windowStartMs: null, windowEndMs, windowEnded: true }),
    ).toEqual({ interval: "1h" });
    expect(
      priceHistoryRangeForWindow({ windowStartMs, windowEndMs: null, windowEnded: true }),
    ).toEqual({ interval: "1h" });
  });
});
