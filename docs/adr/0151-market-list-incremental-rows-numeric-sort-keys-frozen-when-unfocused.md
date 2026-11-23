---
status: accepted
date: 2026-09-28
supersedes: []
amends:
  - 0142-market-selector-package-and-asset-class-facets
superseded_by: []
amended_by: []
codified_in: []
---

# ADR-0151: 市场表按行增量投影、排序键降为 number、失焦与邻页冻结

## 状态

Accepted（2026-09-28，大佬在 [SIGLA-893](https://linear.app/forsigner/issue/SIGLA-893) 的 grilling 会话中裁定）。

**部分 supersede** [ADR-0142](./0142-market-selector-package-and-asset-class-facets.md) §2、§5 中「排序指标为 BigNumber」「新包只输出 BigNumber 和缺失标记」两句：**仅用于排序比较**的指标改为 `number | null`。金融计算留在 BigNumber、格式化归壳这两条不变。

## 背景

mobile Markets 屏在主网（1844 行）静置时，JS 线程大约每 10 秒被阻塞 700–950ms，内存在 1.3GB 到 1.8GB 之间波动。停在首页时，失焦的 Markets 列表也会整表重建。成因有四个：

1. **整表重算。** 两壳各有一份几乎相同的 `useMemo`（mobile `useMarketListRows`，web `useSymbolSelector`），16 个输入里任一变化就重投影全部行。HL 每次轮询都返回新的 `Map` 和新的 ctx 对象，而 React Query 的结构共享不处理 `Map`，所以内容没变也会被当成新值。每个 perp 行要分配约 20 个 BigNumber 和一个 `formatLivePrice` 闭包。
2. **排序做 BigNumber 比较。** 比较器每比一次要调 2–4 次 BigNumber 方法（`isFinite` / `comparedTo`）。横滑 pager 同时挂着当前页和左右邻页共 3 页，每页各排一遍。
3. **行对象身份不稳。** 每次投影都产出新的行对象，React Compiler 无法跳过任何一行可见行。
4. **失焦只停了取数，派生照跑。** `demandQueryGates` 让失焦屏不轮询、不因 query 更新而重渲染。但收藏 store（zustand）、multiverse、categories 这些输入没有经过这道闸。它们一变，失焦屏就会重渲染，重渲染时读到的 ctx `Map` 已经被前台屏的轮询换成了新的，于是整表重算。这违背了 ADR-0130 定下的「失焦 ⇒ 派生不跑」。

## 决策

### 决策 1：按行增量投影，行对象身份跨轮稳定

`@sigla/market-selector` 提供一个与具体 context 无关的增量行缓存：以市场 key 为键，调用方同时提供一份**比较输入**和投影函数。本轮比较输入与上一轮逐项相等时，直接复用上一轮的行对象，包括其中的 Ticker、闭包和格式化结果。

- **比较输入取 wire 原值**：ctx 的原始字符串字段，加上收藏、注解、分类和计价币。要在构造 Ticker 之前完成判断，这样没变的行不分配任何 BigNumber。不能按对象身份比较，因为每次轮询都是新对象。
- 整表数组只在成员或某一行发生变化时换新引用。行组件只接收 `row` 和稳定的 handler，由 React Compiler 自动跳过未变的行，不手写 memo。
- 两壳的整表 `useMemo` 删除。各自的 hook 改为薄调用：组装数据源后交给增量缓存。组装数据源和生成展示字段仍然归壳（ADR-0142 §1、§2 不变：包不 import context）。
- 缓存按 hook 实例持有，首页和 Markets 屏各持一份。**不**做跨屏共享的市场表，与 ADR-0025 否决的全局 market store 保持距离。首页前 5 行与 Markets 屏前 5 行的一致性，仍然靠两边调用同一个投影函数和同一个 `selectMarkets` 来保证。

### 决策 2：排序键在投影时降为 `number | null`

Selector Facets 里用于排序的指标（24h 成交量、24h 涨跌、OI 等）在投影时一次性提取为 `number`，缺失或非有限值记为 `null`。比较器只比较 number。

放行判据：这个值**只参与排序比较**。它不展示，不作为下游金融计算的输入，也不持久化。`financial-arithmetic.md` 的判据问的是「结果会不会被当作金额或价格展示、会不会进下游金融计算、会不会被持久化」，三项都是否，所以落在允许范围内。`eslint.config.mjs` 中 market-selector 那一行注释（「`.toNumber()` 再比大小同样违规」）随本 ADR 同步修订。

精度：`number` 的有效位数约 15–17 位十进制，足以区分成交量、涨跌幅、OI 的大小顺序。值相同时的回落规则（先按成交量、再按 key）不变。落地时要用对拍测试证明，数值排序与 BigNumber 排序在真实快照上给出完全相同的顺序。

### 决策 3：失焦冻结，横滑邻页冻结

- **屏级冻结。** `demand.data === false` 时，增量缓存不接收新输入，直接返回上一份快照。在它之后的 `selectMarkets` 以「快照身份 + 偏好」作为重算依据，快照不变就不重排。这样即使有没接闸的输入（例如收藏）让屏重渲染，结构上也不会产生一次派生，不需要逐个给这些输入接闸。回到前台后先显示快照，再增量追上最新数据，与 ADR-0149「失焦只断数据不丢数据」一致。
- **邻页冻结。** 横滑 pager 里不是当前页的那两页保留上一次的选择结果。横滑落定、某页成为当前页时，再对它重排一次。邻页在屏幕外，看不出数据新旧；冻结的快照在横滑过程中就能直接画出来，不会出空白帧。

## 取舍

- **否决：只把排序中的 `isFinite` 提前算好，保留 BigNumber 比较。** 省下的比较开销有限，而这部分开销还要乘以页数和刷新次数。
- **否决：按行对象身份缓存排序结果。** 10 秒一轮轮询时几乎每行的 ctx 都会变，这个缓存基本不会命中。
- **否决：首页与 Markets 屏共用一份市场表。** 那样就是一个壳级的全局市场表，与 ADR-0025 冲突。有了增量缓存和失焦冻结之后，每个实例自己的成本已经足够低。
- **否决：首页只算排序键、只为前 5 行做完整投影。** 这会多出一条独立的投影路径，前 5 行一致性反而更难守住。
- **否决：给收藏等输入逐个接 demand 闸。** 太脆弱：以后每加一个没接闸的输入就会回退。冻结放在派生层，才是结构性的保证。
- **否决：只改 mobile。** web 那份 `useMemo` 是逐行复制的，只改一边就等于把技术债留在另一边。

## 后果

- `@sigla/market-selector` 新增增量行缓存，Selector Facets 的排序指标类型从 BigNumber 改为 `number | null`，比较器随之改写。
- mobile 的 Markets 屏、picker、首页，以及 web 的 `useSymbolSelector` 都改为接入增量缓存，两壳的整表 `useMemo` 删除。
- 验收口径（SIGLA-893 AC）：Markets 静置时单次 JS 阻塞 < 100ms；停在首页时，失焦的 Markets 列表零重建；单个市场 ctx 变化只让对应的行重渲染（有测试守护）。
- 落地拆票见 SIGLA-893 的子票。
