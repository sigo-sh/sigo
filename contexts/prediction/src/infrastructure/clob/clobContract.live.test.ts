/**
 * **Live 契约闸**：CLOB 公共读端（`/book` `/tick-size` `/neg-risk`）是否仍长成我们认得的样子。
 *
 * 为什么必须有这道闸：`mapBook.test` / `fetchBook.test` 用的是**我们自己写的夹具**，e2e 的
 * 确定性层同样如此 ⇒ 线上改字段名，整条测试链没有一层会红，盘口只会静默变空/变 0。
 *
 * 🔴 **token id 不写死**：市场会结算，写死的 id 迟早 404——那时红的是夹具过期、不是契约破裂，
 * 属于最坏的一种假红（狼来了几次之后就没人看这道闸了）。故每次从 Gamma **现取一个活市场**。
 *
 * **默认跳过**——CI 不该依赖外网。
 * 跑法：`LIVE_CLOB=1 pnpm --filter @sigla/prediction test clobContract`
 */
import { describe, expect, it } from "vitest";

const CLOB = "https://clob.polymarket.com";

/** 从 Gamma 现取一个**活市场**的 clobTokenId（避免写死会结算的 id）。 */
async function liveTokenId(): Promise<string> {
  const res = await fetch(
    "https://gamma-api.polymarket.com/events?closed=false&active=true" +
      "&order=volume24hr&ascending=false&limit=10",
  );
  expect(res.ok).toBe(true);
  const events = (await res.json()) as readonly {
    readonly markets?: readonly { readonly clobTokenIds?: string; readonly active?: boolean }[];
  }[];

  for (const event of events) {
    for (const market of event.markets ?? []) {
      // `active: false` 是 negRisk 事件里的**未激活占位**（有合法 clobTokenId 但不可交易）——
      // 拿它去问盘口会得到误导性的空本。只认 active 的。
      if (market.active === false) continue;
      const ids = JSON.parse(market.clobTokenIds ?? "[]") as readonly string[];
      if (ids[0]) return ids[0];
    }
  }
  throw new Error("Gamma 没给出任何活市场的 clobTokenId——上游可能变了");
}

describe.skipIf(!process.env["LIVE_CLOB"])("CLOB 公共读契约（Live）", () => {
  it("/book 仍带 `mapBook` 消费的字段（含顺带白拿的 tick）", async () => {
    const tokenId = await liveTokenId();
    const res = await fetch(`${CLOB}/book?token_id=${tokenId}`);
    expect(res.ok).toBe(true);
    const book = (await res.json()) as Record<string, unknown>;

    expect(book).toHaveProperty("bids");
    expect(book).toHaveProperty("asks");
    expect(book).toHaveProperty("tick_size");
    expect(Array.isArray(book["bids"])).toBe(true);

    // 档位形状：`{price, size}` 字符串金额。
    const level = (book["bids"] as readonly Record<string, unknown>[])[0];
    if (level) {
      expect(level).toHaveProperty("price");
      expect(level).toHaveProperty("size");
    }
  });

  /**
   * 🔴 官方明写「always fetch the tick size rather than assuming a value」——且这是**独立**调用，
   * 不是 `/book` 顺带那个（票据的 `useTickSize` 走它）。e2e 曾因误以为「book 顺带白拿就够了」
   * 而漏 mock 它，把夹具的假 token id 发给了真实 CLOB。
   */
  it("/tick-size 仍回 `minimum_tick_size`", async () => {
    const tokenId = await liveTokenId();
    const res = await fetch(`${CLOB}/tick-size?token_id=${tokenId}`);
    expect(res.ok).toBe(true);
    const dto = (await res.json()) as Record<string, unknown>;

    expect(dto).toHaveProperty("minimum_tick_size");
    expect(Number(dto["minimum_tick_size"])).toBeGreaterThan(0);
  });

  /** 下单路径要靠它选 exchange（negRisk 与否走不同合约）——回错了单会被拒。 */
  it("/neg-risk 仍回 `neg_risk` 布尔", async () => {
    const tokenId = await liveTokenId();
    const res = await fetch(`${CLOB}/neg-risk?token_id=${tokenId}`);
    expect(res.ok).toBe(true);
    const dto = (await res.json()) as Record<string, unknown>;

    expect(typeof dto["neg_risk"]).toBe("boolean");
  });
});
