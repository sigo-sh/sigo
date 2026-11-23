import { describe, expect, it } from "vitest";

import { liveCloidOf, liveWriteKeyOf } from "./write";

// 实盘写的 cloid（SIGLA-2041，spec §12 第 7 条）：由部署 + 幂等键（+ 仓位级离场单的腿）确定性派生，strategy 与 Bot 共用这一份。
// 重发同一个键必须得到同一个 cloid，Bot 才能按它认出是同一笔、不重复下单；RPC 断了 strategy 也能自己算出它去查单。

const KEY = { barOpenTime: Date.UTC(2026, 10, 13, 8), seq: 0 };
const cloidOf = (
  deploymentId: string,
  key: typeof KEY & { source?: "sync" | "lifecycle" },
  leg?: "tp" | "sl",
) => liveCloidOf(deploymentId, liveWriteKeyOf(key), leg);

describe("liveWriteKeyOf", () => {
  it("命名空间:K 线:序号；缺省命名空间 = bar（收盘下单）", () => {
    expect(liveWriteKeyOf(KEY)).toBe(`bar:${String(KEY.barOpenTime)}:0`);
    expect(liveWriteKeyOf({ ...KEY, seq: 2, source: "sync" })).toBe(
      `sync:${String(KEY.barOpenTime)}:2`,
    );
    expect(liveWriteKeyOf({ ...KEY, source: "lifecycle" })).toBe(
      `lifecycle:${String(KEY.barOpenTime)}:0`,
    );
  });
});

describe("liveCloidOf", () => {
  it("128 位 hex，最高位置 1（> 2^53，SDK 不会把它当 oid）", async () => {
    const cloid = await cloidOf("dep-1", KEY);
    expect(cloid).toMatch(/^0x[0-9a-f]{32}$/);
    expect(Number.parseInt(cloid.slice(2, 3), 16)).toBeGreaterThanOrEqual(8);
  });

  it("同一部署、同一键、同一条腿恒得同一个 cloid", async () => {
    expect(await cloidOf("dep-1", KEY)).toBe(await cloidOf("dep-1", { ...KEY }));
    expect(await cloidOf("dep-1", KEY, "sl")).toBe(await cloidOf("dep-1", KEY, "sl"));
  });

  it("部署、K 线、序号、命名空间、腿任一不同，cloid 就不同", async () => {
    const base = await cloidOf("dep-1", KEY);
    const variants = await Promise.all([
      cloidOf("dep-2", KEY),
      cloidOf("dep-1", { ...KEY, barOpenTime: KEY.barOpenTime + 1 }),
      cloidOf("dep-1", { ...KEY, seq: 1 }),
      cloidOf("dep-1", { ...KEY, source: "sync" }),
      cloidOf("dep-1", { ...KEY, source: "lifecycle" }),
      cloidOf("dep-1", KEY, "tp"),
      cloidOf("dep-1", KEY, "sl"),
    ]);
    expect(new Set([base, ...variants]).size).toBe(variants.length + 1);
  });

  it("派生规则冻结：改了它，重启前后的同一笔就对不上、会重复下单", async () => {
    expect(await cloidOf("dep-1", KEY)).toBe("0xad2eb4afe2c4e676ba029ff6139eade8");
  });
});
