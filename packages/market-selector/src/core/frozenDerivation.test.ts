import { describe, expect, it, vi } from "vitest";

import { createFrozenDerivation } from "./frozenDerivation";

describe("createFrozenDerivation", () => {
  it("live：依赖逐项不变就复用上一份值，任一项变了才重算", () => {
    const cell = createFrozenDerivation<readonly [number, string], { n: number }>();
    const compute = vi.fn((n: number) => ({ n }));

    const first = cell.read([1, "a"], () => compute(1), false);
    expect(cell.read([1, "a"], () => compute(1), false)).toBe(first);
    expect(compute).toHaveBeenCalledTimes(1);

    const second = cell.read([2, "a"], () => compute(2), false);
    expect(second).toEqual({ n: 2 });
    expect(compute).toHaveBeenCalledTimes(2);
  });

  it("frozen：已有值时不看依赖、不重算，原样返回同一引用", () => {
    const cell = createFrozenDerivation<readonly [number], { n: number }>();
    const compute = vi.fn((n: number) => ({ n }));
    const snapshot = cell.read([1], () => compute(1), false);

    expect(cell.read([2], () => compute(2), true)).toBe(snapshot);
    expect(cell.read([3], () => compute(3), true)).toBe(snapshot);
    expect(compute).toHaveBeenCalledTimes(1);
  });

  it("解冻后以最新依赖重算一次", () => {
    const cell = createFrozenDerivation<readonly [number], { n: number }>();
    cell.read([1], () => ({ n: 1 }), false);
    cell.read([2], () => ({ n: 2 }), true);

    expect(cell.read([2], () => ({ n: 2 }), false)).toEqual({ n: 2 });
  });

  it("从未算过时 frozen 也先算一次（没有快照可冻）", () => {
    const cell = createFrozenDerivation<readonly [number], { n: number }>();
    const compute = vi.fn(() => ({ n: 1 }));

    const seeded = cell.read([1], compute, true);
    expect(seeded).toEqual({ n: 1 });
    expect(cell.read([9], compute, true)).toBe(seeded);
    expect(compute).toHaveBeenCalledTimes(1);
  });
});
