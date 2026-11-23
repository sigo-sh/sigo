import { describe, expect, it } from "vitest";

import { infoRequestWeight } from "./throttle";

// 判官：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits
// clearinghouseState 权重 2；其余已文档化的 info 请求 20；userFills / userFillsByTime / userFunding 每返回 20 条再加 1。
describe("infoRequestWeight：实盘账户读取的 HL 权重（SIGLA-2045）", () => {
  it.each([
    ["clearinghouseState", 0, 2],
    ["spotClearinghouseState", 0, 2],
    ["frontendOpenOrders", 0, 20],
    ["userFillsByTime", 0, 20],
    ["userFillsByTime", 19, 20],
    ["userFillsByTime", 45, 22],
    ["userFills", 500, 45],
    ["userFunding", 20, 21],
  ])("%s 返回 %d 条：权重 %d", (type, items, weight) => {
    expect(infoRequestWeight(type, items)).toBe(weight);
  });
});
