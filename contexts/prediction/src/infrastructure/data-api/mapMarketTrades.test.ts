import { describe, expect, it } from "vitest";

import { mapMarketTrades, type DataApiTradeDto } from "./fetchMarketTrades";

/**
 * fixture = 2026-07-21 实测抓取的**真实 `/trades` 响应**
 * （`market=0x4ae6…c03c` = `btc-updown-5m-1784563800`，`takerOnly=false`）。
 * 只保留 mapper 消费的字段；原始全文见 `.scratch/prediction-updown-order-book/fixtures/`。
 *
 * ⚠️ 别「修正」这里的 `timestamp`：它就是 **10 位秒**——这正是本 mapper 存在的核心理由
 * （`/book` 与 WS 是 13 位毫秒，不归一就没法比大小）。
 */
const UP_TOKEN = "103111511184933858885413836382469567835839979387329610714408744973190122291794";
const DOWN_TOKEN = "91817534104363145238878236561941451593728697403291941351325432043941727320074";

const realTrades: readonly DataApiTradeDto[] = [
  { asset: DOWN_TOKEN, price: 0.5499999725, timestamp: 1784563611 },
  { asset: UP_TOKEN, price: 0.4500000275, timestamp: 1784563611 },
  { asset: UP_TOKEN, price: 0.46, timestamp: 1784563608 },
];

describe("mapMarketTrades — Data API `/trades` 的归一", () => {
  it("🔴 时刻从【10 位秒】归一为【13 位毫秒】——与 /book / WS 同单位才能比大小", () => {
    const [first] = mapMarketTrades(realTrades);
    expect(first?.timestampMs).toBe("1784563611000");
    // 回归闸：不归一的话守卫会恒判种子更旧（1.7e9 < 1.7e12），播种等于没做。
    expect(first?.timestampMs).not.toBe("1784563611");
    expect(first?.timestampMs).toHaveLength(13);
  });

  it("方向来自 `asset`（= clobTokenId 原值），价以该 asset 自身计价", () => {
    const mapped = mapMarketTrades(realTrades);
    expect(mapped.map((t) => t.assetId)).toEqual([DOWN_TOKEN, UP_TOKEN, UP_TOKEN]);
    expect(mapped[0]?.price.toFixed(2)).toBe("0.55");
    expect(mapped[1]?.price.toFixed(2)).toBe("0.45");
  });

  it("保序（服务端已按时刻降序）⇒ 每侧首个命中即该侧最近的一笔", () => {
    const mapped = mapMarketTrades(realTrades);
    const newestUp = mapped.find((t) => t.assetId === UP_TOKEN);
    expect(newestUp?.timestampMs).toBe("1784563611000");
  });

  it("残行丢弃：缺 asset / 缺价 / 缺时刻的行不参与播种（宁可少一笔，不拿残行凑数）", () => {
    const mapped = mapMarketTrades([
      { asset: null, price: 0.5, timestamp: 1784563611 },
      { asset: UP_TOKEN, price: null, timestamp: 1784563611 },
      { asset: UP_TOKEN, price: 0.46, timestamp: null },
      { asset: "", price: 0.46, timestamp: 1784563611 },
      ...realTrades,
    ]);
    expect(mapped).toHaveLength(3);
  });
});
