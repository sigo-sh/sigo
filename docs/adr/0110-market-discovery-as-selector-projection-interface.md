---
status: accepted
date: 2026-08-30
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# ADR-0110: MarketDiscovery 作为市场选择器唯一投影 interface

## 状态

Accepted（2026-08-30）。

> **2026-09-24 · Superseded in part by [ADR-0142](./0142-market-selector-package-and-asset-class-facets.md)**：§5（留在 Web 壳）被取代——选择器语义迁入 `@sigla/market-selector` 供两壳共用；§3 收窄为「金融计算留在纯投影（BigNumber），格式化在壳」。§1 / §2 / §4 的约束转为壳内适配层的约束。

## 背景

Web 交易页的市场选择器联合消费 Perps、Spot 与 Outcome 三个互斥读模型。旧实现先把它们压成一个 24 字段、充满 `null` 的 `MarketRow`，再把投影、tab 筛选、关键词筛选、排序和格式化分散到多个文件。调用链因此必须反复猜测行的真实种类：导航收到裸字符串后再调用 `classifyMarket`，收藏按钮对不支持收藏的 Outcome 暴露空操作，表格单元格重新解释金融值与缺失值。

这不是新的跨 context 领域模型。它是 `apps/web` 为一个跨 context 页面拥有的 Conformist 读联合；把它提升到 context 或横向 package，会错误创造全局 `Market` 概念，并违背 ADR-0024/0025。

## 决策

### 1. `discoverMarkets(input)` 是唯一生产接口

`apps/web/src/pages/trade/market-selector/discovery/` 只向调用方暴露一个纯函数。它一次完成：

- 三个 context 读模型到选择器行的投影；
- 主 tab、子 tab、strict、关键词与网络条件过滤；
- 排序；
- 表格所需的最终展示语义。

过滤和排序需要的原始字段保留为 module 私有 candidate，不泄漏给 React 调用方。接口测试覆盖可观察行为，旧的投影函数、过滤函数及其内部测试一次删除，不保留兼容层。

### 2. 输出按职责分组，不再使用 nullable union

每行输出分为 `target`、`summary` 与 `metrics`：

- `target` 是带 `kind` 的导航目标，`perp | spot | outcome` 在投影边界确定；下游不得根据字符串语法二次分类。
- `summary` 持有品牌展示、标签、Outcome 分段与收藏能力。
- `metrics` 每格直接给出文本和语义 tone；不适用的指标用显式 missing metric 表示。

只有局部可用的能力使用判别联合。例如收藏是 `available | unavailable`，Outcome 不再渲染一个只能 no-op 的收藏按钮。

### 3. 金融计算与格式化留在纯投影，React 只渲染

价格变化、market cap 与 Outcome chance 全程使用 `BigNumber`。React 单元格不接触原始金融 DTO、不做业务派生，只渲染 discovery 产出的文本、tone 与可用能力。这使同一列不会因市场种类而产生多套格式化规则。

### 4. 偏好存储通过小接口注入

状态归一化是纯函数；持久化模块依赖最小 `getItem` / `setItem` 接口。生产注入浏览器 `localStorage` adapter，测试注入内存 adapter。React hook 只负责在外部存储与内存 reducer 之间同步，不再让纯状态模块访问全局对象。

### 5. 物理落点保持在 Web 壳

`MarketDiscovery` 留在 `apps/web/src/pages/trade/market-selector`。原生 App 当前没有消费这一整套选择器交互与展示契约；在出现第二个真实消费者前，不抽到 `packages/`，也不把页面投影塞进任一业务 context。

## 后果

- 市场种类、导航目标、收藏能力、指标缺失与格式化各只有一个解释位置。
- React 表格和触发器依赖紧凑的成品行，context DTO 与筛选知识不再沿组件树传播。
- 新增市场种类或指标必须先扩展 discovery interface 及其契约测试，编译器会指出全部 UI 消费点。
- 这是刻意的单次替换：旧 `MarketRow` / `marketTabFilter` API 与浅层测试不保留。
- 本决策不创建统一领域 `Market`，也不改变 Perps、Spot、Outcome 的 ownership 或依赖方向。
