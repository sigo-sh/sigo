/**
 * allDexsAssetCtxs —— WS 全 dex ctx 帧的解码 / 跨帧 identity / 与 universe 按下标 join（ADR-0152）。
 */
import { describe, expect, it } from "vitest";

import {
  decodeAllDexsAssetCtxs,
  joinAllDexsAssetCtxs,
  reuseUnchangedAssetCtxs,
  type AllDexsAssetCtxsFrame,
} from "./allDexsAssetCtxs";

/** 真实 wire 形状（SIGLA-894 spike 实测）：字段全是字符串，比文档多 premium / impactPxs / dayBaseVlm。 */
function wireCtx(markPx: string) {
  return {
    funding: "0.0000125",
    openInterest: "23456.78",
    prevDayPx: "64000.0",
    dayNtlVlm: "1234567890.12",
    premium: "0.0002",
    oraclePx: "65010.0",
    markPx,
    midPx: "65005.5",
    impactPxs: ["65005.0", "65006.0"],
    dayBaseVlm: "19000.5",
  };
}

const wireFrame = {
  ctxs: [
    ["", [wireCtx("65000.0"), wireCtx("3200.1")]],
    ["xyz", [wireCtx("180.25")]],
  ],
};

const universe: ReadonlyMap<string, ReadonlyArray<string>> = new Map([
  ["", ["BTC", "ETH"]],
  ["xyz", ["xyz:NVDA"]],
]);

function decoded(raw: unknown = wireFrame): AllDexsAssetCtxsFrame {
  const frame = decodeAllDexsAssetCtxs(raw);
  if (frame === undefined) throw new Error("fixture 解码失败");
  return frame;
}

describe("decodeAllDexsAssetCtxs", () => {
  it("按 dex 解出 AssetCtx，丢掉 impactPxs，保留字符串原值", () => {
    const frame = decoded();
    expect(frame.map(([dex, ctxs]) => [dex, ctxs.length])).toEqual([
      ["", 2],
      ["xyz", 1],
    ]);
    expect(frame[1]?.[1][0]).toEqual({
      dayNtlVlm: "1234567890.12",
      dayBaseVlm: "19000.5",
      funding: "0.0000125",
      openInterest: "23456.78",
      prevDayPx: "64000.0",
      markPx: "180.25",
      midPx: "65005.5",
      oraclePx: "65010.0",
      premium: "0.0002",
    });
  });

  it("midPx / premium 为 null、缺 dayBaseVlm 时原样表达缺失", () => {
    const { dayBaseVlm: _omit, ...rest } = wireCtx("1");
    const frame = decoded({ ctxs: [["", [{ ...rest, midPx: null, premium: null }]]] });
    const ctx = frame[0]?.[1][0];
    expect(ctx?.midPx).toBeNull();
    expect(ctx?.premium).toBeNull();
    expect(ctx && "dayBaseVlm" in ctx).toBe(false);
  });

  it("缺 ctxs → undefined", () => {
    expect(decodeAllDexsAssetCtxs({})).toBeUndefined();
  });
});

describe("reuseUnchangedAssetCtxs", () => {
  it("整帧内容不变 → 返回上一帧同一引用", () => {
    const prev = decoded();
    expect(reuseUnchangedAssetCtxs(prev, decoded())).toBe(prev);
  });

  it("只有一个 coin 变化 → 只有它换新，其余 ctx 与未变 dex 复用上一帧对象", () => {
    const prev = decoded();
    const next = decoded({
      ctxs: [
        ["", [wireCtx("65000.0"), wireCtx("3201.0")]],
        ["xyz", [wireCtx("180.25")]],
      ],
    });
    const merged = reuseUnchangedAssetCtxs(prev, next);
    expect(merged).not.toBe(prev);
    expect(merged[0]?.[1][0]).toBe(prev[0]?.[1][0]);
    expect(merged[0]?.[1][1]).not.toBe(prev[0]?.[1][1]);
    expect(merged[0]?.[1][1]?.markPx).toBe("3201.0");
    expect(merged[1]).toBe(prev[1]);
  });

  it("无上一帧 → 原样返回", () => {
    const next = decoded();
    expect(reuseUnchangedAssetCtxs(undefined, next)).toBe(next);
  });
});

describe("joinAllDexsAssetCtxs", () => {
  it("按 dex 名 + 下标 join 成 coin → ctx，覆盖 HIP-3", () => {
    const { ctxs, misalignedDexes } = joinAllDexsAssetCtxs(decoded(), universe);
    expect([...ctxs.keys()]).toEqual(["BTC", "ETH", "xyz:NVDA"]);
    expect(ctxs.get("xyz:NVDA")?.markPx).toBe("180.25");
    expect(misalignedDexes).toEqual([]);
  });

  it("某 dex 长度错位 → 丢弃该 dex，报告错位，其余 dex 照常 join", () => {
    const stale = new Map([
      ["", ["BTC", "ETH"]],
      ["xyz", []],
    ]);
    const { ctxs, misalignedDexes } = joinAllDexsAssetCtxs(decoded(), stale);
    expect([...ctxs.keys()]).toEqual(["BTC", "ETH"]);
    expect(misalignedDexes).toEqual(["xyz"]);
  });

  it("universe 缺该 dex 而帧里有 ctx → 视为错位", () => {
    const { ctxs, misalignedDexes } = joinAllDexsAssetCtxs(
      decoded(),
      new Map([["", ["BTC", "ETH"]]]),
    );
    expect(ctxs.has("xyz:NVDA")).toBe(false);
    expect(misalignedDexes).toEqual(["xyz"]);
  });

  it("同一帧、同一 universe → 同一 Map 引用", () => {
    const frame = decoded();
    expect(joinAllDexsAssetCtxs(frame, universe).ctxs).toBe(
      joinAllDexsAssetCtxs(frame, universe).ctxs,
    );
  });

  it("universe 重取但内容等价 → Map 引用不变", () => {
    const frame = decoded();
    const first = joinAllDexsAssetCtxs(frame, universe).ctxs;
    const refetched = new Map([...universe].map(([dex, coins]) => [dex, [...coins]]));
    expect(joinAllDexsAssetCtxs(frame, refetched).ctxs).toBe(first);
  });

  it("帧经 identity 复用后整帧不变 → join 结果同一 Map 引用", () => {
    const prev = decoded();
    const first = joinAllDexsAssetCtxs(prev, universe).ctxs;
    const next = reuseUnchangedAssetCtxs(prev, decoded());
    expect(joinAllDexsAssetCtxs(next, universe).ctxs).toBe(first);
  });
});
