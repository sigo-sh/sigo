/**
 * Selector Entry 缓存（ADR-0151 决策 1 / 3）：各 context 的 `use<Kind>SelectorEntries` 共用的
 * 「按输入把关 + 按行增量 + 失焦冻结」三件套，React-free、按 hook 实例持有（`useState(createSelectorEntryCache)`）。
 *
 * - `frozen=false`：`deps` 与上一次计算时逐项 `Object.is` 相等就原样交回；否则组装条目喂增量缓存，
 *   未变的 entry 跨轮同一引用；
 * - `frozen=true`：交回上一份快照，不组装条目；从未就绪过则交回 `null`（= 仍在加载，不把「未知」
 *   伪装成已加载）。`frozen` 本身进 deps：冻结期算出的 `null` 在解冻那一轮必须作废。
 */
import { createFrozenDerivation } from "./frozenDerivation";
import { createIncrementalRows, type IncrementalRowEntry } from "./incrementalRows";

export interface SelectorEntryCache<Entry> {
  /**
   * @param deps `entries` 读到的全部输入（🔴 没有 exhaustive-deps 闸：漏一项，那项变了也不重算）。
   * @param entries 本轮条目；只在未冻结且 deps 有变时调用。
   */
  read(
    deps: ReadonlyArray<unknown>,
    entries: () => Iterable<IncrementalRowEntry<Entry>>,
    frozen: boolean,
  ): ReadonlyArray<Entry> | null;
}

export function createSelectorEntryCache<Entry>(): SelectorEntryCache<Entry> {
  const rows = createIncrementalRows<Entry>();
  const derivation = createFrozenDerivation<ReadonlyArray<unknown>, ReadonlyArray<Entry> | null>();
  return {
    read(deps, entries, frozen) {
      return derivation.read(
        [frozen, ...deps],
        () => (frozen ? null : rows.update(entries())),
        frozen,
      );
    },
  };
}
