# runtime-registry

壳向各 context 注入读 runtime 的**唯一** DI 机制（ADR-0135）。不是 bounded context，没有领域不变量——它只认「slot ↦ 任意 runtime」这一对映射。

## 为什么是一个包

全仓只有**一个** runtime DI React context，值是 `ReadonlyMap<string, unknown>`（键 = `slot.label`）。所有 context 的 runtime 共用它，所以壳侧的 provider 深度恒为一层、与 context 数量无关。要做到「共用」，宿主必须是每个 context 都能 import 的地方；`@sigla/shared-kernel` 被 eslint `REACT_FREE_LAYER_FILES` 硬锁 React-free，装不下一个 React context，故单开此包（四桶判据见 ADR-0102：跨 context 复用 + 无领域不变量 + 进运行时产物 = `packages/`）。

## 语言

| 词 | 含义 |
|---|---|
| **RuntimeSlot** | 一个 context 的 runtime 的类型化键。registry 按 `label` 字符串查找（**必须全局唯一**），不按对象引用——见下「为什么不用对象引用」。 |
| **RuntimeBinding** | 一条 `slot ↦ runtime`。只能由 `bindRuntime(slot, runtime)` 产出，两端类型由 slot 的 phantom 类型锁死。 |
| **RuntimeRegistry** | `ReadonlyMap<string, unknown>`（键 = `slot.label`）；嵌套 provider 时内层覆盖同 slot、外层其余透传。 |
| **RuntimeBinders\<TDeps\>** | 逐 deps 键的 binder 表（映射类型带 `-?`）。deps 里有的 context 在表里少一个即 tsc 报错——挡「漏注入某个 context」。 |
| **createRuntimeProvider** | 造各 context 那个「只喂自己一个 slot」的 `XxxRuntimeProvider`。八个 context 全走它，不手写。 |

## 用法

context 侧定义 slot、读门与单点注入门：

```ts
export const perpsRuntimeSlot = createRuntimeSlot<PerpsRuntime>("perps");
export const usePerpsRuntime = () => useRuntime(perpsRuntimeSlot);
export const PerpsRuntimeProvider = createRuntimeProvider(perpsRuntimeSlot, createPerpsRuntime);
```

壳侧一次装满：

```tsx
const binders: RuntimeBinders<MobileRuntimeDeps> = {
  perps: (deps) => bindRuntime(perpsRuntimeSlot, createPerpsRuntime(deps)),
  // …每个 context 一行
};
<RuntimeRegistryProvider create={() => bindRuntimes(mobileRuntimeDeps, binders)}>
```

`create` 只在挂载时跑一次（`useState` 惰性初值）：runtime 与 provider 同寿（ADR-0019）。并进父 registry 也在同一个初值里做——context value 引用必须**结构性**稳定，抖一下就是整棵树重渲，这道稳定性不押在 React Compiler 上。

🔴 **deps 记录的键名必须与 slot label 同名**：`RuntimeBinders` 的 `-?` 只证「每个键都有 binder」，证不了「绑对了 slot」（perps / spot 的 deps 逐字同形，写反了 tsc 不吭声）。`bindRuntimes` 因此按 `键名 === slot.label` 断言，错配在第一帧抛。

## 边界

- 本包**不认识任何 context**——不 import `@sigla/*` 业务包，依赖方向永远是 context → registry。
- 各 context 的 `XxxRuntimeProvider` 仍在，但只是「喂自己那一个 slot」的单点注入门，供测试与局部装配用；生产壳走 `RuntimeRegistryProvider` 一层。

## 平台运行时（`platformRuntimeSlot`）

`PlatformRuntime = { network: NetworkConfig; transactionExpiry: TransactionExpiry; api: ApiConfig }`，页面（进程）生命周期常量（ADR-0323 §3；`api` = 第一方 API origin，ADR-0341 SIG-177 补记）。

- **谁建**：壳，且只在 `apps/{web,mobile}/src/boot/platformRuntime.ts` 建一份；装配根 `bindPlatformRuntime()` 绑进 registry。壳内非 React 代码（切网、TradingView、bootstrap）直接 import 该模块，不绕 registry。
- **谁读**：context `headless/` 用 `usePlatformRuntime()`，只要网络字面量时用 `useCurrentNetwork()`；`infrastructure/` / `application/` 由 runtime 工厂构造注入，不读 registry。
- **测试**：绑 `@sigla/shared-kernel/testing` 的 `createTestPlatformRuntime()`。
- **Worker 不用**：`/server` 门可达的文件禁 import 本包（ESLint `platform-runtime-gates/no-registry-in-server`），Worker 显式 `new NetworkConfig(...)`。
- 本包对 shared-kernel 只 `import type`，不持、不建任何平台实例。

## 为什么不用对象引用做键

对象引用把运行时查找绑死在**模块实例身份**上，两条路都会断：

1. **Fast Refresh**：重新求值某个 `xxxRuntimeSlot.ts` 会产出新 slot 对象，而装配根的模块没变、不重挂，它那张 Map 仍按旧对象做键 ⇒ 消费方从此恒报「未注入」，且**一直错到整包 reload**。竞态会自愈，这个不会——「只有 `metro reload` 才好」就是这个缺陷的指纹（SIGLA-717 设备冒烟实测撞到过）。
2. **metro 双模块实例**：同一个包被解析成两份时同样对不上（本仓前科见 ADR-0063 的 gorhom）。

类型安全由 `bindRuntime` 的 phantom 类型在编译期保证；运行时的键只需**稳定**，字符串正合适。代价是 label 全局唯一成了硬约束，`extendRuntimeRegistry` 对同批撞名直接抛。
