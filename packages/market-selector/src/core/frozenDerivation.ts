// 可冻结的派生缓存（ADR-0151 决策 1 / 3）：按 hook / 组件实例持有（`useState(createFrozenDerivation)`），
// 两壳共用。两个用途：
// - 按输入把关（决策 1）：行情输入一个没变就不组装增量缓存的条目。「组装条目 + `IncrementalRows.update`」
//   会改动缓存对象，React Compiler 不缓存这类调用，不把关就是每次重渲（含每次按键）都 O(n) 重组一遍；
// - 失焦冻结（决策 3）：把「失焦 / 屏外 ⇒ 零派生」放在派生层结构性成立——没接 demand 闸的输入（收藏
//   store 等）让屏重渲，冻结期间也不会触发一次重算，不必逐个给输入接闸。
//
// 为什么不用 useMemo：useMemo 只认依赖变没变，表达不了「依赖变了但此刻不许算」。
// 与 React Compiler 相容：`read` 对同一组 (deps, compute, frozen) 幂等，编译器跳过调用返回的值
// 与真调用一次的结果相同。

export interface FrozenDerivation<Deps extends ReadonlyArray<unknown>, Value> {
  /**
   * - `frozen=false`：`deps` 与上一次**计算时**逐项 `Object.is` 相等就复用上一份值，否则 `compute` 并记下；
   * - `frozen=true`：有值就原样返回（不看 `deps`、不调 `compute`）；从未算过则先算一次——没有快照可冻。
   */
  read(deps: Deps, compute: () => Value, frozen: boolean): Value;
}

export function createFrozenDerivation<
  Deps extends ReadonlyArray<unknown>,
  Value,
>(): FrozenDerivation<Deps, Value> {
  let held: { readonly deps: Deps; readonly value: Value } | undefined;
  return {
    read(deps, compute, frozen) {
      if (held !== undefined && (frozen || sameDeps(held.deps, deps))) return held.value;
      held = { deps, value: compute() };
      return held.value;
    },
  };
}

function sameDeps(previous: ReadonlyArray<unknown>, next: ReadonlyArray<unknown>): boolean {
  return (
    previous.length === next.length && previous.every((dep, index) => Object.is(dep, next[index]))
  );
}
