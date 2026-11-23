---
status: accepted
date: 2026-07-19
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# Prediction facet-surface — 注册表统一 + root-universe 变体 + 5 分类批量（第五~九实例）

## Status

accepted（2026-07-19，prediction-home-polish category-batch grill）。在 [ADR-0072](./0072-prediction-read-aggregation-bff-crypto-surface.md)（read-aggregation BFF / crypto 第一实例）/ [ADR-0073](./0073-prediction-category-facet-url-in-path.md)（facet 进 URL path）/ [ADR-0075](./0075-prediction-facet-surface-generic-spine-weather.md)（通用脊柱 + weather 第二实例）/ [ADR-0076](./0076-prediction-tech-facet-surface-third-instance.md)（tech 第三实例；culture 第四实例复用其定案）之上。

本 ADR 记**一次性批量接入 5 个新 category 面**（politics / finance / economy / geopolitics + iran）时的架构升级：既然 rule-of-three 早在 tech（第三实例）达成、且这次要一口气加 5 个**同形态**面，per-category 的 twin 胶水（每面约 9 文件 + 4 埋点）到第 5~11 份就是纯技术债——故**把胶水收成数据驱动的 surface registry**（脊柱本身零改，仍是 ADR-0075 那条）。

判官 = [docs.polymarket.com](https://docs.polymarket.com)（Polymarket 例外，ADR-0065）+ 对 7 个官网 category 侧栏与裸 gamma 的 recon 实测（`.scratch/prediction-category-batch/RECON.md`）。

## 背景

大佬要求批量还原官网这批 category 的左侧子分类侧栏：politics / sports / esports / iran / finance / geopolitics / economy（+ elections）。recon（`.scratch/prediction-category-batch/RECON.md`，agent-browser 逐页抓官网侧栏 + gamma 分页逐档撞对）把「8 个都同形态、可整齐批量」这个前提推翻成三堆：

1. **root-universe（有干净父 tag 大宇宙驱动 All）**：politics（父 1428）/ finance（474）/ economy（153）/ geopolitics（360）。四者能套「父 tag = All 网格 + 子档 = 策展 child tag facet」——但都不如 crypto 干净：子档**泄漏出父**、父有**孤儿尾**、官网**无 Other 桶**、子档桶**彼此重叠非 partition**（同 weather 教训）。
2. **curated union（父 tag < 页面，须并集渲染）**：iran。父 `iran` tag 仅 96，但 `/iran` 页 All=193 = 10 个 iran-邻近策展子 tag 之并集（还借 geopolitics 的 `oil`/`lebanon`）。**不能当 root-universe**，走 tech/culture 那套 union 脊柱。
3. **bespoke（破坏 tag-facet 抽象）**：sports（联赛层级树 + 逐场 slug + futures/props/live，父 tag **2102 超 2000 分页上限**，Soccer 单树 2.7K）/ esports（游戏导航 + live 比分 + `cs2`≠`counter-strike-2` 双 tag 坑）。

`elections` 不是一级 category——它是 `/politics` 侧栏的一个子档（`us-presidential-election` 等），官网顶栏也无它。

## 决策

### D1 · 形态二元：root-universe vs union，都由脊柱谓词表达，差异只是 `rootTags`

脊柱 `fetchFacetSurface({rootTags, ...})` + `projectFacetSurface(events, facetDefs, activeFacet)`（ADR-0075）本就吃「N 个 root tag 并集 → 客户端谓词分桶」。两种面**共用同一算法**，唯一差别是 `rootTags` 装什么：

- **root-universe**（politics/finance/economy/geopolitics）：`rootTags = [父 tag]`（如 `["politics"]`）；`facetDefs` = 一组**策展 child tag** 的 `byTag` 谓词（child ⊂ 父宇宙）。工作集 = 父 tag 宇宙；`All` = 父宇宙去重；子档是子集，父的孤儿只落 `All`。**这是 crypto 剥掉 live-collapse + type-pill 两维后的裸变体**——首个「纯 root-universe」实例（crypto 带包袱、tech/culture 是 union、weather 是 union+Global）。
- **union**（iran，复用 tech/culture）：`rootTags = [child1..childN]`（iran 的 10 个策展子 tag）；`facetDefs` = 同一批 child 的 `byTag`。工作集 = child 并集去重；`All` = 并集去重。**不并父 `iran` tag**（父只是子档之一、且只有 96，单查漏一半）。

判据：iran 虽在顶栏是「一级 category」，但其数据形态是 union 而非 root-universe——**形态由 recon 的父/页面关系决定，不由「它在导航第几层」决定**。

### D2 · Surface Registry：把 per-category 胶水收成数据；bespoke 只留真差异（crypto/weather）

rule-of-three 早在 tech 达成，这次再加 5 个同形态面 → **不抄第 5~11 份 twin，改数据驱动**：

- **domain `predictionSurfaceRegistry`**：`Record<CategoryKey, SurfaceSpec>`，`SurfaceSpec = { rootTags, facetDefs, gammaParams, select? }`。7 个「纯浏览」面（5 新 + tech + culture）全是数据条目。
- **横向机器统一**：一个 `fetchSurface(key, opts)` / `fetchSurfaceApi(key, opts)` / `useSurface(key, opts)` / worker `handleSurface`（路径 `/api/prediction/:category`，注册表校验 key） / `$category` 路由按注册表分派——**取代**现在 crypto/weather/tech/culture 那 4-way `if` 分支 + 4 套 fetch/api/hook twin。
- **通用壳** `<FacetBrowseSurface category>`：给 7 个纯浏览面共用（侧栏 `FacetSidebar` 本就通用）。
- **bespoke 只留真差异**：**crypto**（类型 pill 二维 + live-collapse `select`）/ **weather**（两层树 + `Global` 余项 + tag∪标题重叠桶）**保留 bespoke 壳**——它们的 UX 真不同，硬塞进通用组件的声明式 slot = 「一个 slot 只一个消费者」的**投机抽象**，那是另一种债。∴ 正确终态 = 7 纯浏览走 registry + 通用壳，2 真特殊留 bespoke 壳。

**存量迁移范围（本批）**：tech/culture 是纯 twin、与 5 新面同形 → **迁进 registry 消 twin 债**（连带更新其 e2e mock）。crypto/weather **本批不动**（数据层归队是更大 churn、payoff 低，因壳本就 bespoke——留作独立后续，不是本批新增的债）。

### D3 · All 口径 / 无 Other 桶 / 不 byte-match 官网 / 重叠非 partition（重申 0075·0076，覆盖 root-universe）

recon 坐实官网 "All" 徽标算法**跨类不一致**（politics/economy/geopolitics/iran 徽标 = Σ子档重叠双计；finance 徽标 ≈ 父 tag）——沿用 tech（ADR-0076 D1）定案：

- `All` = **实际抓到的工作集去重条数**（root-universe = 父宇宙 dedup；union = child 并集 dedup），**不特判**成官网徽标。质量闸 = 内部自洽（侧栏 All === 网格实际卡片数）优先于逐字节对官网。
- **root-universe 无 `Other`/余项桶**（比 weather 简单）：父的孤儿（有父 tag 无任何 child tag：politics 291 / geopolitics 63 / finance 57）**只落 `All`、不进任何子档**——官网亦无 Other 桶。**不扫孤儿进桶**（weather 那摊策展余项烂账这里没有）。
- 子档桶**彼此重叠、非 partition**（Σ子档 > All 是重叠双计的诚实反映，非 bug）——**别设 partition 假设**（weather 血泪，2026-07-19）。
- 0 计数档显 0 不隐藏（ADR-0075 D5）。

### D4 · child-tag 清单 = 硬编码策展快照，每 slug 必 curl 实测（别名普遍），漂移接受

子档清单是官网**策展 UI**（无 API 可导出，ADR-0049）→ 硬编码壳侧快照（同 tech/culture）。recon 坐实**别名普遍**，禁按 label 猜：`US Election`→`us-presidential-election`、`Indices`→`indicies`（官方拼写错）、`IPOs`→`ipo`、iran `Ceasefire`→`diplomacy-ceasefire`、`U.S. x Iran`→`trump-iran`……**每个 slug 建面前必 curl 撞对**（`gamma-api.polymarket.com/events?tag_slug=<slug>&closed=false`）。tag 跨 category 复用是常态（`iran`/`oil`/`venezuela`/`china`/`lebanon`/`fed-rates`/`treasuries` 同现多侧栏）。politics 随新闻漂移，接受手工刷新（策展快照 point-in-time）。

### D5 · sports/esports 划出本批，单列 bespoke 需求

sports（联赛层级树 + 逐场 + futures/props + live，父 **2102 超分页上限**）/ esports（游戏导航 + live 比分）**不是 tag-facet 面**，塞进统一组件 = 残废假版本或组件变怪物。本批**defer**：二者维持现状（落通用 trending 网格，能用不崩，本就是 Sigla 注册的 category），另开 bespoke PRD 下轮做。

## 后果

- **加第 N 个纯浏览 category = 1 条 registry config + recon**（不再 9 文件 + 4 埋点）。
- **blast radius（本批一次性）**：新增 registry + 4 个通用机器（fetch/api/hook/worker）+ 通用壳 + 路由分派；删/瘦 crypto·weather·tech·culture 的 4-way 分支；迁 tech/culture 上 registry（连 e2e mock）。crypto/weather 壳不动。
- **未消的（记账，非本批债）**：crypto/weather 数据层仍 bespoke（壳 bespoke 故非债，DRY 后续）；sports/esports bespoke 面（独立 PRD）。
- **脊柱零改**：`projectFacetSurface`/`fetchFacetSurface`/`useTagFacetSurface`/`FacetSidebar` 复用不动（ADR-0075 D1 仍是唯一泛化点）。
