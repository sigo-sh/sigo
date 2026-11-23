---
status: accepted
date: 2026-07-20
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 滚动 crypto 面按 curated 资产序排卡（不按成交量）

`/prediction/crypto/{5M,15M,1H,4h}` 四个滚动档的网格，**丢弃 `volume24hr` 降序、改按一份固定资产名单排**：
`["btc","eth","sol","xrp","doge","hype","bnb"]`，认不出的资产沉底（沉底项之间仍按成交量降序）。其余所有
facet 面（crypto 的 All/daily/weekly/coin 档 + weather/tech/culture/politics/… 全部）**不变**，仍是成交量序。

## 为什么不是成交量

滚动面的每张卡都是 `selectLiveMarkets` collapse 后的**当前那一个窗口**（ADR-0074），其 `volume24hr`
**每 5 分钟从 0 重新累积** —— 它是噪声键，不是热度信号。实测同一时刻的真实值：

| | BTC | ETH | SOL | XRP | DOGE | HYPE | BNB |
|---|---|---|---|---|---|---|---|
| `volume24hr` | 54.81 | **66.67** | 1.96 | 2.00 | 1.96 | 0.00 | 2.00 |

按它降序 → **ETH 排第一**，且窗口一翻就重排。官方的顺序则是 8 次采样、跨一次窗口切换纹丝不动的
**构造性稳定**。粗 cadence（daily+）无 collapse、成交量是真信号，故不在本决策范围内。

## 判据来自哪里（这条是硬证据，不是拟合）

官方顺序**不对应任何数据字段**——它是前端 bundle 里的硬编码常量。2026-07-20 从 polymarket.com 压缩
chunk 挖出：

```js
CRYPTO_ORDER = ["bitcoin","ethereum","solana","xrp","dogecoin","hype","bnb"]
// 仅当 category ∈ {5M,15M,1H,4H}：丢弃服务端 volume_24hr 结果，按数组下标 stable re-sort，未识别 index=+∞
```

**逐个排除过的候选**（留档，免得后人重走一遍）：

| 候选字段 | 降序结果 | 判定 |
|---|---|---|
| event `volume24hr` / `volume` | ETH 第一 | ❌ |
| event `liquidity` | 全 0 | ❌ 无信息量 |
| `startDate` / `createdAt` | 秒级抖动，两个方向都不单调 | ❌ |
| `series[0].volume` | XRP(188k) 第一 | ❌ |
| **`series[0].liquidity`** | 前 5 位全对，**HYPE/BNB 反序** | ⚠️ 假线索 |
| **`/series/{id}.volume24hr`** | 前 5 位全对，**HYPE/BNB 反序** | ⚠️ 假线索 |
| `/series/{id}` 的 `order`/`ordering` | 7 个 series 全 `null` | ❌ 无此机制 |
| 硬编码 `CRYPTO_ORDER` | 逐位精确复现 | ✅ |

那两个「前 5 位撞对、只错末两位」的假线索是本决策最值钱的部分：**只肉眼比对前几张卡，会稳稳地误判成
「按 series 流动性排」**。这就是为什么判据必须挖代码/挖常量，而不是对数据做拟合。

## 资产识别：三级链，每级都不完备

排序 index 和 updown 卡的 ticker 标题共用一个资产名册（`CRYPTO_ASSETS`）和一条解析链
**coin tag → event slug → seriesSlug**。三级缺一不可，两条都是实测坐实的：

- **不能只用 coin tag**：`hype-updown-5m-*` 的 `tags[]` **不含任何 coin tag**。这正是本轮之前 HYPE 卡片
  标题退化成 `"Hyperliquid Up or Down - July 20, 10:20AM-10:25AM"`（而非 `"HYPE Up or Down 5m"`）的根因
  ——`coinTicker` 当时只认 tag，对 HYPE 返 null。
- **不能只用 slug**：100 条真实 crypto 事件里，纯 slug 判据把
  `will-microstrategy-announce-selling-any-bitcoin-july-14-20` 误判成 BTC（slug 含 `-bitcoin-`，实为 MSTR 的盘）。
  **官方那套正则有同一个洞**，只因它只在 updown 面用才不发作。tag 优先即可判对。
- **别名必须同时列 ticker 形态与全名形态**：5M/15M/4h 用 `btc-up-or-down-5m`，**1H 档混用全名**
  `solana-up-or-down-hourly` / `bitcoin-multi-strikes-hourly`。本轮实现期就是先按 5M 样本写了「取 slug 前缀」
  的判据、被 1H 当场推翻——而且**该失效是静默的**（SOL 沉底、无报错、5M 面测试全绿）。已固化为回归用例。

## 落点与代价

排序作为**第四件差异件**插进通用脊柱：`projectFacetSurface(events, facets, activeFacet, compare?)`，
缺省仍是成交量降序（其余四个 surface 实例零改），crypto 在 rolling 档注入比较器。与 ADR-0075
「差异件各当插件」（`gammaParams`/`select`/`project`）同构。比较器在缺省序**之上**做稳定排序，故平局项
保住成交量序。

排序必须留在 domain 投影里：`fetchFacetSurface` 是**先 project 排序、再按 offset/limit 切页**，挪到壳层
会让翻页顺序错乱。

## 已知代价

硬编码常量**会随官方改版漂移**，且漂移无通知、失效静默（卡片沉底而非报错）。对冲手段是一道默认跳过的
Live 契约闸（`cryptoAssetSlugContract.live.test.ts`，`LIVE_GAMMA=1` 跑）：打真 gamma 断言四档的
`seriesSlug` 仍能被别名表解析。它不进 CI（ADR-0050/0051 的确定性层不依赖外网）。
