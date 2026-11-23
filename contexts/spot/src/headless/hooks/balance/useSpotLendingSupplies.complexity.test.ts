/**
 * `decodeOnce` 身份缓存的**复杂度计数护栏**（ADR-0131 决策 1 推广到本派生点）。
 *
 * 同 `AccountModeSummary.complexity.test.ts` 的口径：断言的不是耗时、是**次数**。
 * 判据是「同一 wire 快照身份只解一次」——解码次数随**身份数**增长，不随**调用次数**增长。
 * 旧实现把 `decodeSpotLendingSupplyMetadata(...)` 直接写在 hook 函数体，每次 render 整张表重解；
 * 换成 WeakMap 身份缓存后（ADR-0129 背景的三处代码事实之一），同一快照反复 render 只解一次。
 */
import { describe, expect, it, vi } from "vitest";

import type { SpotLendingSupplyMetadataFields } from "../../../domain/account/SpotAccountState";
import { decodeOnce } from "./useSpotLendingSupplies";

const counter = vi.hoisted(() => ({ decode: 0 }));

vi.mock("../../../domain/account/SpotAccountState", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../domain/account/SpotAccountState")>();
  return {
    ...actual,
    decodeSpotLendingSupplyMetadata: (fields: ReadonlyArray<SpotLendingSupplyMetadataFields>) => {
      counter.decode += 1;
      return actual.decodeSpotLendingSupplyMetadata(fields);
    },
  };
});

const fields = [
  { token: 0, oraclePx: "1.0", ltv: "0.8" },
  { token: 5, oraclePx: "0.999", ltv: "0.75" },
];

describe("decodeOnce 的复杂度阶", () => {
  it("同一 wire 快照身份反复调用只解码一次（render 次数不影响解码次数）", () => {
    counter.decode = 0;
    const identity = fields;

    decodeOnce(identity);
    decodeOnce(identity);
    decodeOnce(identity);

    expect(counter.decode).toBe(1);
  });

  it("不同身份各自解码一次（解码次数随身份数线性，不随调用数）", () => {
    counter.decode = 0;
    const a = [{ token: 1, oraclePx: "1.5", ltv: "0.6" }];
    const b = [{ token: 9, oraclePx: "2.0", ltv: "0.5" }];

    decodeOnce(a);
    decodeOnce(b);
    // 与已解过的身份重复调用不再解码
    decodeOnce(a);

    expect(counter.decode).toBe(2);
  });
});
