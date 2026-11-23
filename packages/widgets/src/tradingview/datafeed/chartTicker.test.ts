import { decodeChartTicker, encodeChartTicker } from "./chartTicker";

describe("chartTicker", () => {
  it("编码后原样解回 namespace 与 symbol", () => {
    expect(encodeChartTicker("perp", "BTC")).toBe("perp:BTC");
    expect(decodeChartTicker("perp:BTC")).toEqual({ namespace: "perp", symbol: "BTC" });
  });

  it("spot 的 @N 索引与 outcome 的长 coin 原样保留", () => {
    expect(decodeChartTicker(encodeChartTicker("spot", "@107"))).toEqual({
      namespace: "spot",
      symbol: "@107",
    });
    expect(decodeChartTicker(encodeChartTicker("outcome", "US-PRESIDENT-2028"))).toEqual({
      namespace: "outcome",
      symbol: "US-PRESIDENT-2028",
    });
  });

  it("symbol 段含分隔符时只按首个 ':' 切分", () => {
    expect(decodeChartTicker("outcome:a:b")).toEqual({ namespace: "outcome", symbol: "a:b" });
  });

  it("缺分隔符 / 任一段为空一律返回 null", () => {
    expect(decodeChartTicker("BTC")).toBeNull();
    expect(decodeChartTicker(":BTC")).toBeNull();
    expect(decodeChartTicker("perp:")).toBeNull();
    expect(decodeChartTicker("")).toBeNull();
  });
});
