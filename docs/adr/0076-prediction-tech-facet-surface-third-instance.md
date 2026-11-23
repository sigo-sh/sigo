---
status: accepted
date: 2026-07-19
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# Prediction tech facet-surface — 脊柱第三实例（All 口径分派 + 无余项桶）

## Status

accepted（2026-07-19，prediction-home-polish tech 面 grill）。在 [ADR-0072](./0072-prediction-read-aggregation-bff-crypto-surface.md)（read-aggregation BFF）/ [ADR-0073](./0073-prediction-category-facet-url-in-path.md)（facet 进 URL path）/ [ADR-0075](./0075-prediction-facet-surface-generic-spine-weather.md)（通用 facet-surface 脊柱 + weather 第二实例）之上。crypto = 第一实例（票 01–17）、weather = 第二实例（ADR-0075）；本 ADR 记 tech 作为**第三实例**接入时的三个决策——**脊柱零改**（D1–D3 全落在差异件层），rule-of-three 至此达成。

判官 = [docs.polymarket.com](https://docs.polymarket.com)（Polymarket 例外，ADR-0065）+ 对实况 `polymarket.com/tech` 与裸 gamma 的 recon 实测（`.scratch/prediction-tech-surface/findings/01`）。

## 背景

tech 面（`/prediction/tech`）要还原官网 `polymarket.com/tech` 的**左侧子分类侧栏**（每档带计数）+ 密集网格——形态上就是 crypto/weather surface 的同一模式（单维单选 facet + tag 分桶网格），设计稿 `docs/design-system/mockups/Sigla/pc/tech-surface.jsx`。

recon 坐实三件事，且**都落在差异件层、不触脊柱**：

1. **脊柱逐字复用**：翻页越 gamma 100-cap → 按一组 curated 子 tag 分桶 → 回 `{facets, events, total, hasMore}` → React Query hook → 单选 facet 侧栏 → `/prediction/$category/$facet` path 路由 → 边缘缓存 `/api/*` 端点。tech 无新形态（无两层树、无类型 pill 第二维、无 live collapse）——比 crypto/weather 都简单。

2. **⚠️ mockup 是虚构**：设计稿档位（AI / Big Tech / IPOs / Space / Chips / Apps / Science）里 `IPOs`/`Chips`/`Apps` **在 gamma 不存在为 tag**（`chips`/`semiconductor` 裸查返 0），`Space`→实为 `spacex`。官网真实 12 档全是**真 gamma tag、URL slug 1:1 命中**（这次**无策展别名**，比 crypto 的 `targets`/weather 的 `high-temperature`→`highest-temperature` 都省事）：`ai` / `elon-musk` / `app-store` / `spacex` / `apple` / `science` / `openai` / `fda` / `microstrategy` / `big-tech` / `tiktok` / `prediction-markets`。偏品牌/实体味，与 mockup 的「干净大类」气质不同。

3. **三个集合互不为子集**（recon 全量分页去重实测）：
   - 官网 **All 徽标 = 451** = **Σ 12 子档计数**（重叠双计——117 个 event 落 ≥2 桶）。
   - 12 子 tag **去重并集 = 279**（distinct events，= 实际能渲染的卡片上限）。
   - 根 `tech` tag = **183**（其中 20 个 event 不在 12 子档并集里；反过来并集有 116 个没挂 `tech`）——**既非 All 也非并集**。

## 决策

### D1 · All 徽标口径 = 去重并集（279），**不**特判官网的 Σ子档（451）

脊柱 `projectFacetSurface` 天然把 `All = 工作集去重后条数`（279）；本决策 = **接受它、不为 tech 加口径开关**。这是 tech 与前两实例的分派点：weather 官网 All（228）恰好 = 去重并集，crypto 亦然；**tech 是首个官网 All（451, Σ子档）显著 ≠ 去重并集（279）的实例**，我们仍选去重并集。

**判据（照 ADR-0075 质量闸）**：内部自洽（侧栏 All 数字 === 右侧网格实际渲染卡片数，用户可自行清点）**优先于**逐字节对官网。特判成 451 的代价 = All 徽标（451）≠ 实际渲染卡片（279）自打脸；或渲染时不去重让同一 event 在多桶重复出现（更糟）。故 All = 279。12 子档徽标之和 = 451 > All 279 是**桶重叠的诚实反映**（同 weather 灾害类 Σ桶 > All），非 bug。

### D2 · 工作集 = 12 子 tag 并集，**无根 tech、无余项桶**（首个无 Global 的实例）

working set = `TECH_ROOT_TAGS`（= 侧栏 12 个子 tag）的并集去重（279）——**不并根 `tech`**。官网 All = 451 = 精确 Σ子档，坐实官网 `/tech` 宇宙**就是这 12 个策展子 tag 的并集**，根-tech-only 那 20 个 event 官网没算进 All。

**关键红利：tech 是首个无余项桶的实例**。因为工作集 = 12 桶自身的并集，**每个 event 必落 ≥1 桶** → 天然无 orphan，不需要 weather 那个 `Global` 余项近似桶（ADR-0075 D2 那摊「策展余项 vs 纯余项、~18 vs 官网 ~14」的烂账 tech 完全没有）。∴ tech 的 `TECH_ROOT_TAGS` 与 `TECH_FACET_DEFS` 是**同一份 tag 清单的两个投影**（root = 拉取用、facet defs = 分桶用），而非 weather 那种「root 6 tag ⊋ leaf 桶 + Global 补差」。

### D3 · 侧栏 = 官网 12 tag 原样镜像，slug=tag identity（无别名映射）

facet 清单照官网 12 档原样搬（判官 = 官网/ADR-0065，同 weather 决策「原样镜像」，含长尾 `tiktok`=1）——**否决 mockup 的 8 大类**（半数无对应 gamma tag，做出来只能捏造桶 = crypto/weather 都刻意避开的反模式）。URL slug = gamma tag identity（`techFacets.ts` 直接列 12 tag，无 weather 式别名映射）；label / lucide 图标 / 顺序仍是壳侧 curated（`techFacetCopy.ts` + `techFacets.ts`，品牌名保留英文）。0 计数档显 0 不隐藏（ADR-0075 D5 crypto-parity）。

## 被否的替代

- **照 mockup 的 8 大类建侧栏**：`IPOs`/`Chips`/`Apps` 无 gamma tag → 只能标题正则/假 tag 捏造桶，计数对不上官网、且引入 crypto/weather 已避的反模式。否。
- **All 徽标特判成官网 451**：破坏内部自洽（徽标 ≠ 渲染卡片数），违 ADR-0075 质量闸。否（D1）。
- **工作集并进根 `tech`（299）**：多进 20 个只挂 tech 的 orphan → 被迫加 weather 式 Global 余项桶或让 orphan 在 All 里飘（侧栏 Σ 对不上），且官网不这么做。否（D2）。
- **网格加 show-more/翻页**：crypto/weather 现均只显 top-20 无翻页；tech 单独加 = 三面分叉。若要加应单开横切票统一给三面（本轮 defer）。否。

## 后果

- **脊柱零改**：tech 只加差异件（`techTaxonomy` domain / `fetchTechSurface` infra / `useTechSurface` headless / `TechSurface`+`techFacets`+`techFacetCopy` 壳 / `handleTechSurface` worker），复用 `projectFacetSurface` / `fetchFacetSurface` / `useTagFacetSurface` / `FacetSidebar`。
- rule-of-three 达成：三实例（crypto N=1+类型 pill / weather N=6+两层树+Global / tech N=12+无 Global）共同定形脊柱的泛化点 = 「working set = N-tag 并集 + curated 桶谓词」，无进一步泛化需求。
- v1 边界（照 crypto/weather）：只做侧栏单选 + 网格；无两层树、无类型 pill、无 bespoke 卡（复用 binary/multi）、无造假实时数据、top-20 无翻页。
