import { describe, expectTypeOf, it } from "vitest";

import type { MarketIdentity, MarketLogo } from "./marketIdentity";

type Leaves<T> = T extends object ? { [K in keyof T]: Leaves<T[K]> }[keyof T] : T;

describe("MarketIdentity —— 只含展示标识（ADR-0180 §5）", () => {
  it("叶子字段只有字符串 / null：不带行情、BigNumber 或 context 实体", () => {
    expectTypeOf<Leaves<MarketIdentity>>().toEqualTypeOf<string | null>();
    expectTypeOf<Leaves<MarketLogo>>().toEqualTypeOf<string>();
  });
});
