import { describe, expect, it } from "vitest";

import { toTradeMarks } from "./tradeMarks";

const marker = {
  id: "t1",
  time: Date.parse("2026-10-07T02:11:10Z") / 1000,
  side: "buy" as const,
  text: "Close Short: 0.2 at 2613.0772",
};
describe("toTradeMarks", () => {
  it("15m 标记命中 02:00Z 的 bar，文案和颜色不变", () => {
    expect(toTradeMarks([marker], "15")[0]).toMatchObject({
      id: "t1",
      time: 1791338400,
      label: "B",
      text: "Close Short: 0.2 at 2613.0772",
    });
  });
  it("D 对齐 UTC 00，而非上海当地午夜；sell 标签 S", () => {
    expect(toTradeMarks([{ ...marker, side: "sell" }], "1D")[0]).toMatchObject({
      time: 1791331200,
      label: "S",
    });
  });
});
