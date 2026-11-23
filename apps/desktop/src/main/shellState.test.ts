import { describe, expect, it } from "vitest";

import { parseShellState, restoreBounds } from "./shellState";

describe("parseShellState", () => {
  it("完整合法状态原样读回", () => {
    const state = {
      window: { bounds: { x: 10, y: 20, width: 1400, height: 900 }, isMaximized: true },
      lastRoute: "/zh-CN/trade/BTC?tab=orders",
    };
    expect(parseShellState(state)).toEqual(state);
  });

  it("坏字段逐个丢弃，不整份报错", () => {
    expect(parseShellState(null)).toEqual({});
    expect(parseShellState("x")).toEqual({});
    expect(
      parseShellState({ window: { bounds: { x: "1", y: 0, width: 1, height: 1 } }, lastRoute: 3 }),
    ).toEqual({});
    expect(
      parseShellState({ window: { bounds: { x: 0, y: 0, width: 1200, height: 800 } } }),
    ).toEqual({ window: { bounds: { x: 0, y: 0, width: 1200, height: 800 }, isMaximized: false } });
  });

  it("lastRoute 只认站内绝对路径", () => {
    expect(parseShellState({ lastRoute: "https://evil.example/" })).toEqual({});
    expect(parseShellState({ lastRoute: "//evil.example/x" })).toEqual({});
    expect(parseShellState({ lastRoute: "en-US/trade/ETH" })).toEqual({});
  });
});

describe("restoreBounds", () => {
  const primary = { x: 0, y: 0, width: 1728, height: 1080 };

  it("仍在屏上的位置沿用", () => {
    const saved = { x: 100, y: 80, width: 1400, height: 900 };
    expect(restoreBounds(saved, [primary])).toEqual(saved);
  });

  it("尺寸压到最小值以上", () => {
    expect(restoreBounds({ x: 0, y: 0, width: 300, height: 200 }, [primary])).toEqual({
      x: 0,
      y: 0,
      width: 1024,
      height: 640,
    });
  });

  it("落在已拔掉的副屏上 → undefined（按默认居中）", () => {
    expect(restoreBounds({ x: 2000, y: 0, width: 1400, height: 900 }, [primary])).toBeUndefined();
    expect(restoreBounds({ x: 1700, y: 0, width: 1400, height: 900 }, [primary])).toBeUndefined();
  });

  it("副屏还在则沿用", () => {
    const external = { x: 1728, y: -200, width: 2560, height: 1440 };
    const saved = { x: 2000, y: 0, width: 1400, height: 900 };
    expect(restoreBounds(saved, [primary, external])).toEqual(saved);
  });
});
