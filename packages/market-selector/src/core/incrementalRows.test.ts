import { describe, expect, it, vi } from "vitest";

import { createIncrementalRows, type IncrementalRowEntry } from "./incrementalRows";

interface Row {
  readonly key: string;
  readonly price: string;
}

interface Source {
  readonly key: string;
  readonly price: string;
  readonly isFavorite: boolean;
}

function entriesOf(
  sources: ReadonlyArray<Source>,
  project: (source: Source) => Row | null = (source) => ({ key: source.key, price: source.price }),
): ReadonlyArray<IncrementalRowEntry<Row>> {
  return sources.map((source) => ({
    key: source.key,
    compareInputs: [source.price, source.isFavorite],
    project: () => project(source),
  }));
}

const BASE: ReadonlyArray<Source> = [
  { key: "BTC", price: "100", isFavorite: true },
  { key: "ETH", price: "10", isFavorite: false },
  { key: "SOL", price: "1", isFavorite: false },
];

describe("createIncrementalRows", () => {
  it("首轮对每个 key 投影一次，按输入顺序输出", () => {
    const rows = createIncrementalRows<Row>();
    const project = vi.fn((source: Source) => ({ key: source.key, price: source.price }));

    const output = rows.update(entriesOf(BASE, project));

    expect(output.map((row) => row.key)).toEqual(["BTC", "ETH", "SOL"]);
    expect(project).toHaveBeenCalledTimes(3);
  });

  it("只改一个 key 的比较输入 ⇒ 只重投影那一行，其余行 === 上一轮", () => {
    const rows = createIncrementalRows<Row>();
    const first = rows.update(entriesOf(BASE));
    const project = vi.fn((source: Source) => ({ key: source.key, price: source.price }));

    // 每轮都是新对象（模拟轮询换新 ctx），但原始值只有 ETH 变了。
    const second = rows.update(
      entriesOf(
        BASE.map((source) => (source.key === "ETH" ? { ...source, price: "11" } : { ...source })),
        project,
      ),
    );

    expect(project).toHaveBeenCalledTimes(1);
    expect(second).not.toBe(first);
    expect(second[0]).toBe(first[0]);
    expect(second[1]).not.toBe(first[1]);
    expect(second[1]).toEqual({ key: "ETH", price: "11" });
    expect(second[2]).toBe(first[2]);
  });

  it("非价格的比较输入（收藏）变化同样触发重投影", () => {
    const rows = createIncrementalRows<Row>();
    const first = rows.update(entriesOf(BASE));

    const second = rows.update(
      entriesOf(
        BASE.map((source) => (source.key === "SOL" ? { ...source, isFavorite: true } : source)),
      ),
    );

    expect(second[2]).not.toBe(first[2]);
    expect(second[0]).toBe(first[0]);
  });

  it("输入全相等 ⇒ 输出数组 === 上一轮，且不调 project", () => {
    const rows = createIncrementalRows<Row>();
    const first = rows.update(entriesOf(BASE));
    const project = vi.fn((source: Source) => ({ key: source.key, price: source.price }));

    const second = rows.update(
      entriesOf(
        BASE.map((source) => ({ ...source })),
        project,
      ),
    );

    expect(second).toBe(first);
    expect(project).not.toHaveBeenCalled();
  });

  it("新增 key ⇒ 新数组，只投影新 key，成员正确", () => {
    const rows = createIncrementalRows<Row>();
    const first = rows.update(entriesOf(BASE));
    const project = vi.fn((source: Source) => ({ key: source.key, price: source.price }));

    const second = rows.update(
      entriesOf([...BASE, { key: "HYPE", price: "40", isFavorite: false }], project),
    );

    expect(second).not.toBe(first);
    expect(second.map((row) => row.key)).toEqual(["BTC", "ETH", "SOL", "HYPE"]);
    expect(project).toHaveBeenCalledTimes(1);
    expect(second[0]).toBe(first[0]);
  });

  it("删除 key ⇒ 新数组、成员正确；该 key 重新出现时重新投影（已出缓存）", () => {
    const rows = createIncrementalRows<Row>();
    const first = rows.update(entriesOf(BASE));

    const second = rows.update(entriesOf(BASE.filter((source) => source.key !== "ETH")));
    expect(second).not.toBe(first);
    expect(second.map((row) => row.key)).toEqual(["BTC", "SOL"]);
    expect(second[1]).toBe(first[2]);

    const project = vi.fn((source: Source) => ({ key: source.key, price: source.price }));
    const third = rows.update(entriesOf(BASE, project));
    expect(project).toHaveBeenCalledTimes(1);
    expect(third[1]).not.toBe(first[1]);
    expect(third[1]).toEqual(first[1]);
  });

  it("只换顺序 ⇒ 新数组，行对象全部复用", () => {
    const rows = createIncrementalRows<Row>();
    const first = rows.update(entriesOf(BASE));
    const project = vi.fn((source: Source) => ({ key: source.key, price: source.price }));

    const second = rows.update(entriesOf([...BASE].reverse(), project));

    expect(second).not.toBe(first);
    expect(second).toEqual([...first].reverse());
    expect(project).not.toHaveBeenCalled();
  });

  it("project 返回 null ⇒ 不进输出，但结果被缓存，输入不变时不再投影", () => {
    const rows = createIncrementalRows<Row>();
    const project = vi.fn((source: Source) =>
      source.key === "ETH" ? null : { key: source.key, price: source.price },
    );

    const first = rows.update(entriesOf(BASE, project));
    const second = rows.update(entriesOf(BASE, project));

    expect(first.map((row) => row.key)).toEqual(["BTC", "SOL"]);
    expect(second).toBe(first);
    expect(project).toHaveBeenCalledTimes(3);
  });

  it("比较输入长度不同视为变化", () => {
    const rows = createIncrementalRows<Row>();
    const first = rows.update([
      { key: "BTC", compareInputs: ["1"], project: () => ({ key: "BTC", price: "1" }) },
    ]);

    const second = rows.update([
      { key: "BTC", compareInputs: ["1", undefined], project: () => ({ key: "BTC", price: "1" }) },
    ]);

    expect(second[0]).not.toBe(first[0]);
  });

  it("两个实例各自持有缓存，互不影响", () => {
    const left = createIncrementalRows<Row>();
    const right = createIncrementalRows<Row>();
    left.update(entriesOf(BASE));
    const project = vi.fn((source: Source) => ({ key: source.key, price: source.price }));

    right.update(entriesOf(BASE, project));

    expect(project).toHaveBeenCalledTimes(3);
  });
});
