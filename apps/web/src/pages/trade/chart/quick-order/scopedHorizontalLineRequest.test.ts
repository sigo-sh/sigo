import { describe, expect, it } from "vitest";

import {
  clearHandledHorizontalLineRequest,
  resolveHorizontalLineRequest,
  type ScopedHorizontalLineRequest,
} from "./scopedHorizontalLineRequest";

const request: ScopedHorizontalLineRequest = {
  coin: "BTC",
  line: { id: 1, time: 1_700_000_000, price: "50000" },
};

describe("scopedHorizontalLineRequest", () => {
  it("切换币种后不把旧价格画到新图表", () => {
    expect(resolveHorizontalLineRequest(request, "ETH")).toBeNull();
    expect(resolveHorizontalLineRequest(request, "BTC")).toEqual(request.line);
  });

  it("只清理已确认处理的同一个请求", () => {
    expect(clearHandledHorizontalLineRequest(request, 2)).toBe(request);
    expect(clearHandledHorizontalLineRequest(request, 1)).toBeNull();
  });
});
