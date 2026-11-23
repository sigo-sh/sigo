---
status: accepted
date: 2026-08-03
supersedes: []
amends:
  - 0085-prediction-browse-wire-format-and-trending-into-bff
superseded_by: []
amended_by: []
codified_in: []
---

# prediction Trending 首屏口径——叠官方精选层 + 滤已结束赛事盘

## Status

accepted（2026-08-03，`.scratch/prediction-trending-ranking/` wayfinder map 6 票全闭 + PRD 定案）。**决策先行、实现随后**：票 07（迁 `/events/keyset`）已落地（`e1e322a1`），本 ADR 是票 08，其余三票（09 滤 `ended` + 补足翻页 / 10 叠精选层 / 11 头条改从精选层挑）在本 ADR 之后逐票落地。

🔴 **部分 supersede [ADR-0085](./0085-prediction-browse-wire-format-and-trending-into-bff.md) D3 的「纯搬运、不聚合、单发不重排」前提**——见下方「与 ADR-0085 D3 的正面辨析」。D3 把 Trending 收进 BFF 的**两条理由本身仍然成立**，被推翻的只是「服务端在里面什么都不做」这一条。

承 [ADR-0065](./0065-prediction-polymarket-context-integration.md)（Polymarket context 总纲）、[ADR-0072](./0072-prediction-read-aggregation-bff-crypto-surface.md)（`/api/*` 只读聚合 charter）、[ADR-0083](./0083-apps-server-standalone-hono-cross-origin-api.md)（`apps/server` 独立单元）、[ADR-0086](./0086-prediction-hot-topics-rail.md)（Hot topics 栏从同一批事件派生——本 ADR 改主池口径，D8 点名它的量口径）。

判官 = [docs.polymarket.com](https://docs.polymarket.com)（Polymarket 例外，ADR-0065）+ 下面每条附的实测。**Gamma 文档对 `/events` 的 26 个参数全部「No description provided」，keyset 的分页文档页今天仍 404 ⇒ 本 ADR 的协议事实一条都不是从文档读来的，全是 curl 实测。**

证据基础（取证日期均为 **2026-08-03**，四份 findings 在 `.scratch/prediction-trending-ranking/findings/`）：

| 文件 | 内容 |
|---|---|
| `01-official-home.md` | 官网首页抓包 + JS chunk 反解（agent-browser，匿名） |
| `02-gamma-knobs.md` | Gamma `/events` 排序 / 过滤能力边界，逐条标注「文档说的 / 实测得的 / 与文档不符」 |
| `03-pool-audit.md` | 现有 100 条池的量化体检（喂真实 domain 代码跑）+ 换 `order=` 键的对照组 |
| `04-featured-order-peek.md` | `order=featuredOrder` 那 20 条的逐条实地观察 + keyset 对照 |

## 背景

### 一、现状：首屏是一份过期报纸

`/prediction` 落地页首屏前四张卡是**当天已经打完**的 LoL / Dota 单场，价格全在 100¢ / 0¢；头条大横幅摆着一个四条腿全 100% 的事件。量化体检（findings/03，100 条池快照 `2026-08-03T13:11:32Z`）：

```
已定价死盘（主价 ≥99¢ 或 ≤1¢）  30/100
  前 10 名 5 条(50%) · 前 20 名 10 条(50%) · 前 30 名 13 条(43%)
  这 30 条吃掉池子 24h 量的 45.2%（池子合计 $31.47M）
game 卡 23 条 · 其中 9 条死盘 —— 🔬 这 9 条与 `ended === true` 的 9 条**双向一一对应**
头条横幅（`projectTrendingView` 取池序首个 binary/multi）本轮落在 rank 4，主价 **100.0¢**
```

这不是渲染 bug——口径本来就是原始 24h 量降序，卡面与上游逐条对得上。

### 二、🔴 立项直觉「官网排得更合理」是假的

用户与立项时的直觉是「照抄官网就行」。findings/01 把它整个推翻：

- **官网 base feed 与我们同族且逐位相同**：`GET gamma-api.polymarket.com/events/keyset?limit=20&closed=false&order=volume24hr&ascending=false&locale=zh`——同一个 `volume24hr` 降序。findings/04 实测 keyset 前 20 与我们 `/events` 前 20 **逐位相同**（`ks == ts` 为 True，交集 20/20）。
- **官网 API 层也完全不滤死盘**：那条 100¢ 的 `lol-ns-t1` 在官网**照样返回、照样渲染**，只是被顶到第 25 位。
- **差别全在我们缺的那一层**：官网在 base feed 之上盖了 `order=featuredOrder` 的**运营手排精选块（20 条）** + 体育/电竞 live pin。顶部轮播更是官网**一级 BFF 的纯运营编排**，抄不到。

∴ 「官网更合理」的原因不是排序算法更好，是**多了一层人工**。这一层恰好是 Gamma 上公开、匿名可直连的一发查询 ⇒ 可以借。

### 三、Gamma 的能力边界（实测，非文档）

写进 ADR 是为了免得下次重测——findings/02 逐条：

| 事实 | 实测判据 |
|---|---|
| 🔴 `active=true` 是**彻底的 no-op** | `active=true` / `active=false` / 完全不传，三者返回**逐字相同的头 20 条**；Gamma 对未知参数无条件静默吞掉（塞 800 个瞎编参数照样 200） |
| 🔴 `ascending` **默认升序** | `order=volume24hr` 不带 `ascending=false` 拿到的是成交量**最低**的一批（头 3 条 = 0.2 / 0.32 / 0.75）；文档零描述 |
| ✅ `order=` 是唯一有服务端白名单的维度 | 瞎编字段当场 `422 {"error":"order fields are not valid"}`；18 个真实字段全部「真排序且单调」；多字段真做二级排序 |
| 🔴 `ended` **只能排序、不能过滤** | `ended=true` 与 `ended=false` 返回同一个 `totalResults=15779` |
| 🔴 `live=` 能过滤但**标志卡住不复位** | `live=true` 的结果里混着两个月前的比赛 |
| 🔴 `end_date_min` 治不了「endDate 未来但已打完」 | `lol-ns-t1` 的 event `endDate` 是 16:30（未来），比赛 10:30 就打完了（`ended=true`，盘口 0.0005/0.9995） |
| `limit` 超 100 **静默截断**；`offset` 顶 2000 | 官网自己的 chunk 里也钉着 `GAMMA_PAGINATION_LIMIT = 100` |
| 无官方策展端点 | `/events/trending` 与 `/events/featured` 均不存在；唯一策展旋钮是 `featured=true`（50 条，零赛事盘）与 `order=featuredOrder` |
| 非浏览器 UA 会 403 | Python urllib 403，curl 默认 UA 200 —— 写实测脚本时注意 |

⇒ **判「打完」上游一个旋钮都拧不动，只能取回来自己裁。**

## 决策

### D1 · 叠官方编辑精选层，置顶 base feed

取数从一发变两发：

- **编辑精选层**：`order=featuredOrder&featured_order=true&ascending=true`，实测返 20 条。
- **成交量层**：`order=volume24hr&ascending=false&closed=false`（现有口径），**超量取**（D4）。

选它的实测理由（findings/04，那 20 条逐条看过）：

```
死盘 0/20        ← 对照我们前 20 的 10/20。首屏观感差距的全部来源就是这一条
featuredOrder 字段值 = 1,2,3,…,20 连续整数   ← 纯人工手排，不是任何可复现的算式
与我们现有 trending 100 重叠 12/20           ← 叠上去只新增 8 条
```

**零运营成本、零算法、零人力**：我们不建自己的编辑台，借对方的。

### D2 · 🔴 只滤 `ended === true`，**刻意不引入价格阈值**

判据取 event 层的 `ended`——上游给的**事实性状态**（比赛打完了），不是我们从价格推断的。

**为什么不按价格滤**（这条最容易被后人「优化」成 `≥99¢ 就滤」）：

- **价格是概率不是状态。** 一个当前 100% 的停火盘明天可能崩到 30%——那恰恰是最值得看的行情。阈值会误伤「高确信度但仍在交易」的招牌品类（实测这批里就有 `Israel x Iran ceasefire`、`What price will Bitcoin hit in August?`）。
- **`ended` 与 game 死盘双向一一对应、零误伤**：findings/03 实测 23 条 game 卡里 9 条死盘 = 全部 `ended === true` 的 9 条（rank 1,3,7,9,11,14,21,31,47），另一侧也成立（没有 `ended=true` 却不死的，也没有死了却 `ended=false` 的 game）。

⚠️ **这条规则只对赛事盘生效**：`ended` 只在赛事盘上有值（实测 100 条里 82 条为 `None`）⇒ 非赛事的极端价盘一律保留。**这是刻意的**，不是漏网。

⚠️ **event 层 `closed` 在这 100 条里恒为 `false`（100/100）**，别拿它当生命周期判据；`endDate` 同样不指示「打完」（见背景三）。

### D3 · 🔴 **不照抄官网的「压下去」**——展示形态不同，处置就不能照抄

官网选择把死盘挤到第 25 位而不是滤掉。我们不能抄，因为**两边的展示形态根本不同**：

| | 官网（匿名） | 我们 |
|---|---|---|
| 首屏渲多少张 | 36 张 + 「显示更多」注册墙 | **100 张** |
| 分页 | 有 | **全仓无任何分页 / Load-more UI** |

⇒ 官网压到第 25 位就够了（用户根本翻不到）；我们光压等于把死盘从第 4 位挪到第 25 位，**往下滚照样撞一脸**。

### D4 · 🔴 过滤按**语义**施加、不按**来源** ⇒ 两层都滤

`ended` 过滤统一施加于整池，不只是成交量层。

今天精选层死盘 0/20，**但那是快照**。只滤一层的话，哪天官方把一场打完的比赛留在精选里，我们会把它**捧到首屏**——比现状更糟（现状它至少还得靠成交量爬上来）。而 findings/04 已经证明精选层自己也不干净：#13「GPT-6 由…发布？」`endDate` 已过 **215 天**、#9 过 13.7h、#18 过 61.7h，仍挂在推荐位。

### D5 · 池仍 100 条，成交量层因此必须超量取

`TRENDING_LIMIT` 保持 100（改它 = 改产品，同 ADR-0085 D3 的原判断）。滤掉 `ended` 后不足 100 ⇒ 成交量层按 `after_cursor` 游标翻页补足。

- 补足的**上限要有界**（避免上游异常时无限翻页），界值按实测死盘比例（30%）定。
- 到达上限仍不足 100 时**如实少返**，不假装、不填充。
- ⚠️ `/events/keyset` 的 `next_cursor` **恒非空**（票 07 实测）⇒ 「翻到底」不是终止条件，必须自己钉上限。

### D6 · 响应体拆成两个数组，不是一个数组加标签

`GET /api/prediction/trending` 的返回体从 `{events, hotTopics}` 变为 `{featured, events, hotTopics}`：`featured` = 精选层（已滤 `ended`），`events` = 成交量层（已滤 `ended`、已对 `featured` 去重），网格顺序 = `featured` 在前。去重键用事件的稳定标识，**同一事件两层都有时保留精选层那条**（实测重叠 12/20）。

两个被拒绝的替代方案，理由写死在这里：

- **不用单数组 + 每行 `featured: boolean`**：那是把**层**降级成**标签**。两层的产生方式与不变量根本不同（一层是人工手排、一层是量降序），用一个布尔字段表达两个不同来源的集合，语义是错的。
- **不用单数组 + `featuredCount`**：那靠**顺序约定**，任何地方重排一次语义就静默错位——正是 D7 要避开的隐式耦合。

### D7 · 🔴 头条**显式**从精选层挑，且**不取量最大的那条**

头条选取写成一个**总函数**：

```
headline = first(featured, kind ∈ {binary, multi})
        ?? first(events,   kind ∈ {binary, multi})
```

第二段**不是「降级分支」而是函数在空输入上的定义**——`featured` 为空数组是正常输入（D8 的降级、或精选层被 D4 滤空），不是异常。

- **显式从精选层挑，而不是靠「拼接后池序首个」自然落到**：后者零代码改动很诱人，但会让头条规则**隐式耦合到 D6 的拼接顺序**，拼接一改头条静默变。
- **不采用「精选层里量最大的」**：那会落回 $1.34M 的 `Israel x Iran ceasefire`——**正是当前四条腿全 100% 那张**。实测显式取首条落在「Fed Decision in September?」（$1.07M，multi，5 腿，非死盘）。⇒ **官方的人工序在这一点上比按量挑更准。**
- 跳过 `updown` / `game`：横幅只有 binary / multi 两种正文变体，**两个分支都已实现** ⇒「必须多腿」不是要求。
- 头条仍从网格中剔除（同一市场不在页面上重复出现）。

### D8 · 降级分两层，落在取数层而非壳侧

- **成交量层取数失败 → 502**（整页无从渲染）。
- **精选层取数失败 → 仍返 200**，`featured` 为空数组 ⇒ 首页降级成今天的样子，而不是整页挂掉。

降级放在 BFF 而不是壳：这是可用性关切；**壳不该知道「服务端打了两发上游」**——那是 BFF 内部拓扑，泄漏到壳等于把它变成公开契约。

### D9 · Hot topics 的量用「**滤前**」的全量池算

榜从同一批事件派生（ADR-0086 D6）。热度是真实成交额，**不该被展示层过滤扭曲**——用户在别处看到的数与榜上的数得对得上。

⚠️ 实现时注意：滤完的数组就在手边，顺手喂进去就错了，且**这个错没有任何红灯**（数字只是小一点）。唯一测得出来的方式是让夹具里被滤掉的事件带上可观测的成交量，断言榜的量**包含**它。

### D10 · 删掉 `active=true` 死参数

实测该参数在这条查询里是彻底的 no-op（见背景三）。改这条查询时一并删。**不「顺手」改仓内别处的同款**——那是无关 dead code，只报告不动（最小变更硬规则）。

### D11 · 术语：`featured` 与 `headline` 都保留，各自改定义

- **`featured`** = Gamma 官方编辑精选的**那一批**（20 条）。**我们现在消费它了。**
- **`headline`** = 从精选层里挑出来上横幅的那**一条**。

两者仍是不同的东西（**一批 vs 一条**），只是不再「互不相干」。**代码标识符一个不改**（`HeadlineBanner` / `HeadlineChart` / `projectTrendingView.headline`）——blast radius 不值当，且新定义下 `headline` 这个词仍然准确。

🔴 但 `contexts/prediction/CONTEXT.md` 有两处**已被本 ADR 作废**，须跟着让它作废的那次改动一起改：`§headlineEvent` 里「**我们不声明、不消费** Gamma 的 `featured`」（直接反了，全条重写）、`§Trending 面` 里「返回体**只有** `events`」（D6 之后多了 `featured`）。

## 与 ADR-0085 D3 的正面辨析（**部分 supersede**）

ADR-0085 D3 把 Trending 收进 BFF 时，原文写的是「**口径一个字不改**……本决策是纯搬运 + 裁剪」，落地代码的 docblock（`fetchTrendingSurface.ts`，引证 D3）把它表述成「🔴 **它不聚合任何东西**——不翻页、不分桶、不算计数，就是一发上游 + 裁线格式」。

**本 ADR 把这条前提整个拆了**：D1 两发上游、D6 服务端拼接去重、D5 按游标翻页补足。三件事都是聚合。

**但 D3 之所以成立的那两条理由一条都没倒**——那两条回答的是「Trending 凭什么进 BFF」，与「进来之后做不做聚合」是两个问题：

1. **共享边缘缓存收敛的是并发用户数**（每浏览器每 30 秒 9.72 MB → 每 colo 每 TTL 一份）。**两发上游只让这条更强**：两发的 fan-out 同样被 TTL 收敛，而如果在壳里做，就是每个浏览器各打两发。
2. **线格式收口只有服务端做得到**（在客户端裁字节等于零收益，那 9.72 MB 已经过完网络了）。本 ADR 不动线格式，D6 只是多一个同形状的数组。

∴ supersede 的边界钉死为：**D3 的「服务端在里面什么都不做」作废；D3 的落点（Trending 归 BFF）与两条理由继续成立**。ADR-0085 的 D1 / D2 / D4（线格式裁剪、不许截行数、轮询 60s）与本 ADR 无关，全部不受影响。

⚠️ **边缘缓存 TTL 不动（60s）**，改 TTL 是性能票不在本 ADR。但要记账：从一发变两发，字节与 TTL 的关系变了（实测一发 100 条 = 9.00 MB，而上游只花 24ms —— **成本全在体积不在耗时**）。将来若要动，方向应是**给精选那发单独更长的 TTL**（人工手排、变化极慢；上游自己给的 `cache-control: public, max-age=300` 也在这个方向上——票 07 实测 keyset 响应头带它），而不是全局拉长。⚠️ **我们不跟上游那个 300s**：TTL 是我们对首页新鲜度的选择，不是上游替我们做的决定。

## 已知代价（必须写下来，否则将来只看到好处）

1. **首屏被 Polymarket 的运营口味决定。** 他们不维护时我们跟着陈旧——实测精选层里就有一条 `endDate` 已过 **215 天**的事件仍挂在推荐位（findings/04 #13）。
2. **精选层不是热门榜，是编辑推荐榜。** 那 20 条的 24h 量 min $5.7K / 中位 $68.5K / max $1.34M，**8 条低于 $50K**，合计 **$6.57M** 对比成交量池的 **$30.8M**（findings/04 同快照口径；findings/03 另一次快照的池内 24h 量是 $31.47M——两个数差在快照时刻，不必对齐，量级结论不变）。⇒ 「Trending」这个 tab 名与内容会有**语义偏移**，壳侧文案要不要跟着调留给实现票判断。
3. **官方手排只覆盖 22 条**（`featured=true` 共 50 条，但只有 22 条带 `featuredOrder` 值，其余 28 条只是被标 featured、无序）⇒ **精选层规模由对方决定，不能假设它恒为 20 条**。任何「精选层 = 20」的硬编码都是错的。

## 后果

- **首屏观感的改善全部来自借来的人工序，不来自我们的算法**——本 ADR 没有引入任何排序算法，这是它最该被记住的地方。将来若有人要在这里加权重 / 加衰减 / 加「热度分」，先回答：为什么不是继续用对方的人工序？
- **ADR-0086 的 Hot topics 榜输入跟着变**：榜从同一批事件派生，主池口径一改榜的输入就变。D9 已钉死「用滤前全量算」——**榜的排序 / 候选口径本身不在本 ADR 范围**，仍归 0086。
- **偏斜窗口双向兼容**（web 壳与 server 是分别部署的两个单元，ADR-0083）：新壳 + 旧 Worker 时 `featured` 字段缺失 → 客户端当空数组处理 → 头条从成交量层挑 = 今天的行为（照抄同目录既有的 `hotTopics ?? []` 模式）；旧壳 + 新 Worker 时旧壳只读 `events`，看到滤过 `ended` 的成交量层、少了精选那批，**降级但不崩**。⇒ 两个单元的发布顺序不构成发版约束。
- **明确不改**：壳侧 `hasMarkets` 以「头条为 null」当整页「无市场」的判据。有了 D7 的总函数后，头条只在「整池零个 binary/multi」时才为 null——**那是既有行为、本 ADR 不引入**。按最小变更硬规则：报告，不顺手改。
- **明确不做**：同系列刷屏的去重降权（实测 36 条落在「同系列 ≥2」的簇，但 D1 已让前 20 位全被精选层占、D2 又滤掉打完的那批 ⇒ 刷屏大概率自然消解。**先不做，落地后观察**）；分类 facet 面的排序与成员口径（独立体系，ADR-0077 / 0078 / 0084）。
- **未决 · 口径漂移监测**：官方的人工序会变（ADR-0086 那轮已经吃过「两周前的取证过期了」的亏）。要不要留一条可复跑的取证脚本，findings 里有 curl 模板，**本 ADR 不定**。
- **未决 · 仓库级迁 `/events/keyset`**：`/events` 挂 `deprecation: true` + `sunset: 2026-05-01`（**已过期四个月**仍在服务），十几处调用全在用它。票 07 只迁了 Trending 这一条查询，**其余远超本 ADR 范围，另立一票**。
- **未决 · Gamma `locale=`**：实测 `locale=zh` **真返回翻译过的标题**（`LoL ：农心红军vs T1 （ BO3 ）`），而我们全仓 Gamma 调用**一个都没带** ⇒ 中文用户看到的盘口标题一律英文。独立产品缺口，影响全仓十几处调用与所有 prediction 面，另立一票。
