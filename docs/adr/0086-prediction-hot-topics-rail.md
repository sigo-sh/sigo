---
status: accepted
date: 2026-08-03
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# prediction Trending 的 Hot topics 栏——热度口径与候选集

## Status

accepted（2026-08-02，grilling 定案）。**全部 D 条已落地**：票 01 一级分类级 + 票 02 的 D2 facet 档候选与 D4 落点唯一化。承 [ADR-0065](./0065-prediction-polymarket-context-integration.md)（Polymarket context 总纲）、[ADR-0077](./0077-prediction-facet-surface-registry-root-universe-and-union.md)（`PREDICTION_SURFACE_REGISTRY` 数据驱动注册表）、[ADR-0085](./0085-prediction-browse-wire-format-and-trending-into-bff.md)（Trending 收进 BFF + 浏览线格式）。

判官 = [docs.polymarket.com](https://docs.polymarket.com)（Polymarket 例外，ADR-0065）+ 下面每条附的实测。**本 ADR 的多数结论来自官网实测而非文档——Hot topics 是产品功能，官方文档一个字都没写。**

设计稿：`docs/design-system/mockups/Sigla/pc/prediction-surfaces.jsx` 的 `HotTopics`（commit `c0306778`）。**稿是视觉权威，不是逻辑权威**（[ADR-0061](./0061-mockup-restoration-contract-tokens-over-pixels.md)）——本 ADR 存在的理由正是：稿的**逻辑**部分（按量排、带件数）既非官网行为、其数字口径我们也复现不出来。

## 背景

### 一、官网的 Hot topics 不按量排

homepage SSR flight payload 原文（2026-08-02 实测，`hotTopics` 键）：

```
1  Iran    $22,406,342   /predictions/iran
2  Israel  $12,211,053   /predictions/israel
3  UFC     $45,410       /predictions/ufc      ← 排第 3，比第 4 少 237 倍
4  Mouz    $10,796,923   /predictions/mouz
5  Porto   $175,906      /predictions/porto
```

排序键是他们私有的热度信号，**金额只是顺带展示的数**。稿里的 `sort((a, b) => b.vol - a.vol)` 是稿自己发明的第三种做法。

### 二、那个金额用公开数据复现不出来

```
tag_slug=iran 全量翻页（gamma /events，2026-08-02）
  closed=false  n=104  Σ volume24hr = $13.66M
  closed=true   n=648  Σ volume24hr = $ 0.13M
  合计 ≈ $13.8M     官网写 $22.4M —— 差 $8.6M 无处可寻
```

⇒ 官网算的是自家交易库口径。**任何「照官网数字对齐」的验收标准都不可能通过**，别设。

### 三、官网的 topic 不是 tag，是异构实体

`tag_slug=mouz` / `tag_slug=porto` 在 gamma `/events` 返 **0 条**——Mouz 是 CS2 战队、Porto 是球队，走 `/teams`。官网这栏里 tag 与 team 混排，落点是 `/predictions/<slug>` 这种**每实体一张独立页**。Sigla 没有这类页：我们只有 11 个 category 面 + `PREDICTION_SURFACE_REGISTRY` 里的 facet 档 + crypto/weather bespoke 档。

官网 payload 每行只有 `{title, volume, url}` 三个字段——**没有件数**（稿里的「9 markets」是稿的发明）；文案是「today」不是「24h」；火苗官网五行全有，稿里只给前三；标题 `Hot topics ›` 自己是链接，去 `/predictions?_sort=volume`（Sigla 无对应页）。

### 四、裸 tag 聚合不可用（白名单是必需品，不是优化）

对 Trending 池（`order=volume24hr&active=true&closed=false&limit=100`，与 `fetchTrendingSurface` 同一发）按 tag slug 聚合 `volume24hr`，2026-08-02 实测：

```
池 n=100 · 池内 24h = $48.9M · distinct tags = 156
  sports 24.42M(39)  games 22.89M(33)  esports 19.88M(12)  geopolitics 13.48M(23)
  iran 12.92M(19)  politics 12.87M(30)  league-of-legends 12.79M(7)  israel 7.34M(5)
  ...  hide-from-new 3.26M(15)   recurring 2.96M(15)   hit-price 2.68M(7)
```

`games` / `hide-from-new` / `recurring` / `hit-price` 都是**运营 tag**，且量排在很前面。

### 五、🔴 同名 ≠ 同集

裸 `sports` tag 在池内是 **$24.42M · 39 件**；而 `/prediction/sports` 那个面按它自己的成员规则（union 的 14 个 league slug）在同一池内只有 **$1.51M · 11 件**。差 16 倍。**行上印的数必须按落地页的成员规则算**，否则用户点进去看到的东西与刚才那行对不上——这与 [ADR-0075](./0075-prediction-facet-surface-generic-spine-weather.md) 「计数撞对≠成员对」是同一类坑。

## 决策

### D1 · 排序键 = 池内 `volume24hr` 求和，**不仿官网热度**

官网那套复现不了（背景二），仿不像只会得到「排序键与展示数不同源」的两头不讨好。**排序键与行上印的数是同一个量** ⇒ 用户能自证、我们能单测。

代价明确写在这里：**与官网同名不同序**，并排对比会不一样，这是接受的。

### D2 · 候选集 = 「有落点的 slug」全参赛，混合两层粒度

- 分类级：11 个 `PREDICTION_CATEGORY_KEYS`。
- facet 级：`PREDICTION_SURFACE_REGISTRY` 各面的档 slug + crypto 资产档 + weather 档。
- **判据统一成「有页可落」**——不再人工二次策展（人工白名单会随 registry 漂移，且没有机器闸能发现漂移）。
- **缺展示 label 的 slug 不参赛**：不出 `israel-x-iran` 这种裸串。实测 registry 全部 slug 在壳的 `surfaceFacetCopy.ts` 里都有文案 ⇒ 这条今天的代价为零，是防将来 registry 加 slug 时露出裸串（执行位置见 D9 那条 parity 闸）。
- crypto 只取**资产档**（`bitcoin`/`ethereum`/…）：cadence（`5M`/`daily`/…）是窗口不是话题，且 `daily`/`weekly`/`monthly` 与 finance 的档撞名。weather 取侧栏全档，**父档 `Temperature` 与余项档 `Global` 一并参赛不特判**——判据统一成「有页可落」，特判就是又一份人工名单。

**为什么不只取分类级**：上方导航条本来就摆着这 11 个入口，11 选 6 天天差不多——那栏会退化成「把导航条重排一遍」。**为什么不只取 facet 级**：实测今天前六里有四个是中东同一件事（`iran` / `israel` / `israel-x-iran` / `middle-east`），会变成同义词堆。

### D3 · 成员规则 = 落地页自己的规则，**不认裸同名 tag**

分类级候选按该面的 `SurfaceSpec` 判成员：`union` 取子 tag 并集、`root-universe` 取父宇宙（ADR-0077 D1）。crypto/weather 走各自 bespoke 分类学。

理由 = 背景五。这条是本 ADR 里最容易被「顺手写成 `tags.includes(key)`」毁掉的一条。

### D4 · 落点唯一化：URL 去重 + 多面共有 slug 按 registry 顺序定归属

- **同一落点 URL 只出一行**，保留量高的那条（`projectHotTopics` 的输出契约，对任何喂进来的 catalog 成立）。
- **落点归一化**（实现期订正两轮）：`iran` 既是一级 category、又是 geopolitics 的子档，但两者的 URL 其实**不同**（`/prediction/iran` vs `/prediction/geopolitics/iran`）⇒ 纯 URL 去重碰不到一起，会并排出现两行都叫 Iran。定案：**档 slug 若本身就是一级分类 key，该档整个不参赛**——那个 URL 已经有一个候选，且它带的是**那张页自己的成员规则**。
  🔴 **刻意不是「把落点改写成分类页、再按量去重留高的」**（初版实现，code review 抓出）：那样留下的可能是 `geopolitics ∩ iran` 算出来的数，而 `/prediction/iran` 是 union 面、**刻意不并父 `iran` tag**（ADR-0077 D1 的 recon：父只是子档之一，单查父漏近一半）⇒ 行上印的数点进去看不到，正是背景五「同名 ≠ 同集」，也直接违反 D3。**落点一旦归一，成员规则必须跟着归一**；归一后它与分类级那条逐字相同，于是正解是不生成它。今天全仓只有 `iran` 一个这样的 slug。
- 9 个 slug 同属两个面（实测）：`prediction-markets`(tech/finance) · `courts`(culture/politics) · `china`/`venezuela`/`turkey`(politics/geopolitics) · `fed-rates`/`treasuries`(finance/economics) · `lebanon`/`oil`(geopolitics/iran)。**按 registry key 的固定迭代序取首个命中面**（∴ `fed-rates` → **finance**），并在 domain 单测里把这 9 条钉死。扩到 crypto 资产档后还有第 10 条 `microstrategy`(tech/crypto)——迭代序 = registry 九面 → crypto → weather，故归 tech。
- 🔴 **刻意不用「取池内量最大的那个面」**：那会让同一个 topic 的**链接天天变**（今天 `/prediction/economics/fed-rates`、明天 `/prediction/finance/fed-rates`）。确定性 > 局部最优。

### D5 · 全序排序，top 6，剔零

排序键 `volume24hr` 降序 → 件数降序 → slug 字典序。**必须是全序**：并列若无兜底，同分两行会在两次响应之间换位（视觉上就是无故跳动）。`volume === 0` 或件数 0 的候选剔除。top 6 照稿。

### D6 · 派生落在 domain 纯函数，由 server 随 `/api/prediction/trending` 同一响应下发

- `projectHotTopics(events, catalog)` = React-free domain 纯函数（分类学是领域知识，不是壳的）。
- **server 顺手算**：`/api/prediction/trending` 本来就已经在服务端拿着这 100 条（ADR-0085 D3）⇒ 零新请求、零新上游发数、直接吃现成 60s 边缘缓存、口径只有一处。
- 线格式加 `hotTopics: [{ kind, surface, facet?, volume24hr: string, eventCount: number }]`；**金额走 string**、域内 `safeBN` 转 BigNumber（金融算术硬规则）。label / icon / 顺序等展示策展仍归壳（ADR-0049）。
- ⚠️ 加字段要过 `EventWireGate` 那类闸的同款要求：新 DTO 字段必须被逐个映射，别只加类型声明。

**刻意不做全库聚合**：让每个候选按落地页成员规则拉全量，数字才能与落地页完全对齐——但那是十几个面 × 各自窄查询的一大堆上游发数（ADR-0084 那套），为一栏侧栏不值。

### D7 · 展示：件数保留、火苗前三、徽标写 `24h`、标题不可点

- **件数保留**（照稿，官网没有），文案用 `markets`：壳内既有文案（搜索那行 `N markets matching`）已经把 event 叫 markets，官网首页文案也如此。术语消歧写进 `CONTEXT.md`（§HotTopic）。
- 火苗前三照稿（官网是全行）。
- 右上角徽标写 **`24h`**，不写官网的 `today`——我们真算的是 `volume24hr`，**文案不能自称一个我们没算的口径**。
- 标题 `Hot topics` **不可点**：官网它链去 `/predictions?_sort=volume`，Sigla 没有这张 explore 页，给个假入口更糟。

### D8 · 出现条件与布局

- **仅 Trending 默认态且非搜索态**——与 headline banner 完全同条件。两者同吃一份 query ⇒ **同帧到达**，不存在「banner 有、rail 空」的中间态，天然不抖（[ADR-0065](./0065-prediction-polymarket-context-integration.md) A-15 那条布局稳定性教训）。
- **≥lg 照稿 `1fr + 300px` 并排；lg 以下整栏不渲**。它是导航捷径而非主体内容，窄屏上方已有分类条；堆叠会把网格推到第二屏。
- `hotTopics` 为空 ⇒ **整栏不渲、banner 满宽**。同帧决定、一次性布局，不产生二段跳。
- **两格等高**（稿 `alignItems: stretch`）：谁高谁定行高，另一格拉齐。🔴 实现上 stretch 只拉到 banner 外层那个 `<Link>`，**卡是它的子元素、不会自动跟着长** ⇒ `h-full` 要一路传到 `HeadlineBanner` 根，两处缺一就退回「卡停在自己内容高、底下留白」（初版即此，2026-08-03 修）。banner 右列多出的高度给**图区吃满**（`flex-1`，210px 降为下限）——稿那截空间由页脚行 `Ends … · Sigla` 占住，我们没做那行，钉死高度就是一块死白。

### D9 · 闸

- **domain 单测**：排序全序（含并列兜底）· URL 去重 · D4 那 9 条归属 · 剔零 · 落点 URL 构造。
- **server 路由形状测**：`hotTopics` 字段在线格式里的形状与金额 string 化。
- **e2e 等高闸**：量 `prediction-headline` 与 `prediction-hot-topics` 的**实际渲染高度**并断言相等。🔴 判据必须是高度本身、不能是「`h-full` class 在不在」——后者只是把实现重述一遍，恒绿。两块在同一次 `evaluate` 里量（图表异步落地会改高度，分两次测可能落在不同帧 ⇒ 假红）。
- **e2e**：Trending 出栏 + 点第 N 行落到该行文案对应的面。🔴 **挑哪一行是判据**——不能挑「行文案与落点 slug 同名」的那种（如 Crypto→`/prediction/crypto`），否则归属映射整个写错也照样绿；要挑 label 与 slug 不同名、**且**落点在父面下的那种。实现取的样本是 **`LoL`→`/prediction/esports/league-of-legends`**（两个判据同时满足）。⚠️ 本条初稿举的例子是 `Fed & Rates`→`/prediction/economics/fed-rates`，与 D4 自己的定序规则矛盾（`fed-rates` 的首个命中面是 finance）——**规则为准，例子作废**。
- **壳侧 parity 单测**：每个候选 slug 都必须有展示文案。🔴 **「缺 label 不参赛」只能是这道 CI 闸**：候选目录与 top-6 截断跑在服务端 domain（React-free、零 Lingui），label 字典吃 Lingui 只存在于壳 ⇒ 服务端物理上读不到「这个 slug 有没有文案」；在 domain 抄一份名册就是 D2 明禁的人工白名单，且那份名册漂了没有红灯。壳渲染时另有一道 no-op 兜底（查不到文案的行剔出榜，不回落 slug）。

## 后果

- **行上的数与落地页的数不一样**（池内 24h vs 该面全量），这是 D6 用「零新请求」换来的代价。D3 保证了「同一成员规则」，**没有**保证「同一宇宙」。
- **长尾热点上不了榜**：候选受「有落点」约束（D2），官网那种 Mouz / Porto 级别的实体在 Sigla 永远不会出现在这栏——除非将来真做通用 tag 落地页（那是另一条 ADR）。
- **头条图区高度随榜单行数变**：等高（D8）+ 图吃满右列 ⇒ rail 少一行，banner 里那张概率图就矮一截。改 rail 的行数上限 / 行高 = 顺带改了 headline 图。这是「等高」换来的耦合，不是 bug。
- **榜单构成随 registry 变动**：往 `PREDICTION_SURFACE_REGISTRY` 加档 = 同时改了 Hot topics 的候选集。加档时要意识到这层耦合。
- **实测榜与设计稿差很远**：2026-08-02 真数据下前六是 esports / iran / league-of-legends / geopolitics / politics / israel，而稿的截图是 Crypto 打头。稿是视觉权威，内容以真数据为准。

## 范围外

- **`TopicChips`（稿里那排 All / New / Closing soon / Crypto…）不做**。判据是 mockup diff（「按最新设计稿调整 X」的范围 = 稿那次 commit 的 diff，不是 app 与稿的全部差异）：`c0306778` 只新增了 `HotTopics` + 双列栅格，chips 是更早就在稿里、从没落地的老物件。做它 = 给 Trending 加一整个过滤维度，另开票。
- 通用 `/prediction/topic/<tagSlug>` 落地页（官网 `/predictions/<slug>` 的对应物）。
- mobile 壳。
