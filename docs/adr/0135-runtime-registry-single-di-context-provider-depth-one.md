---
status: accepted
date: 2026-09-17
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 壳→context 的 runtime 注入收敛为单一 registry context，provider 深度与 context 数解耦

## Status

**accepted**（2026-09-17，SIGLA-717 实现产出）。

不推翻任何既有 ADR。[ADR-0019](./0019-network-switch-full-reload-page-lifetime-constant.md) 的「runtime 与页面同寿、切网走整页 reload」原样成立——本 ADR 只改**装配形态**，不改生命周期契约。

## 背景

两壳都用「React 树当 DI 容器」注入各 context 的读 runtime：每个 context 自带一个 `createContext` + 一个 `XxxRuntimeProvider`，壳把它们逐层套起来。`apps/mobile` 套了 6 层，`apps/web` 套了 8 层。

这六/八层**没有任何 React 语义需求**：deps 全是模块级常量，在模块求值期一次建好，之后不订阅、不更新、不依赖 props、不参与渲染。

代价已经具体化：`RootLayout` 的 provider 树顶到 react-doctor `jsx-max-depth`（14 层）上限，被迫拆出 `MobileShellProviders.tsx`——那个文件的文件头自己写着拆的理由就是撞上限。这是信号不是解法：下一个要挂 root 的 provider 还撞同一堵墙。另外在 [ADR-0130](./0130-shell-wide-screen-demand-boundary-screens-stay-mounted-data-detaches.md) 的「5 tab 常驻」形态下，这六层 fiber 包住整棵树，是恒久成本。

## 决策

1. **新建横向包 `@sigla/runtime-registry`**（`packages/runtime-registry`）：全仓**唯一一个** runtime DI React context，值是 `ReadonlyMap<string, unknown>`（键 = slot label）。所有 context 的 runtime 共用它，故壳侧装配深度恒为 **1 层**，与 context 数量无关。

2. **每个 context 在 `headless/` 定义自己的 `xxxRuntimeSlot`**（`createRuntimeSlot<XxxRuntime>("xxx")`），`useXxxRuntime()` 改为 `useRuntime(xxxRuntimeSlot)`。原 `xxxRuntimeContext.ts` 更名 `xxxRuntimeSlot.ts`——文件名跟着事实走，`XxxRuntimeContext` 对象不再存在。
   - 🔴 **registry 按 `slot.label` 字符串做键，不按对象引用**（label 因此必须全局唯一，同批撞名即抛）。对象引用看着更「强类型」，实则把运行时查找绑死在**模块实例身份**上，两条路都会断：① Fast Refresh 重新求值某个 `xxxRuntimeSlot.ts` 产出新 slot 对象，而装配根的模块没变、不重挂，它那张 Map 仍按旧对象做键 ⇒ 消费方从此恒报「未注入」，且**一直错到整包 reload**；② metro 把同一个包解析成两个模块实例时同样对不上（本仓前科：ADR-0063 的 gorhom 双实例致 `present()` 静默 no-op）。**第 ① 条是设备实测撞到的**（SIGLA-717 冒烟：Trade 页 perps runtime 已正常渲染过之后抛 `runtime "perps" 未注入`，`dismiss-overlay` 清不掉、只有 `metro reload` 恢复——「持续到 full reload」正是身份错配而非竞态的指纹）。类型安全由 `bindRuntime` 的 phantom 类型在编译期保证，运行时的键只需稳定。守卫：`runtimeRegistry.test.tsx` 的「模块重新求值出的新 slot 对象仍读得到」与「同批 label 撞名直接抛」。

3. **`XxxRuntimeProvider` 保留，降级为「只喂自己那一个 slot」的单点注入门**（测试与局部装配用），八份实现统一由 registry 包的 `createRuntimeProvider(slot, createRuntime)` 产出——手写会是八份除名字外逐字相同的副本，等着各自漂移。嵌套时内层覆盖同名 slot、外层其余原样透传，**嵌套语义与旧形态兼容**，所以绝大多数测试 wrapper 只跟着改了 import 路径（`xxxRuntimeContext` → `xxxRuntimeSlot`）；真正改了调用形状的只有 `lending`（`infoClient=` → `deps=`）与 `prediction`（`createRuntime=` → `deps={{ createRuntime }}`）这两处归一。

4. **生产壳不再逐个套 `XxxRuntimeProvider`**，改为一次 `RuntimeRegistryProvider create={createXxxRuntimes}`，deps 写成一张**闭合的 interface**（`MobileRuntimeDeps` / `WebRuntimeDeps`）+ 一张 `RuntimeBinders<Deps>` 表。`RuntimeBinders` 的映射类型带 `-?`，deps 里有的 context 在 binder 表里少一个即 **tsc 报错**——这是「收敛 DI 最容易的错法是漏注入某个 context」那条运行时风险的编译期护栏。
   - ⚠️ `-?` 只证**存在**，证不了**配对**：各 context 的 deps 常常结构兼容（perps / spot 逐字同形），`perps: (d) => bindRuntime(spotRuntimeSlot, …)` 这种错配 tsc 全无反应。故 `bindRuntimes` 另加一条运行时断言「deps 键名 === slot label」，装配根写错在第一帧就炸。
   - ⚠️ 仍兜不住的残余：**整个 context 压根没写进那张 deps interface**。没有任何类型信息能告诉 tsc「这个壳应该装配哪些 context」——那张表本身就是真值来源。这一格只能由设备档冒烟兜（本票 AC 最后一条）。

5. **`create` 只在挂载时跑一次**（`useState` 惰性初值），与旧的每-context `useState(() => createXxxRuntime(deps))` 语义逐字一致：runtime 与 provider 同寿。**求值时序不变**：`hyperliquidRealtime` / `infoClient` 仍在壳的模块级建，早于组件挂载。
   - 🔴 **并进父 registry 这一步也在 `useState` 初值里做**，不在渲染体里算。旧形态的 context value 是 `useState` 拿到的 runtime，引用**结构性**恒定；换成 `new Map(parent)` 后若每渲染重算，value 引用一抖就是**整棵树重渲**——那道稳定性绝不能押在 React Compiler 记忆化上（本包是横向基础包，不保证落在两壳的 compiler 罩面内）。父 registry 按构造恒定（根那层 parent 是模块级空 Map、bindings 又来自 `useState`），快照因此不会过期。守卫：`runtimeRegistry.test.tsx` 的「重渲时 context value 引用不变」。

6. **`lending` / `prediction` 的注入形状同步归一**：lending 从 `infoClient={...}`（value 直接是 repository）改成与六个兄弟同形的 `createLendingRuntime(deps) → { info }`；prediction 那只「工厂即依赖」的 seam 收进 context 自己的 `PredictionRuntimeDeps { createRuntime? }` + `createPredictionRuntime(deps)`，不再由 web 壳现编一个 deps 形状。八个 context 从此只有一种注入法——留两种就是留债。

7. **落点是 `packages/` 而不是 `packages/shared-kernel`**：kernel 被 eslint `REACT_FREE_LAYER_FILES` 硬锁 React-free（技术核不进 React），而 registry 必须持有一个 React context。按 [ADR-0102](./0102-directory-four-buckets-and-slicing-constitution.md) 四桶判据，它是「跨 context 复用 + 无领域不变量 + 进运行时产物」= `packages/`。

## 被否掉的两条

- **壳内 fold（`reduce` 把 N 层 provider 折平）**：源码深度确实降到 1，`jsx-max-depth` 也过，但运行时仍是 N 个 context fiber——「用 React 树做 DI 容器」这条本质一点没变，只是不再顶 lint。用一个 helper 把问题藏进 reduce 里，下一个人更难看懂。
- **registry 寄生 `@sigla/account`**（六个 context 本来就都依赖它，省掉新包）：account 是有领域不变量的 bounded context，让它兼任通用 DI 容器宿主是概念污染——「凭什么 perps 的 runtime 住在 account 里」没有答案。

## 后果

- 深度：mobile 6 → 1、web 8 → 1。`RootLayout` 的 JSX 预算一次性腾出 5 层；加第 7、第 8 个 context 不再需要做「往哪塞」的判断，只是往 deps/binders 记录里加一行。
- `MobileShellProviders` 的**定位不变**（只装原生桥 / 运行时依赖）。它拆出来的理由（`RootLayout` 主体已经很深）仍成立，本 ADR 不合并它。
- 缺失注入的报错从「`useXxxRuntime` must be used inside `XxxRuntimeProvider`」变成「runtime "xxx" 未注入」——点名的是 slot，指向壳的装配根，比指向一个已经不该出现在生产路径的 provider 更准。
