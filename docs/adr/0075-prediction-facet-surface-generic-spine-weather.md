---
status: accepted
date: 2026-07-19
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0084-prediction-facet-surface-server-side-narrow-query-and-counting
codified_in: []
---

# Prediction 通用 facet-surface 脊柱 + weather 第二实例（计数模型分派）

## Status

accepted（2026-07-19，prediction-home-polish weather 面 grill）。在 [ADR-0072](./0072-prediction-read-aggregation-bff-crypto-surface.md)（read-aggregation BFF）/ [ADR-0073](./0073-prediction-category-facet-url-in-path.md)（facet 进 URL path）/ [ADR-0074](./0074-prediction-crypto-live-window-counting-model.md)（crypto live 窗口计数）之上。crypto surface 是**第一实例**（已 ship，票 01–17）；本 ADR 记 weather 作为**第二实例**接入时的两个新决策：① 把 crypto 那条 bespoke 管道**抽成通用 facet-surface 脊柱**；② weather 计数模型与 crypto **分派差异**。

判官 = [docs.polymarket.com](https://docs.polymarket.com)（Polymarket 例外，ADR-0065）+ 对实况 `polymarket.com/weather` 与裸 gamma 的 recon 实测（`.scratch/prediction-home-polish/findings/`）。

## 背景

weather 面（`/prediction/weather`）要还原官网 `polymarket.com/weather` 的**左侧子分类侧栏**（Temperature〔High/Low〕/ Precipitation / Global / Tornadoes / Hurricanes / Earthquakes / Volcanoes / Pandemics，每档带计数）+ 密集网格——形态上就是 crypto surface 的**更简单版本**（单维子分类 vs crypto 的 cadence/coin/board 三组 + 类型 pill 第二维）。

recon 坐实两件事：

1. **脊柱逐字相同**：翻页越 gamma 100-cap → 按一组 curated 子 tag 分桶 → 回 `{facets 计数, events, total, hasMore}` → React Query hook → 单选 facet 侧栏 → `/prediction/$category/$facet` path 路由 → 边缘缓存 `/api/*` 端点。这不是巧合重复，是同一模式的第二实例。

2. **working set = N-tag 并集**（recon [findings/01] 已订正初稿猜的「混合/独立查」）：官网一次性拉 6-tag 并集（`weather`+`pandemics`+`arctic-sea-ice`+`sea-ice`+`climate-change`+`climate`）去重 = **228 = 官网 All**，全部子分类都是这份并集的**客户端桶**（partition，Σ子分类 = All）。`highest-temperature`(104596)→150 / `lowest-temperature`(104597)→26 / `precipitation`→5 精确复现；`Global`(14) = **余项桶**（并集减去其他具体桶）非 gamma tag。∴ crypto 与 weather **同一「拉工作集 + 客户端分桶」机制**，唯一差别 = working set 是 **N-tag 并集** 而非单一 root（crypto = N=1 特例）。

另：官网侧栏 URL slug 是**策展别名 ≠ gamma tag slug**（`/weather/high-temperature` 实按 tag `highest-temperature` 过滤；裸用 mockup 的 `temperature`/`tornado`/`pandemic` 单数全返 0，与 crypto 的 `targets`/`institutions` 假 slug 同陷阱）。

「左侧 facet 侧栏 + tag 分桶网格」这个模式实际上**只有 crypto + weather 两家**——Sports/Esports/Economics/Trending 的 bespoke 面是完全不同的形态（比分板 / 对阵板 / 宏观条 / 头条横幅，见 `docs/design-system/mockups/Sigla/pc/prediction-surfaces.jsx`），不走 facet 侧栏。

## 决策

### D1 · 抽通用 facet-surface 脊柱，crypto/weather 差异件各自当插件

把 crypto 管道里**逐字重复的脊柱**抽成参数化的通用 facet-surface 引擎，crypto 与 weather 复用之；**真正领域专属的部分留在各自面当差异插件**，不强行统一：

- **脊柱（抽通用）**：服务端翻页聚合越 100-cap（infrastructure/gamma）· 客户端 BFF fetch + React Query hook（headless）· 单选 facet 侧栏组件（壳，支持可选一层子项，见 D4）· `/prediction/$category/$facet` path 路由（已通用，ADR-0073）· 边缘缓存 `/api/*` 只读端点（ADR-0072 charter 内）。参数 = `{ rootTags（1 个或并集）, 可选 select 变换, curated facet 配置 }`。working set 拉取从「1 个 root tag」泛化成「**N 个 root tag 并集去重**」（crypto N=1、weather N=6，D2）；分桶/计数是并集上的统一操作，非 per-facet 分策略。
- **crypto 专属（留 crypto 面）**：`selectLiveMarkets` 滚动窗口 collapse（ADR-0074）· cadence/coin/board 三组分类学 + updown 标题 · 类型 pill 第二维。
- **weather 专属（留 weather 面）**：6-tag 并集 working set（D2）· `Global` 余项桶谓词 · 温度嵌套（D4）· 日期/Globe（v1 defer，D3）。

**判据**：脊柱是真重复（同一 I/O + 分桶 + 计数 + 侧栏 + 路由形状）；差异件恰是两实例语义分叉处（live 窗口 collapse vs N-tag 并集、类型第二维 vs 无）——强套差异件 = 漏抽象。故抽脊柱、分派差异，不是「照抄两份」也不是「一把大统一」。

> ⚠️ **脊柱的取数机制已被 [ADR-0084](./0084-prediction-facet-surface-server-side-narrow-query-and-counting.md) D1/D2 部分 supersede**（2026-07-25）：「服务端翻页拉全 root tag 工作集 → 本地分桶计数」换成「按目标 facet 窄查询 + 服务端两路 AND 计数公式」。**脊柱这个抽象本身、以及「差异件当插件」的分派判据继续成立**——换的只是脊柱内部那一段 I/O。动因不只是慢：2000 行硬顶（上游 `offset>2000` 返 422，非我们选的保守值）让工作集漏掉 ≥42%，实测导致 5M 网格显示**还没开盘的下一个窗口**。

**被否的两个替代**：
- **照抄 crypto→weather 平行一份**：零回归风险、最快，但脊柱（翻页/计数）两份拷贝 = 技术债。否。
- **先克隆、事后再抽**（rule of three / 避免过早抽象）：推迟抽象风险低，但脊柱是逐字重复且两实例现已都吃透（crypto ship + weather recon 完），此刻抽象由两个真实现共同定形、不是猜。且「facet 侧栏」模式确认只有这两家 → 不会有第三家来「验证」抽象，等不来 rule of three。故此刻抽 > 事后抽。

### D2 · weather working set = N-tag 并集（recon 已订正：**非**「混合/独立查」）

> **[findings/01](../../.scratch/prediction-weather-surface/findings/01-weather-facet-tag-data-model.md) 订正**：本 D2 初稿猜「温度/降水分桶、global/volcanoes 各自独立查」的混合模型。recon 证伪——官网**一次性拉 6-tag 并集当单一 working set**，全部子分类都是这份并集的**客户端桶**，不分别查询。

脊柱唯一泛化点 = working set 从「拉 1 个 root tag」换成「**拉 N 个 curated root tag 的并集去重**」；其余分桶/计数/过滤/排序与 crypto 逐字相同（**crypto = N=1 的特例**）。weather 的 N=6：`weather` + `pandemics` + `arctic-sea-ice` + `sea-ice` + `climate-change` + `climate`（并集去重 = 228，精确复现官网 All=228）。

> ⚠️ **并集的取法已被 [ADR-0084](./0084-prediction-facet-surface-server-side-narrow-query-and-counting.md) D2 部分 supersede**（2026-07-25）：**重复 `tag_id` 实测就是 OR**（`tag_slug=daily&tag_id=21&tag_id=102127` = 67 = 22+59−14，精确命中 OR 预测值）⇒ N-tag 并集可从「发 N 个独立请求再本地去重」收成**一发请求**。**并集这个语义不变**，换的是拿它的手段。⚠️ 别误用重复 `tag_slug` 去表达并集——它**既不是 OR 也不是 AND，只有一个值生效且不报错**（ADR-0072 背景第 2 条那句「重复 `tag_slug` = OR 并集」是错的）。weather 等其余各面的 root tag id 与污染倍数**尚未实测**（`.scratch/prediction-perf/issues/06`）。
>
> ✅ **weather 那份已实测并落地**（2026-07-26，票 06 spike + 票 07 实现 → **ADR-0084 D6**）：① 折叠是 **event id 集合级相等**（217=217 / 181=181，双向差集为空），已换成一发 `tag_id` OR 的 `/events/keyset`；② 🔴 **本 D2 声明的 6 个 root tag 里 `arctic-sea-ice` / `sea-ice` 在 Gamma 根本不存在**（`/tags/slug/` → 404，fail-closed 返 0）⇒ 实际并集**一直只有 4 个 tag**（`weather`=84 · `pandemics`=570 · `climate-change`=102890 · `climate`=87），那两趟请求从上线起就是白发；③ weather 的**污染比 1.00×**（union 面结构性无污染），但**侧栏计数仍全部本地算**——5 档服务端算得对却省不掉任何字节、另 5 档服务端会算**错成员**（`volcanoes` 交集为 0），判据与实测数字见 ADR-0084 D6。

- **子分类 = 并集的客户端桶**。大桶真实 tag 已钉：`highest-temperature`(104596)/`lowest-temperature`(104597)/`precipitation`(103041)/`pandemics`(570)/`earthquakes`(103038)…
- **`Global` = 余项近似**（并集里不落任何具体天气桶的剩余，≈14）——**不是** gamma tag（`global` slug 返 0）。
- URL slug = 策展别名 ≠ gamma tag（`high-temperature`→`highest-temperature`）；空档 count>0 隐藏（同 crypto）。
- 小桶（earthquakes/tornadoes/hurricanes/volcanoes）精确谓词 + volcanoes tag id 由 impl 对着并集事件 `tags[]` 采样收口；质量闸 = 内部自洽（侧栏 count === 网格条数）非逐字节对官网。

> **⚠️ 订正（2026-07-19，二轮 live 差分诊断 `/diagnosing-bugs`——推翻上面「partition（不重叠，Σ=All）」+「灾害类按标题分」两条）**：官网 weather 子分类**按 gamma tag 分桶，且桶彼此重叠、非 partition**。一条市场常挂多个 disaster tag ⇒ 同一市场落多桶（`Natural Disaster in 2026?` 挂 `hurricane`+`earthquake` → 官网 Hurricanes ∩ Earthquakes 都显；大盘 VEI 火山市场挂 `earthquake`+标题 "volcano" → Volcanoes ∩ Earthquakes 都显），故 **Σ(桶) > All**（官网 Earthquakes 12 = 含那 2 飓风 + 2 火山）。初版误设 partition ⇒ 为避「串味」改用**按标题分区**，反而**漏掉「有 tag 无标题词」的市场**（Hurricanes 显 2 漏 `Natural Disaster` = 官网 3；Earthquakes 显 7 = 官网 12）——这是本次修复的 bug。**订正后判据**（见 `weatherTaxonomy.ts` 文件头）：灾害类（龙卷/飓风/地震）= **tag ∪ 标题关键词**（复数+单数 tag 皆认；个别市场只带其一，取并集两头不漏）；**火山 = 只按标题**（唯一例外——`volcano` tag 被污染，落具体山头 Vesuvius/Etna 而官网 Volcanoes 不显，官网显的大盘 VEI 反而只挂 `earthquake` tag）。修复后四桶（Hurricanes 3 / Earthquakes 12 / Volcanoes 2 / Tornadoes 2）+ Precipitation/Pandemics **精确复现官网成员**。**`Global` 亦非纯余项**：官网 Global 是策展桶（含交叉市场、却剔除陨石/Blue Origin/具体山头火山等 orphan），公开 gamma 无单一 tag 可复现 ⇒ 本余项近似把 orphan 也扫进 Global（已知与官网 Global 成员有出入，~18 vs 官网 ~14）。**大佬定案（2026-07-19）= 接受余项近似**：诚实、内部自洽、符合本 ADR + 0074「不逐字节对官网」的质量闸；不引 curated 排除表（会随官网 curation 漂），不隐藏 orphan。此项**结案，非待办**。

### D3 · v1 scope = 侧栏 + facet 网格；Globe / 交易 ticket / 日期 pill 全 defer

官网 weather 面还有 Globe 地图切换、右栏 trade ticket、日期 pill（Jul 19/20）——v1 **全 defer**：Globe = 地图重件；ticket = 写路径（跨 ADR-0013 门控，非只读面该背）；日期 pill = 需额外 gamma 日期过滤。对齐 crypto v1（现价 ticker 也 defer）。本轮交付面 = 「左侧导航栏 + 点了能过滤的网格」这条最小活链路。

### D4 · Temperature 两层可展开树

Temperature 是父节点、展开成 High Temp / Low Temp 两子档（crypto 侧栏纯扁平无此）。通用 FacetSidebar 组件**泛化出可选一层子项**支持之。照官网做，不扁平化（保分组层次）。

### D5 · 照官网原样镜像 Weather 伞（含非天气项）

子分类清单照 live 站原样搬——含 Earthquakes / Pandemics / Volcanoes 这些名义非天气、实为官网 "Weather" 科学伞下的兄弟 vertical（判官 = 官网，ADR-0065）。卡片 v1 复用现有 binary/multi 卡（weather 专属 WxCard 的天气图标缩略/温度行样式 = 视觉 polish，defer）。

### D6 · facet 导航按 768px 自适应：桌面侧栏，窄屏 compact rail（2026-08-22 addendum）

后续 [ADR-0077](./0077-prediction-facet-surface-registry-root-universe-and-union.md) / [ADR-0078](./0078-prediction-sports-esports-live-facet-surface.md) 已把同一 `FacetSidebar` 展示脊柱扩到 11 个 browse surfaces。实测当前壳在 375px viewport 仍保留 `w-[208px] shrink-0` 侧栏：主栏只剩 109px，卡片内容溢出，`main` 产生横向滚动；585px 时主栏 319px，586px 才到 320px。该问题是共享导航形态不响应 viewport，不是卡片、查询或计数模型问题。

以 `768px` 为唯一形态断点：

- `>=768px` 保留现有左侧 `FacetSidebar`，交互与布局不变。
- `<768px` 隐藏侧栏，在主内容上方渲染平台壳侧的 **Compact Facet Rail**。它与侧栏是同一组 URL 驱动的单选 facet 导航的两种 renderer，不新建分类学或选择状态。
- rail 默认依次展示 `All`、该 surface 现有壳侧 curated 清单中的前 4 个**顶层** facet、`More`。当前激活 facet 若不在默认首排，则插到 `More` 前；已在首排时不得重复。weather 的子项仍保留既有父子层级，不提升时由 `More` 承载。
- rail 自身可横向滚动，并在初次渲染或路由切换后把激活项带入可视区；不得把横向溢出传给页面或主内容。`More` 打开锚定菜单，剩余项保持既有顺序、分组/层级、图标与计数；选择仍走真实 URL，选择后关闭菜单，刷新和深链恢复同一激活态。
- 本决策覆盖共享脊柱上的全部 11 个 browse surfaces；不改变 facet 查询、计数读模型、卡片布局或领域分类学。回归至少覆盖 375px 原始缺陷视口与 767/768px 断点两侧。

官方 `polymarket.com` 的 375px 实况支持该形态：browse 面不渲染左侧栏，facet 顶部 rail 独立横向滚动；`More` 承载长尾项；深链到默认首排外的 facet（实测 `/weather/hurricanes`）时，激活项被提升到 `More` 前。这里镜像其**交互语义**，首排名册仍以 Sigla 已有 curated 清单为单一来源，避免复制一套会漂移的 mobile taxonomy。

**被否的替代**：

- **继续固定侧栏，仅给整页加横向滚动**：主栏仍低于卡片最小可用宽度，只把布局缺陷变成浏览负担。否。
- **窄屏直接隐藏 facet 导航**：修掉溢出但丢失核心浏览能力，也无法展示深链当前上下文。否。
- **全部 facet 平铺横向滚动**：长列表使 `More` 失去信息分层，且 weather/crypto 的层级与分组难以表达。否。
- **Sheet / 全屏筛选页**：适合复杂多选筛选；这里是一次点击即导航的轻量单选链接，层级过重。否。
- **按实时计数动态选首排**或另维护 mobile 名册：前者会跳序，后者复制策展真相源。否。

## 后果

- weather 面接入零新架构面：复用 crypto 已立的 BFF charter（ADR-0072）、facet-in-path 路由（ADR-0073）、path 消歧（ADR-0073 §B）。
- crypto 管道被抽脊柱 = 触碰已 ship 代码（blast radius）——由 crypto 现有 e2e（票 08/13）兜回归。抽取须保 crypto 行为逐字不变（含 `selectLiveMarkets` collapse / 类型 pill）。
- 脊柱参数化后，未来若真出第三个 facet 面可直接复用；但已知 facet 面仅 crypto+weather，故脊柱按这两实例定形即可，不为假想第三家过度参数化（YAGNI）。
- **recon 已坐实（[findings/01]）**：6-tag 并集 = All 228；大桶真实 tag id 钉死；`Global` = 余项桶；All 口径 = 并集（非单 weather-root）。**剩余 impl 收口小项**（非 blocking）：小桶（earthquakes/tornadoes/hurricanes/volcanoes）精确谓词 + volcanoes tag id——对着并集事件 `tags[]` 采样收口，质量闸 = 内部自洽非逐字节对官网。
- facet 导航新增一条共享的响应式展示契约；实现应收敛在壳侧公共脊柱，而不是让 11 个 surface 各自判断 viewport。桌面行为不动，窄屏新增 rail/menu 的键盘、焦点与滚动可见性责任。
