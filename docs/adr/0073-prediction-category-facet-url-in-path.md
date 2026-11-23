---
status: accepted
date: 2026-07-18
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# prediction 分类 / facet URL 从 query param 迁 path

## Status

accepted（2026-07-18，prediction-home-polish 票 04）。**supersede** prediction-top-nav 决策 02
（`.scratch/prediction-top-nav/tickets/02-interaction-routing-model.md`：「分类走 typed query param
`/prediction?category=<slug>`、不走 path」）。承本轮 crypto bespoke surface PRD 决策 D4。

判官 = 最佳实践（REST/URL 语义：层级资源/section = path，正交 refinement = query）+ TanStack Router 路由能力。

## 背景

prediction-top-nav（2026-07-17）把一级分类导航定为 **query param** `/prediction?category=<slug>`，
两条理由：① 分类是「集合的可组合过滤 facet 之一」（搜索已在、sort/status 将来），query 能叠加、path 不能；
② **`/prediction/$eventSlug` 已占 1 段命名空间，分类走 path 会撞 slug**，「得加丑前缀或重排详情路由，不值」。

本轮 crypto bespoke surface 要照官网还原**侧栏单选 facet**（cadence/coin/board）。facet 有独立身份 + 计数 +
可深链分享，是**单选主导航子版块**（官网即 `/crypto/<facet>` path），不是可随意叠加的正交 refinement。
继续挤在 query 里（`?category=&facet=`）与其「层级位置」语义不符，且大佬明确要最佳实践、不留债。

∴ 重新评估理由 ①②：
- **①「可组合性」站不住**：category 与 facet 是**单选、层级**的（一次一个 category、其下一次一个 facet，官网实测
  findings/01），不是可叠加的多facet。真正正交的 refinement（搜索 `q`、类型 `type`）**仍留 query**——两轴分治，
  不是「全进 path」。
- **②「撞 slug」是真的**，但结论「不值」被本轮需求推翻：facet 进 path 的价值（层级语义 + 官网对齐 + 可深链）已
  足够，撞车用一个**干净、无丑前缀**的办法解掉（见决策）。

## 决策

category 与 facet 进 **path 段**，正交 refinement（`q`/`type`）留 **query**：

```
/prediction                          → Trending（默认，无 category 段）
/prediction/<category>               → 分类落地面
/prediction/<category>/<facet>       → 侧栏单选 facet（crypto bespoke，票 05）
/prediction/<category>/<facet>?type=<pill>   → 类型 pill 正交第二维（票 06）
```

**消歧「1 段 category vs 1 段 event slug」**（top-nav 当年绕开的那道坎）：**详情页迁到静态段前缀**
`/prediction/markets/<slug>`。TanStack 路由排位**静态段 > 动态段**，故：
- `/prediction/crypto`（1 段动态）→ `$category` 路由；
- `/prediction/markets/<slug>`（静态 `markets` + slug）→ 详情，**排位高于** `$category/$facet`，不撞；
- `/prediction/<非已知分类>`（1 段，= 旧详情深链 / 垃圾）→ `$category` 路由 `beforeLoad` 302 到
  `/prediction/markets/<slug>`——**线上旧链接不 404**。

这比 top-nav 预想的「丑前缀」干净：`markets` 是有意义的资源段（「一个市场」），不是逃逸符。

**旧 `?category=<slug>` 迁移**：`/prediction` 路由 `beforeLoad` 把旧 query 深链 302 到 `/prediction/<slug>`
（保留 `q`），旧分享链接不 404。

**CategoryNav 实现**：chip = 真 `<Link>` 锚点（Radix TabsTrigger `asChild`）——原生路由导航、有真 href
（SEO + 中键新开），比 Radix `onValueChange` + 命令式 navigate 可靠（后者实测点击不生效）。选中态由 path 段
驱动 `Tabs value`。

## 后果

- URL 读作层级位置：category/facet 有独立身份、可深链分享、后退键正确、SEO 友好（path 而非 query）。
- **详情 URL 变更**：`/prediction/<slug>` → `/prediction/markets/<slug>`（新规范）；旧链接经 302 兜底不 404。
  blast radius：4 处 `<Link>` 改指新路径 + 详情路由文件迁 `prediction_.markets.$eventSlug`。
- 正交 refinement（`q`/`type`）仍在 query——两轴分治，不是教条地「全进 path」。
- 新增路由：`prediction_.$category` / `prediction_.$category.$facet`（escaped 全屏，各读自己的 typed search）。
- top-nav 决策 02 的「query param」部分作废；其「Trending=无参默认带 headline、进分类退纯网格、搜索收进 URL」
  等**非路由**结论继续成立。
