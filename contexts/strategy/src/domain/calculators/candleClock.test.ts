import { describe, expect, it } from "vitest";

import { nextCandleClose } from "./candleClock";

// 下一根 K 线收盘的时刻（UTC，SIGLA-1882 web 启动部署弹窗「Trades from the next 4h close (16:00 UTC)」、部署页「Next close」）。

const at = (iso: string) => Date.parse(iso);

describe("nextCandleClose", () => {
  it("落在本根里：本根结束的时刻", () => {
    expect(nextCandleClose("4h", at("2026-11-10T14:23:00Z"))).toBe(at("2026-11-10T16:00:00Z"));
    expect(nextCandleClose("15m", at("2026-11-10T14:23:00Z"))).toBe(at("2026-11-10T14:30:00Z"));
    expect(nextCandleClose("1d", at("2026-11-10T14:23:00Z"))).toBe(at("2026-11-11T00:00:00Z"));
  });

  it("正好在收盘那一刻：那根已经收了，等下一根", () => {
    expect(nextCandleClose("1h", at("2026-11-10T15:00:00Z"))).toBe(at("2026-11-10T16:00:00Z"));
  });
});
