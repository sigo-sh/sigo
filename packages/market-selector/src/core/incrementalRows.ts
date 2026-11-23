/**
 * 按行增量投影缓存（ADR-0151 决策 1）：行对象身份跨轮稳定，没变的行不重投影。
 *
 * 与具体 context 无关——调用方每轮按顺序传入条目，每条带市场 key、一组**比较输入**和投影函数：
 * - 比较输入与上一轮逐项 `Object.is` 相等 ⇒ 复用上一轮的行对象，不调 `project`；
 * - 新 key 或比较输入有变 ⇒ 调 `project`；本轮没出现的 key 出缓存；
 * - 输出数组只在成员、顺序或任一行变化时换新引用，否则与上一轮 `===`。
 *
 * 比较输入应取 wire 原值（ctx 的原始字符串、收藏布尔……），不要放每轮都换新的对象，否则永不命中。
 * 缓存实例由调用方持有（每个 hook 实例一份），本模块不设单例——跨屏共享市场表是 ADR-0025 否决的形状。
 */

export interface IncrementalRowEntry<Row> {
  /** 行的唯一键；同一轮内不得重复。 */
  readonly key: string;
  /** 决定是否重投影的原始值，浅比较。 */
  readonly compareInputs: ReadonlyArray<unknown>;
  /** 投影出行对象；返回 `null` = 本行不进输出（结果照样缓存）。 */
  readonly project: () => Row | null;
}

export interface IncrementalRows<Row> {
  /** 喂入本轮全部条目，返回按条目顺序排列的行（跳过投影为 `null` 的）。 */
  update(entries: Iterable<IncrementalRowEntry<Row>>): ReadonlyArray<Row>;
}

interface CachedRow<Row> {
  readonly compareInputs: ReadonlyArray<unknown>;
  readonly row: Row | null;
}

function sameInputs(left: ReadonlyArray<unknown>, right: ReadonlyArray<unknown>): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index++) {
    if (!Object.is(left[index], right[index])) return false;
  }
  return true;
}

export function createIncrementalRows<Row>(): IncrementalRows<Row> {
  let cache = new Map<string, CachedRow<Row>>();
  let output: ReadonlyArray<Row> = [];

  return {
    update(entries) {
      const nextCache = new Map<string, CachedRow<Row>>();
      const rows: Row[] = [];
      let changed = false;
      for (const entry of entries) {
        const previous = cache.get(entry.key);
        const cached =
          previous !== undefined && sameInputs(previous.compareInputs, entry.compareInputs)
            ? previous
            : { compareInputs: entry.compareInputs, row: entry.project() };
        nextCache.set(entry.key, cached);
        if (cached.row === null) continue;
        if (!changed && output[rows.length] !== cached.row) changed = true;
        rows.push(cached.row);
      }
      cache = nextCache;
      if (changed || rows.length !== output.length) output = rows;
      return output;
    },
  };
}
