/**
 * Runtime slot —— 壳向 context 注入运行时依赖的**类型化键**。
 *
 * 一个 slot 对应一个 context 的 runtime。所有 slot 的值住在同一张 registry（背后是单一 React
 * context），因此壳侧的 provider 深度恒为 1 层，与 context 数量无关——这正是本包存在的理由
 * （ADR-0135：六层「用 React 树做 DI 容器」的 provider 收敛成一层）。
 *
 * 🔴 **registry 按 `label` 字符串做键，不按对象引用。** 对象引用看着更「强类型」，实则把查找
 * 绑死在**模块实例身份**上，两条路都会断：① Fast Refresh 重新求值某个 `xxxRuntimeSlot.ts`
 * 会产出新 slot 对象，而装配根的模块没变、不重挂，它那张 Map 仍按旧对象做键——消费方从此恒
 * 报「未注入」，且**一直错到整包 reload**（竞态会自愈，这个不会）；② metro 把同一个包解析成
 * 两个模块实例时同样对不上（本仓前科见 ADR-0063 的 gorhom 双实例）。类型安全由 `bindRuntime`
 * 的 phantom 类型在编译期保证，运行时的键只需稳定，字符串正合适。
 *
 * ⇒ **label 全局唯一是硬约束**，`extendRuntimeRegistry` 对同一批绑定内的重名直接抛。
 */

// phantom 类型的载体：只在类型层存在，运行时没有这个 key（`declare` 不产代码）。
declare const runtimeType: unique symbol;

export interface RuntimeSlot<TRuntime> {
  /** registry 里的键，**必须全局唯一**；同时用于缺失注入时的报错点名。 */
  readonly label: string;
  /** phantom：把 TRuntime 钉进 slot 类型，让 `bindRuntime` / `useRuntime` 两端自动对齐。 */
  readonly [runtimeType]?: TRuntime;
}

/** 一条「slot ↦ 该 slot 的 runtime」绑定；类型在 `bindRuntime` 处收紧，之后擦除。 */
export interface RuntimeBinding {
  readonly slot: RuntimeSlot<unknown>;
  readonly runtime: unknown;
}

/** 键是 `slot.label`（见文件头：不能用对象引用）。 */
export type RuntimeRegistry = ReadonlyMap<string, unknown>;

export const EMPTY_RUNTIME_REGISTRY: RuntimeRegistry = new Map();

export function createRuntimeSlot<TRuntime>(label: string): RuntimeSlot<TRuntime> {
  return { label };
}

/** 唯一的绑定入口：slot 的 phantom 类型强制 runtime 与之匹配，写错一对即 tsc 报错。 */
export function bindRuntime<TRuntime>(
  slot: RuntimeSlot<TRuntime>,
  runtime: TRuntime,
): RuntimeBinding {
  return { slot, runtime };
}

/** 在父 registry 之上叠一层绑定；同 slot 由内层覆盖（测试局部换 runtime 靠这条）。 */
export function extendRuntimeRegistry(
  parent: RuntimeRegistry,
  bindings: readonly RuntimeBinding[],
): RuntimeRegistry {
  const extended = new Map(parent);
  const seen = new Set<string>();
  for (const binding of bindings) {
    const { label } = binding.slot;
    // 同一批里重名 = 两个 context 抢同一个键，后者静默顶掉前者。跨批（嵌套 provider）重名是
    // **刻意**的覆盖语义（测试用它换掉某个 context 的 runtime），故只查批内。
    if (seen.has(label)) {
      throw new Error(`runtime slot label 撞名："${label}" 在同一批绑定里出现了两次`);
    }
    seen.add(label);
    extended.set(label, binding.runtime);
  }
  return extended;
}

export function readRuntime<TRuntime>(
  registry: RuntimeRegistry,
  slot: RuntimeSlot<TRuntime>,
): TRuntime {
  if (!registry.has(slot.label)) {
    throw new Error(
      `runtime "${slot.label}" 未注入：壳的 RuntimeRegistryProvider 缺这一条绑定（见 ADR-0135：壳的装配根一把喂满）`,
    );
  }
  return registry.get(slot.label) as TRuntime;
}

/**
 * 逐键的 binder 表：`-?` 让每个 deps 键都**必须**给出 binder。
 *
 * 这是「收敛 DI 最容易的错法是漏注入某个 context」那条风险的 tsc 护栏——deps 记录里有的
 * context，binder 表里少一个就编译不过。
 */
export type RuntimeBinders<TDeps> = {
  readonly [K in keyof TDeps]-?: (deps: TDeps[K]) => RuntimeBinding;
};

export function bindRuntimes<TDeps extends object>(
  deps: TDeps,
  binders: RuntimeBinders<TDeps>,
): readonly RuntimeBinding[] {
  return Object.keys(binders).map((key) => {
    // Object.keys 丢了键的字面量类型，这里补回来——binders 与 deps 取的是同一个 key。
    const slotKey = key as keyof TDeps;
    const binding = binders[slotKey](deps[slotKey]);
    // 🔴 `-?` 只证「每个键都有 binder」，证不了「这个键绑对了 slot」：各 context 的 deps 结构常
    // 常互相兼容（perps / spot 逐字同形），`perps: (d) => bindRuntime(spotRuntimeSlot, …)` 这种
    // 错配 tsc 全无反应，而后果是 perps 面运行时拿到 spot 的 runtime。键名 ↦ slot label 对齐是
    // 唯一能机器化的配对判据，故在此断言——装配根出错就该在第一帧炸，不该让它悄悄跑起来。
    if (binding.slot.label !== key) {
      throw new Error(
        `runtime 装配错配：deps 键 "${key}" 绑到了 slot "${binding.slot.label}"（键名必须与 slot label 同名）`,
      );
    }
    return binding;
  });
}
