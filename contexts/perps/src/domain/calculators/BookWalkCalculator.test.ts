/**
 * BookWalkCalculator —— 盘口 walk 出 clearing price（SIGLA-97）。
 * 四种形态各一条：吃单档 / 跨多档 / 吃不满 / 越过边界即停。
 */
import { describe, expect, it } from "vitest";

import { walkClearingPrice } from "./BookWalkCalculator";

const ASKS = [
  { px: "1881", sz: "0.1" },
  { px: "1885", sz: "0.2" },
  { px: "1900", sz: "5" },
];
const BIDS = [
  { px: "1879", sz: "0.1" },
  { px: "1875", sz: "0.2" },
  { px: "1860", sz: "5" },
];

describe("walkClearingPrice", () => {
  it("吃单档：首档就吃满 → 首档价", () => {
    const px = walkClearingPrice({ levels: ASKS, size: "0.05", bound: "2030", isBuy: true });
    expect(px?.toFixed()).toBe("1881");
  });

  it("吃单档边界：恰好吃满首档（filled + sz >= size 取等号）→ 仍是首档价", () => {
    const px = walkClearingPrice({ levels: ASKS, size: "0.1", bound: "2030", isBuy: true });
    expect(px?.toFixed()).toBe("1881");
  });

  it("跨多档：返回**最后成交那一档**的价，不是加权均价", () => {
    // sell 0.4 吃 1879(0.1) → 1875(0.2) → 1860 吃满。均价 ≈ 1864.75，clearing = 1860。
    const px = walkClearingPrice({ levels: BIDS, size: "0.4", bound: "1729.6", isBuy: false });
    expect(px?.toFixed()).toBe("1860");
  });

  it("吃不满：可见深度不够 → 剩余量按 bound 计价", () => {
    const px = walkClearingPrice({ levels: BIDS, size: "10", bound: "1729.6", isBuy: false });
    expect(px?.toFixed()).toBe("1729.6");
  });

  it("越过边界即停：buy 遇到高于 bound 的档位就停，剩余按 bound", () => {
    // 1881 吃掉 0.1，下一档 1885 > 1882 ⇒ 停，剩余 0.3 按 bound 1882。
    const px = walkClearingPrice({ levels: ASKS, size: "0.4", bound: "1882", isBuy: true });
    expect(px?.toFixed()).toBe("1882");
  });

  it("越过边界即停：sell 遇到低于 bound 的档位就停", () => {
    const px = walkClearingPrice({ levels: BIDS, size: "0.4", bound: "1878", isBuy: false });
    expect(px?.toFixed()).toBe("1878");
  });

  it("空盘口 → bound", () => {
    expect(
      walkClearingPrice({ levels: [], size: "1", bound: "1900", isBuy: true })?.toFixed(),
    ).toBe("1900");
  });

  it("bound 非正（用户正在输入限价）→ null，不把名义价值算成 0", () => {
    expect(walkClearingPrice({ levels: ASKS, size: "1", bound: "0", isBuy: true })).toBeNull();
    expect(walkClearingPrice({ levels: ASKS, size: "1", bound: "abc", isBuy: true })).toBeNull();
  });
});
