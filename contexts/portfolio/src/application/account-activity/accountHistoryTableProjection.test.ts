import { describe, expect, it, vi } from "vitest";

import type { AccountHistoryRead } from "../accountHistoryRead";
import { projectAccountHistoryTable } from "./accountHistoryTableProjection";

/**
 * 最小行：`projectAccountHistoryTable` 只要求 `AccountActivityRowIdentity`，
 * 故这里用裸 identity 覆盖管线语义，实体级的格式化由 `accountActivityPresentation.test` 覆盖。
 */
interface TestRow {
  readonly type: "perps" | "spot" | "outcomes";
  readonly side: "buy" | "sell";
  readonly role?: "maker" | "taker";
  readonly marketKey: string;
  readonly marketLabel: string;
  readonly time: number;
}

const MARKETS = [
  { key: "perp:SOL", label: "SOL-USDC", type: "perps" as const },
  { key: "perp:BTC", label: "BTC-USDC", type: "perps" as const },
  { key: "spot:@1", label: "ETH/USDC", type: "spot" as const },
  { key: "outcome:#100", label: "Will it ship? · Yes", type: "outcomes" as const },
];

function row(index: number, overrides: Partial<TestRow> = {}): TestRow {
  const market = MARKETS[index % MARKETS.length]!;
  return {
    type: market.type,
    side: index % 2 === 0 ? "buy" : "sell",
    role: index % 3 === 0 ? "maker" : "taker",
    marketKey: market.key,
    marketLabel: market.label,
    time: index,
    ...overrides,
  };
}

function ready(rows: ReadonlyArray<TestRow>): AccountHistoryRead<TestRow> {
  return { kind: "ready", rows };
}

/** 排序桩：按 time 倒序，等价于「权威默认顺序之外的一个确定性排序」。 */
function byTimeDesc(rows: ReadonlyArray<TestRow>): ReadonlyArray<TestRow> {
  return [...rows].sort((left, right) => right.time - left.time);
}

function project(
  read: AccountHistoryRead<TestRow>,
  options: {
    filter?: Parameters<typeof projectAccountHistoryTable<TestRow, TestRow>>[0]["filter"];
    hasActiveFilters?: boolean;
    limit?: number;
  } = {},
) {
  return projectAccountHistoryTable<TestRow, TestRow>({
    read,
    filter: options.filter ?? {},
    hasActiveFilters: options.hasActiveFilters ?? false,
    sortRows: byTimeDesc,
    present: (value) => value,
    ...(options.limit === undefined ? {} : { limit: options.limit }),
  });
}

describe("projectAccountHistoryTable 的 filter → sort → window 顺序", () => {
  it("先对完整匹配集过滤排序再截断：匹配总数不是被截断后的数目", () => {
    const rows = Array.from({ length: 41 }, (_, index) => row(index));
    // 41 行里 perp:SOL 每 4 行一条 ⇒ 11 条匹配，窗口 30 不该改变这个总数。
    const projection = project(ready(rows), {
      filter: { market: "market:perp:SOL" },
      hasActiveFilters: true,
      limit: 30,
    });

    expect(projection.matchingCount).toBe(11);
    expect(projection.visibleCount).toBe(11);
    expect(projection.isTruncated).toBe(false);
  });

  it("31 行匹配时只展示 30 行并发布真实匹配总数", () => {
    const rows = Array.from({ length: 31 }, (_, index) => row(index, { marketKey: "perp:SOL" }));

    const projection = project(ready(rows), { limit: 30 });

    expect(projection.matchingCount).toBe(31);
    expect(projection.visibleCount).toBe(30);
    expect(projection.isTruncated).toBe(true);
    // 截断取的是排序后的前 30 条（time 倒序 ⇒ 30…0 里少了最老的一条）。
    expect(projection.read.kind === "ready" && projection.read.rows[0]?.time).toBe(30);
    expect(projection.read.kind === "ready" && projection.read.rows.at(-1)?.time).toBe(1);
  });

  it("恰好 30 行不算截断", () => {
    const rows = Array.from({ length: 30 }, (_, index) => row(index));

    const projection = project(ready(rows), { limit: 30 });

    expect(projection.isTruncated).toBe(false);
    expect(projection.matchingCount).toBe(30);
  });

  it("组合筛选（Type + Side + Role）逐条收窄匹配集", () => {
    const rows = Array.from({ length: 12 }, (_, index) => row(index));

    expect(project(ready(rows), { filter: { type: "spot" } }).matchingCount).toBe(3);
    expect(project(ready(rows), { filter: { type: "spot", side: "sell" } }).matchingCount).toBe(0);
    expect(project(ready(rows), { filter: { type: "perps", side: "buy" } }).matchingCount).toBe(3);
    expect(
      project(ready(rows), { filter: { type: "perps", side: "buy", role: "maker" } }).matchingCount,
    ).toBe(1);
  });

  it("市场选项来自未过滤的全量行，选中某个市场后其余选项不消失", () => {
    const rows = Array.from({ length: 8 }, (_, index) => row(index));

    const projection = project(ready(rows), {
      filter: { market: "market:perp:SOL" },
      hasActiveFilters: true,
    });

    expect(projection.marketOptions.map((option) => option.value)).toEqual([
      "market:perp:BTC",
      "market:spot:@1",
      "market:perp:SOL",
      "market:outcome:#100",
    ]);
  });
});

describe("projectAccountHistoryTable 的两种空态", () => {
  it("有生效筛选且筛完零命中 = filtered empty", () => {
    const rows = [row(0), row(1)];

    const projection = project(ready(rows), {
      filter: { market: "market:perp:NOPE" },
      hasActiveFilters: true,
    });

    expect(projection.matchingCount).toBe(0);
    expect(projection.isFilteredEmpty).toBe(true);
  });

  it("账户真实零历史不算 filtered empty——清空筛选也变不出行来", () => {
    const projection = project(ready([]), {
      filter: { market: "market:perp:NOPE" },
      hasActiveFilters: true,
    });

    expect(projection.isFilteredEmpty).toBe(false);
  });

  it("没有生效筛选时零命中就是真实空历史", () => {
    expect(project(ready([])).isFilteredEmpty).toBe(false);
  });
});

describe("projectAccountHistoryTable 不吞掉读状态", () => {
  it("loading / unavailable 原样穿过且不发布任何计数", () => {
    for (const read of [{ kind: "loading" }, { kind: "unavailable" }] as const) {
      const projection = project(read);
      expect(projection.read).toEqual(read);
      expect(projection.matchingCount).toBe(0);
      expect(projection.isTruncated).toBe(false);
      expect(projection.isFilteredEmpty).toBe(false);
    }
  });

  it("error 保留 Retry，不被压成空 ready", () => {
    const retry = vi.fn();
    const projection = project({ kind: "error", retry, isRetrying: false });

    expect(projection.read.kind).toBe("error");
    expect(projection.matchingCount).toBe(0);
  });

  it("degraded 的旧行照样过完整管线，且 Retry 与进行中标记原样保留", () => {
    const retry = vi.fn();
    const rows = Array.from({ length: 31 }, (_, index) => row(index, { marketKey: "perp:SOL" }));

    const projection = project({ kind: "degraded", rows, retry, isRetrying: true }, { limit: 30 });

    expect(projection.read.kind).toBe("degraded");
    expect(projection.read.kind === "degraded" && projection.read.isRetrying).toBe(true);
    expect(projection.read.kind === "degraded" && projection.read.retry).toBe(retry);
    expect(projection.visibleCount).toBe(30);
    expect(projection.matchingCount).toBe(31);
  });
});
