---
status: accepted
date: 2026-07-25
supersedes: []
amends:
  - 0072-prediction-read-aggregation-bff-crypto-surface
  - 0075-prediction-facet-surface-generic-spine-weather
superseded_by: []
amended_by: []
codified_in: []
---

# prediction facet 面：服务端窄查询 + 两路 AND 计数公式 + `events`/`counts` 端点拆分 + 缓存分层

## Status

accepted（2026-07-25，`.scratch/prediction-perf/` 票 01 spike 定案）。**crypto 面 D1~D5 已落地**（票 02~05，各 D 下附实现期订正）；**weather 走 D6 变体已落地**（票 07：取数折成一发 `tag_id` OR，计数**实测拒绝**服务端化）；**sports / esports 走 D7 变体已落地**（票 08：网格按 facet 一发直查 + tag 档裸 `totalResults` + `Live` 档独立 `live=true` 候选集，并拆 `events`/`counts` 两端点）；**其余 7 个 registry 面走 D8 泛化，两批均已落地**（票 09：union 三面 tech/culture/iran；票 10：root-universe 四面 politics/finance/economics/geopolitics，并**退役 `full-scan` 取数策略**——`FacetSurfaceSource` 降为单形态、`isNarrowSurface` 分派谓词消失）。形态判据见「后果」段的三支表。

**本 ADR 只管「查询形状」（打几发、打什么查询）。「载荷形状」（一发回多少字节、从哪儿回）是另一根轴，见 [ADR-0085](./0085-prediction-browse-wire-format-and-trending-into-bff.md)**——线格式裁到 mapper 实读字段（实测 tech 面 20 行 1.44 MB → 151 KB，9.5×）+ Trending 收进 BFF。两根轴的降幅相乘。

**部分 supersede [ADR-0072](./0072-prediction-read-aggregation-bff-crypto-surface.md)**：
- **背景「三痛点」中的第 2、3 条被实测证伪**——「单次不能 AND 两个 tag（重复 `tag_slug` = OR 并集）」与「无全库 count 端点」。前者双重错（既不能 AND 也不是 OR，见 D2）、后者错（`/events/pagination` 有真 `totalResults`）。**第 1 条（`/events` 单次硬顶 100）继续成立且被强化**——`/events/keyset` 同样顶 100。
- **D4 的「边缘缓存是本 charter 扩张的决定性理由」被实测证伪**：生产 `api.sigla.pro/api/prediction/*` **从来没有过 `cf-cache-status`**（同 apex 域静态资源对照组有 `HIT`）⇒ 那条边缘缓存**一天都没生效过**。本 ADR 的 D5 把它真正建起来。
- **D1（数据核在内核、worker 只做 I/O 壳）、D2（一次返回 counts+grid 的契约形状）的 charter 判断继续成立**——D2 的**端点形状**被本 ADR 的 D4 拆开，但「服务端吸收上游别扭形状」这个 charter 本身不变，反而被强化。

**部分 supersede [ADR-0075](./0075-prediction-facet-surface-generic-spine-weather.md)**：
- **D1 脊柱的取数机制**从「服务端翻页拉全 root tag 工作集 → 本地分桶计数」换成「按目标 facet 窄查询 + 服务端计数公式」。**脊柱这个抽象本身、以及「差异件当插件」的分派判据继续成立**，换的是脊柱内部那一段 I/O。
- **D2 的 N-tag 并集机制**可从「发 N 个请求再本地去重」收成「一发请求 `tag_id=a&tag_id=b&…`」（重复 `tag_id` 实测就是 OR，见 D2）。**并集这个语义不变**，换的是拿它的手段。泛化到其余各面尚未实测（见「后果」的 U5）。

**继续成立、本 ADR 不动**：[ADR-0074](./0074-prediction-crypto-live-window-counting-model.md) 的 live 窗口口径（`end_date_min=now` + 滚动系列按 endDate collapse，count/grid 同源自洽）——本 ADR 只换取数路径，`selectLiveMarkets` 一行不动，且窄查询回来的行**仍必须过它**（窄查询回的 20 行里只有前 7 行是 live，其余是未来预建窗口）。[ADR-0077](./0077-prediction-facet-surface-registry-root-universe-and-union.md) 的 Surface Registry、[ADR-0083](./0083-apps-server-standalone-hono-cross-origin-api.md) 的 `apps/server` 形态与 `/server` 门，均不变。

判官 = [docs.polymarket.com](https://docs.polymarket.com)（Polymarket 例外，ADR-0065）+ [Cloudflare Workers 文档](https://developers.cloudflare.com/workers/) + 本仓 curl 实测（[`FINDINGS.md`](../../.scratch/prediction-perf/FINDINGS.md) 535 行 · [`FINDINGS-U1.md`](../../.scratch/prediction-perf/FINDINGS-U1.md)）。

## 背景

### 它不只是慢，它已经在出错

`GET /api/prediction/crypto?facet=5M` 生产实测 **2.97 / 5.85 / 6.73 / 7.38s**。但 spike 挖出更要紧的事：**同一时刻对拍，生产路径漏掉了 xrp / bnb 当前的 5M 窗口**，`selectLiveMarkets` 的 collapse 于是退而取次早的一条 ⇒ 网格显示**还没开盘的下一个窗口**（13:20 而不是当前的 13:15）。

「5M 档两边都是 7 条、成员却不同」——**计数撞对 ≠ 成员对**，本仓的老陷阱当场复现。Ground truth（`/events/keyset` 全量爬 3462 event）live 全集 = **403**，生产路径只看到 **259**。

两条独立成因：

1. **2000 行硬顶截断**：`MAX_PAGES × GAMMA_PAGE_SIZE = 2000`，而 `totalResults(tag_slug=crypto)` 实测 3448–3471 ⇒ **≥42% 的工作集从来没被看到**。`fetchFacetSurface.ts:137` 那句 `console.warn` 每一发请求都在响。
2. **排序键不稳**：`order=volume24hr&ascending=false`，而滚动窗口的 `volume24hr` 大量为 `null`。offset 分页在并列键上不稳定 ⇒ **2000 行里 95 行是重复的**，对应约 95 个 event 从未被翻到。

∴ 这不是一次纯性能优化。**正确性是主诉，性能是副产品。**

### 结构性根因：一次全量拉取供养两个用途

一次请求要产出网格卡片 + 侧栏全档计数。今天的做法是拉全集（实测 **18.4 MB / 49.1s / 20 次上游请求**）→ 本地分桶算计数 → 最后只切 20 条当网格。

**网格根本不需要全集，只有计数需要。** 两个用途被绑死在同一次全量拉取上，于是为了算计数把卡片也拖慢——并且被 2000 行硬顶连累出上面的正确性 bug。

### 两层缓存都是死的

- **上游缓存被打穿**：`end_date_min: now.toISOString()` 是毫秒精度 ⇒ 每发请求 URL 都不同 ⇒ Gamma 自己的 `max-age=300` CDN 缓存 100% MISS。
- **自家边缘缓存根本没开**：见 Status 里对 ADR-0072 D4 的证伪。

### 上游能力盘点（全部实测，全部无官方文档）

| 能力 | 实况 |
|---|---|
| `tag_slug` × `tag_id` | **是 AND**（`tag_slug=daily&tag_id=21` → 22 = 真值） |
| 重复 `tag_id` | **是 OR**（`daily&tag_id=21&tag_id=102127` = 67 = 22+59−14，精确命中 OR 预测值） |
| 重复 `tag_slug` | **既不是 OR 也不是 AND —— 只有一个值生效**，多传的被静默吞掉（换序结果不变，观测为取字典序靠前者） |
| `exclude_tag_id` | 可重复传，逐个生效 |
| `/events/pagination` | 返 `{data, pagination:{hasMore, totalResults}}`，`totalResults` 是真全库计数 |
| `/events` offset 端点 | `deprecation: true` + `sunset: Fri, 01 May 2026`（**已过期 3 个月**）+ `warning: 299 - "use /events/keyset"`；`offset=2000` OK / **`2001` → 422** |

⇒ **服务端最多两路 AND**：一路给 `tag_slug`，一路给整个 `tag_id` 集合（集合内部 OR）。这个上限直接决定了 D2 的形状。

## 决策

### D1 · 网格取数从「拉全集再过滤」改为「按目标 facet 窄查询」

```
GET /events?tag_slug=<facet>&tag_id=21          ← crypto 那一路服务端 AND，不可省
           &order=<见下：滚动档 endDate 升序 / 其余 volume24hr 降序>
           &active=true&closed=false&end_date_min=<量化到 60s>&limit=20
```

1 次请求 / **~130 KB** / TTFB 1.0–3.4s（今天 18.4 MB / 49.1s / 20 请求）。

> **⚠️ 查询形状修订（2026-07-25，票 02 实现期实测——本 D1 初稿的形状会引入新 bug）**：
> 1. **`tag_id=21` 不可省**。初稿只写 `tag_slug=<facet>`：实测 `tag_slug=daily` 回的 20 行里 **8 行是 SPX / XAUUSD / TSLA / NVDA / PLTR** ⇒ crypto 网格会长出非 crypto 卡。这正是 D2 那条污染在**网格侧**的同一个洞。
> 2. **`order` 分两档，不是一律 `endDate`**。`endDate&ascending=true` **只对滚动档成立**——`tag_slug=bitcoin&order=endDate` 的前 20 行**全是 5M/15M 窗口**，collapse 后只剩 3 张卡；`all` 同理。⇒ 滚动档 `endDate` 升序；**其余档 + `all` 保留 `volume24hr` 降序**（实测 null 排最后，故前 N 行就是真 top-N；背景成因 2 的「排序键不稳」只发生在滚动档上）。
> 3. **`type` 维不能只在本地过滤**。初稿以为「窄结果上照常生效」：实测 = 「先取 top-20 再筛 type」，`type=up-or-down` 时 top-20 里只有 2 条 ⇒ 网格从 20 张塌成 2 张。⇒ 选了 type 时 **type 占服务端 AND 那一路** + `exclude_tag_id` 排掉四个滚动 tag（宇宙塌成 14–47，一页取全）+ 滚动窗口另路取、合并去重。
> 4. **`exclude_tag_id` 是重复传参，不是逗号分隔**：`exclude_tag_id=102892,102467,…` 返 **422 `invalid integer`**。

- **滚动档 `order` 从 `volume24hr` 换成 `endDate&ascending=true`** —— 这既是提速也是**修 bug**：`volume24hr` 在滚动窗口上大量为 `null`，是不稳定排序键（背景成因 2）。换 `endDate` 后 live 集全部落在最前面（四个滚动档实测最深 live 行号 = 6/6/8/6）。
  ⚠️ **「live 一定落在前 20 行」是观测不是协议保证** ⇒ 必须配运行时截断守卫。
  ⚠️ **与 D5 的 L0 量化耦合**：`end_date_min` 往回取整到 60s 网格，最多带回 59s 的已结束窗口，它们**占滚动档 20 行的取数配额** ⇒ 上 L0 时必须同时上调取行数。
- **`selectLiveMarkets` 一行不动，且不可省**：窄查询只把工作集从 3471 缩到 20，剔僵尸 + 滚动 collapse 是领域语义（ADR-0074），不是性能手段。
- **翻页从 offset 换 `/events/keyset`**（cursor 参数是 `after_cursor`）：offset 端点已 sunset 且 `>2000` 直接 422，而 `bitcoin`(490 行) / `pre-market`(161 行) 都超单页 100 顶。

**被否的替代**：调大 `MAX_PAGES`。上游 `offset>2000` 返 422，**物理不可行**——今天那个 2000 行硬顶不是我们选的保守值，是上游天花板。

### D2 · 侧栏计数改服务端公式，按 `type` 分两条路径

**type = all**（非滚动宇宙 373，拉不动）——17 档各一发 `/events/pagination`，全并行：

```
live_count(F) = totalResults( tag_slug=<F> & tag_id=21
                              & exclude_tag_id=[5M,15M,1H,4h 四个 id]
                              & active=true & closed=false
                              & end_date_min=<now> & limit=1 )
              + |{ 带 tag F 的 live 滚动窗口 }|     ← D1 画网格时白拿，零额外请求
```

**17/17 逐档精确命中**，对着 3462-event 全量爬校验。

**type = 具体值**（宇宙塌成 14–47 条）——**一发请求**拉全 + 本地分桶：

```
GET /events?tag_slug=<type>&tag_id=21&exclude_tag_id=[四滚动]&…&limit=100
```

**为什么必须分两条路径**：服务端只有两路 AND（见背景），`facet ∩ crypto ∩ type` 是三路，加不进去。但选了 type 之后整个宇宙只剩 14–47 条（up-or-down 14 / multi-strikes 28 / neg-risk 28 / hit-price 47），一发请求拉全就够——**这条路径比 type=all 的 17 请求还便宜**。

⇒ **`type` pill 联动语义原样保住，UI 不用改**。这是本决策最反直觉的地方：AND 能力不足没有逼我们降级语义，反而落到一个更便宜的实现上。

**被否的替代**：放弃 type 联动（改变现有 UI 语义）；type 维退回本地全量计算（那正是要消灭的东西）。

**同时被这个公式消灭的**：「滚动档 vs 静态档」这个分类学分支——它被 `exclude_tag_id` **推到服务端**了。计数不再按档分支。

> **⚠️ 实现期订正三处（2026-07-25，票 03 落地）**：
> 1. **`isRollingCadence` 没能从计数路径上彻底消失**，上一句原文「只留在 `selectLiveMarkets` 的 collapse 里」是错的。左项那半确实推到服务端了，但**右项必须认出「工作集里哪些成员是被左项排除的」** ⇒ `combineCryptoFacetCounts` 仍以它为谓词。差别在语义：它不再是「计数按档分支」，而是「左项排除集的镜像」——少了它就会把非滚动事件**重复计数**。
> 2. **type=具体值那条不是「一发请求 `limit=100`」，是 `/events/keyset` 游标翻到底**。「宇宙 14~47 一页装得下」是观测不是契约，而这条路径是那 12 档计数的**唯一**来源——单页取法一旦不够就静默少算，正是本 ADR 要消灭的失败模式。实测 keyset **认** `tag_id` / `exclude_tag_id`（14 行 = pagination 说的 14，零泄漏）且 `order` 参可用；撞页数上限即**抛**，不返残缺集。
> 3. **17 发计数不是「全并行」，是并发上限 6**（与网格取数同时在跑，非瀑布）。实测对拍：22 发全放 = 墙钟 6.5s / 单发 p50 2770ms / 最慢 6448ms；计数并发 6 = 墙钟 **5.0s** / p50 **1114ms** / 最慢 **2346ms**。**限并发反而更快**——瓶颈不是 Gamma 配额（500 req/10s，我们 22 发），是自己把链路挤爆（不限并发时实测连 `limit=1` 那种小请求都能超 25s）。同批把读聚合路径的上游超时从 `gammaClient` 默认 10s 放宽到 25s（只这条路径，别让详情页也等）。

> **⚠️ 泛化形态修订（2026-07-25，票 06 实测）**：上面这条公式是 **crypto 专属的最复杂形态**，不是各面通用模板。实现时必须**按 registry 的 root-universe / union 形态分三支**（ADR-0077 D1 就是判据），别写成「换个 root id + 换组 exclude id」：
> - **union 面**（tech/culture/iran/sports/esports/weather）：`tag_id` AND 是恒真 no-op、`exclude_tag_id` 段不存在 ⇒ **裸 `totalResults(tag_slug=<桶>)`**。`All` 走一发重复 `tag_id` 的 OR。
> - **root-universe 面**（politics/finance/economics/geopolitics）：保留 `tag_id=<父>` AND（污染实测 1.01×–2.80×），无 `exclude_tag_id`、无右项。
> - **crypto**：唯一需要完整形态（AND + exclude + 右项 + `active`/`end_date_min`）。
>
> ⚠️ `economics` 这个 registry key **不等于**父 gamma tag `economy`（id 100328）——常量表按**父 tag slug** 取 id，别用 registry key。

🔴 **本决策先前有过一版错的**：曾拍「滚动档走窄查询长度、静态档可用裸 `totalResults`」。实测推翻——`daily`/`weekly`/`monthly` 是**跨垂类** Gamma tag，`tag_slug=daily` 回 74 条其中 **52 条根本没有 `crypto` tag**（TSLA/NVDA/META/RUT），真值 22；weekly 98→63、monthly 66→11，污染 **1.6×–6.0×**。`tag_id=21` 那一路 AND 正是为了这个而存在，不是可选的优化。

### D3 · 真打上游的契约测试（对本仓「测试不打真网」惯例的**故意例外**）

`tag_id` / `exclude_tag_id` / `/events/pagination` / `recurrence` 在 docs.polymarket.com 上**全无文档**，纯实测发现，Gamma 随时可改。且重复 `tag_slug` 的行为是**静默吞掉**多余值——不报错的错最能潜伏。

∴ 必须有**真打上游、不 mock** 的契约测试钉住 `tag_slug × tag_id` 的 AND 语义与 `tag_id` 的 OR 语义。

本仓已有前科：beta SDK 幽灵导出「typecheck 绿 + mock 测试绿而生产炸」。在**无文档契约**上，mock 测试没有保护力——它只证明我们记得自己写了什么。

🔴 **契约测试必须写成「反向断言」**（票 06 实测追加）：**Gamma 对未知参数静默忽略**——实测 `bogus_param_xyz=1` 与裸查询**返回同值**。∴「请求成功且返回 N 条」这种断言**分不出「参数生效」和「参数被吞」**。必须断言**加上该参数后结果变了**（`totalResults(带参) ≠ totalResults(不带参)`）。

这条与重复 `tag_slug` 的静默吞值是同一个失败模式：**上游不报错**，所以只有对拍才能发现。

### D4 · 端点拆成 `events` / `counts`

```
GET /api/prediction/<key>/events?facet=&type=&offset=
GET /api/prediction/<key>/counts?type=
```

**理由是缓存键，不是洁癖**：侧栏计数**只随 `type` 变、不随 `facet` 变**（`cryptoSurface.ts:136-145` 先按 type 预过滤再算全档）。合在一个端点里 ⇒ 缓存键 = `facet × type × offset` ≈ 85 格，每格重算同一份 counts；拆开后 counts ≤ 5 个键全站共享，切 facet 只重打网格。

第二个理由：两者 **TTL 需求本就不同**——counts 变化慢可放宽，grid 受 5M 滚动窗口约束只能 ~15s。挤在一个端点里必然迁就短的那个。

**这部分 supersede ADR-0072 D2 的「counts 与 grid 一次返回（比官网两次调用少一趟）」**：那个「少一趟」的判断在当时成立，但它没算到缓存键爆炸的代价。官网拆成两个调用是对的。

### D5 · 缓存分层，且 ACAO 钉 `*` 是它的**前置条件**不是配套优化

| 层 | 机制 | 救谁 |
|---|---|---|
| **L0 上游** | `end_date_min` 量化到 60s 网格 ⇒ 同一分钟全世界共享同一 URL，吃 Gamma 的 `max-age=300` | 所有人。实测固定 URL 第 2 发 `cf-cache-status: HIT`，TTFB **2.31s → 0.74s** |
| **L1 边缘** | 打上游加 `cf:{cacheEverything,cacheTtl}`（**JSON 不在 CF 默认可缓存扩展名内**）+ zone Cache Rule 打 `api.sigla.pro/api/prediction/*` | 同 colo、TTL 内的第 2..N 个用户 |
| L2 快照 | **本轮不做**（见「被否的替代」） | — |

🔴 **`/api/prediction/*` 公开读端的 ACAO 必须钉成 `*`，与开缓存同批上线。**

`cors.ts:47-51` 早已自陈这颗雷：ACAO 逐请求回显 `Origin` ⇒ 响应随 Origin 变，但 **CF 边缘只认 `Vary: Accept-Encoding`**，`Vary: Origin` 白写。该注释给自己的免死理由是「实测生产这些端点没有 `cf-cache-status`」——**本 ADR 要做的恰恰是把缓存打开，那个前提当场作废**。

且 ADR-0083 之后 RN mobile 也打同一个 `api.sigla.pro` 且**不带 `Origin`**（实测：带 Origin 的响应有 ACAO，不带的完全没有这个头）⇒ 不带 ACAO 的响应被边缘缓存后，浏览器命中即 CORS 红。

安全性判定为**中性**：这些端点零凭据、零 auth、纯公开数据，逐请求回显 Origin 本就没有安全价值。**严格路由级**——`/api/builder/sign` 与 `/api/user-data/*` 一个字不动，它们带凭据，`*` 在那里是真洞。

**顺带修**：`predictionRoutes.ts:74-84` 同一行的 `s-maxage` 与 `max-age` 一直同值 ⇒ 冗余，删掉。（初稿在这里给的理由「按 RFC 9111 它会废掉 `stale-while-revalidate`」**核不实**，见下面订正 4b。）

> **⚠️ 实现期订正五处（2026-07-26，票 05 落地）**：
> 1. **L0 的量化不只用在网格窄查询上，17 发计数查询同样量化**（`fetchCryptoFacetCounts` 的 `countQuery`）。上表只写了 `end_date_min`，没写它在两条取数路径上都存在——只量化网格等于放着最容易命中的那组 URL（每分钟全站同一份）不管。落点是共用原语 `gammaQuery.cacheAlignedInstant`，两条路径同一个函数，避免抄第二份后先漂。
> 2. 🔴 **计数左项没有第二道闸 ⇒ 它用更细的网格（10s），不是 60s**。网格侧「量化放宽 ≤59s → `selectLiveMarkets` 用真 `now` 兜回来」这套在左项上不成立——`totalResults` 是上游直接给的数，没有任何本地过滤。而**同 cadence 的非滚动窗口是同刻一起结束的**（daily 全体在同一秒翻）⇒ 粗网格下轮换点之后那一段多算的不是 1 条而是**整整一批**（daily 22 可报成 44），正是 D2 刚修掉的那类错值。∴ 照本 ADR 关联票面的处方「兜不住就把网格调细并说明取舍」把左项网格收到 **10s**：错值窗口 ≤10s、远小于计数端点自身声明的 60s TTL，而这 17 发是 `limit=1` 的小响应、本就不是字节大头。**两个网格常量分开定义**（`WORKING_SET_CACHE_GRID_MS` / `COUNT_QUERY_CACHE_GRID_MS`），判据就是「这条查询有没有第二道闸」。
> 3. **取行数上调落在新常量 `ROLLING_WINDOW_ROWS = 40`，不是上调 `NARROW_MIN_ROWS`**。D1 的耦合提示写的是后者，但那个常量同时是**网格 top-N 的行数地板**——跟着涨等于每次翻页白拉两倍的 top-N（那是最大的一发，~130 KB）。两个用途拆成两个常量：滚动档 40（一轮刚结束窗口 ≤8 + 一轮 live 6~8 + 余量），网格地板仍 20。**滚动窗口边界全系列同相位**（5M 在每个 :00/:05 一起翻）⇒ 刚过边界那一瞬带回的是整整一轮，不是零星几条。
> 4. **L1 用 `cacheTtlByStatus`，不是 `cacheTtl`**。2xx 钉 60s（不继承 Gamma 的 `max-age=300`：带 `end_date_min` 的查询每分钟换 URL、两者无差，但**不带时间参的面**〔weather/tech/politics 那些常量 URL〕会真被缓存 300s，比它们端点声明的 60s TTL 还旧）；**4xx/5xx 钉 0**。后者是本轮 review 挖出来的真风险：`cacheTtl` 的文档原话是「forces Cloudflare to cache the response … **regardless of what headers are seen on the response**」，而 L0 让全世界在同一格内共用一个 URL ⇒ 上游一次 502 会被**扇给所有人整整 60s**。`cacheTtlByStatus` **不是 Enterprise-only**（Enterprise-only 的是 `cacheKey`），判官 [Cloudflare Request `cf` properties](https://developers.cloudflare.com/workers/runtime-apis/request/)。
>    ⚠️ 附带如实记账：crypto 网格端点声明 15s，而这层最多让它拿到 60s 前抓的上游数据。**不构成僵尸窗口风险**（`selectLiveMarkets` 每次真执行都用当次真 `now` 重算，上游数据旧只让**刚新建**的事件晚 ≤60s 露面），但 15s 那个数字此后只约束我们自己那层响应缓存。
> 4b. 🔴 **D5 里「`s-maxage` 按 RFC 9111 会废掉同一行的 `stale-while-revalidate`」这条理由核不实**（本票落地时逐条核原文）：RFC 9111 §5.2.2.10 只说「for a shared cache, [s-maxage] overrides the maximum age specified by … max-age」，**全文不提 SWR**；SWR 是 RFC 5861 的扩展，作用在新鲜期**到期之后**，不因新鲜期由谁定而失效。删 `s-maxage` 的动作照做——但成立的理由是**它与 `max-age` 一直同值 ⇒ 纯冗余**，不是「SWR 白写」。
> 5. **ACAO `*` 落成「按路径分派两条 CORS 门」**（`middleware/cors.ts`），注册点仍是最外层那一条 `app.use("*")`。默认走 allowlist 那条 ⇒ 新增路由**默认 fail-closed**，要显式落进 `/api/prediction/` 前缀才拿得到 `*`。钉死判据的测试是「无 `Origin` 与带 `Origin` 的响应头逐字节相同」——**不是**「有没有 ACAO」，因为缓存安全要的是响应与 `Origin` 无关。
>
> 6. 🔴 **上表 L1 那格里「+ zone Cache Rule 打 `api.sigla.pro/api/prediction/*`」这半条是错的——它永远缓不了我们自己的响应**（2026-07-27，票 14 落地时查文档 + 生产实证）。这不是配漏了，是**分层认错了**：
>    - 判官原话：「Cloudflare Workers **run before the cache**」（[how the cache works](https://developers.cloudflare.com/workers/reference/how-the-cache-works/)），且 cache rule「must match the properties of the URL in the **`fetch()` request** … **not the original visitor URL/host**」（[cache × workers](https://developers.cloudflare.com/cache/interaction-cloudflare-products/workers/)）。
>    - ⇒ 一条按 `http.host eq "api.sigla.pro"` 写的规则，圈的是 **eyeball 打进来的那一发**，而那一发根本不经过 cache；真正被规则圈住的只能是 Worker **发出去的** subrequest（`gammaClient` 打 `gamma-api.polymarket.com`，那才是 L1）。
>    - **生产实证**：两个环境各建一条规则（`Eligible for cache` + `respect_origin` TTL）、传播完毕后复打，`/api/prediction/*` 仍**整个没有 `cf-cache-status`**（连 `/api/ping` 都没有），而同 apex 的静态壳 `sigla.pro/` 照样 `HIT`。规则随即删除，zone 回到无 cache ruleset 的状态。
>
>    **∴ 缓存实际是三层，不是表里那两层**：
>
>    | 层 | 机制 | 谁受益 | 报什么头 |
>    |---|---|---|---|
>    | **L0 上游** | `end_date_min` 量化到 60s/10s 网格 | 所有人 | 上游的 `cf-cache-status` |
>    | **L1 Worker→Gamma** | `gammaClient` 的 `cf.cacheEverything` + `cacheTtlByStatus` | 同 colo、TTL 内的第 2..N 次**取数** | subrequest 的 `cf-cache-status`（不外露） |
>    | **L2 浏览器→Worker** | **`middleware/edgeCache.ts` 用 Cache API**（`caches.default`），键 = 完整请求 URL | 同 colo、TTL 内的第 2..N 个**用户** | 自家 **`x-sigla-cache: HIT\|MISS`** |
>
>    `cf-cache-status` 这个头**在 L2 上永远不会出现**（它是 zone cache 的产物）⇒ 票 05/12/13 里以它为判据的验收条目全部改判 `x-sigla-cache`。D4 拆 `events`/`counts` 两端点的收益（缓存键塌成 ≤5 个全站共享的键）也是到 L2 落地这一刻才真正兑现——在此之前只兑现了窄查询那半（字节），并发收敛那半为零。
>
>    进缓存是**显式 opt-in**：只缓 200、必须自带 `public`、**带 `Vary` 一律不缓**（后者是 ACAO 钉 `*` 那条前置条件的结构性兜底——哪天有人把 `Vary: Origin` 加回来，缓存自动停而不是静默串源）。Cache API **逐 colo、不走 Tiered Cache，且在 `*.workers.dev` 上是空操作** ⇒ 冒烟只认自定义域。
>
>    **记账（testnet 实测 2026-07-27，LAX colo，每端点用一次性 `?probe=` 强制冷）**：
>
>    | 端点 | 冷（`x-sigla-cache: MISS`） | 热（`HIT`） |
>    |---|---|---|
>    | `tech/counts`（183 B） | TTFB 0.78–1.32s | TTFB 0.77–1.03s |
>    | `politics/counts`（393 B） | TTFB 0.77–1.02s | TTFB 0.78–1.53s |
>    | `crypto/events`（122 KB） | TTFB 0.65–0.96s | TTFB 0.60–1.33s |
>    | `trending`（1,007 KB） | TTFB 0.74–0.94s；总 2.86–4.93s | TTFB 0.62–0.88s；总 2.43–3.06s |
>
>    🔴 **如实记账：单发墙钟上 L2 看不出收益，这不是它没生效，是 L1 已经把上游取数打热了**（TTFB 冷≈热，n=5×4）。L2 兑现的是**另一件事**——每个 HIT 省掉整组上游 subrequest（`/counts` 一发 11~24 个 `limit=1`），即**回源次数与并发**，而不是单个用户的延迟。想在客户端墙钟上看见它，得等上游冷或上游抖动的那一刻。
>    直接证据在浏览器侧：testnet `/prediction/politics` **连切 4 个子档，`/counts` 全程只请求 1 次**（`/events` 5 次 = 初始 + 4 档）——这正是 D4 拆端点的收益，只是它到 L2 落地才兑现。
>    另外两条生产实证：ACAO 在无 `Origin` / 合法 / 非法 三种打法下恒 `*` 且无 `vary`（不串源）；`/api/ping` 与 `/api/v1/user/*` 上**没有** `x-sigla-cache`（缓存只圈 `/api/prediction/*`）。

**被否的替代（L2 那档）**：
- **Workers KV** 作共享快照：同 key 写入 1 次/秒上限 + 读端 ~60s 最终一致，**一致性窗口比 5M 窗口的生命周期还长**。
- **D1 存快照**：这批是纯派生的公开数据、Polymarket 是权威源；存 D1 = 把「缓存过期」换成「数据同步」问题，还与 `USER_DATA` 库的备份/迁移语义混同。
- **Cron / Durable Object 后台 ingest 物化快照**：唯一能连冷请求一起干掉的方案，`apps/server` 独立之后也确实有了干净的家（ADR-0083）。**但本轮明确不做**——D1~D5 落地后先用实测数字重估是否还需要。不为一个可能被前四条消灭的问题先建基建。
- **SSR**：违背 ADR-0064 / 0070。

### D6 · weather 变体：并集折成**一发 `tag_id` OR**，侧栏 10 档**全本地算**（票 07，2026-07-26）

weather 是唯一一个**服务端 tag 公式会算错成员**的面（见「后果」那条），故它只吃 D1 的取数改造、**不吃 D2 的服务端计数**：

```
GET /events/keyset?closed=false&tag_id=84&tag_id=570&tag_id=102890&tag_id=87&limit=100   ← 游标翻到底
```

1. **6 个 `tag_slug` 各自 offset 翻页 → 一条 `tag_id` OR 的 keyset 查询**。折叠是 **event id 集合级相等**（票 06：217=217；票 07 复核：181=181，双向差集为空），不是「计数撞对」。
2. 🔴 **剔掉两个死 tag**：`arctic-sea-ice` / `sea-ice` 在 Gamma 不存在（`/tags/slug/` → 404），旧路径每次白发两趟；`tag_id` 只吃 id，死 slug 天然出局。（不存在的 slug 是 **fail-closed 返 0** 不是返全库 ⇒ 那两趟是浪费不是污染。）
3. **不传 `order`**：取的是全集、网格序由本地投影定 ⇒ 上游序不影响结果；少一对参数 = 少一组 URL 变体，也避开 crypto 踩过的「`volume24hr` 大量 null ⇒ 翻页键不稳」。
4. **`completeness: "keyset"`**：这份工作集是全部 10 档计数的唯一来源，「两页装得下」是观测不是契约 ⇒ 翻到底、撞上限即抛。

🔴 **「5 档服务端算」那半被实测拒掉，这是票面要求先量后定的那条**（实测 2026-07-26，union 181 行）：

| 方案 | 上游请求 | 字节 | 墙钟 |
|---|---:|---:|---:|
| 旧：6 × `tag_slug` offset 翻页（30 发并行） | 30 | 7.66 MB | 24.0s |
| **本决策：一发 OR + keyset 翻到底，全档本地算** | **2** | **7.20 MB** | 12.7s（暖）/ 25.8s（冷） |
| 混合：本决策 + 5 档服务端 `/events/pagination` | 2 + 6 | +0.20 MB | +2.2s |

判据不是「省了多少」，是**混合形态省不掉任何东西**：另外 5 档（`global` 余项、`volcanoes` 纯标题、`tornadoes`/`hurricanes`/`earthquakes` 的 tag∪标题）逼着并集工作集无论如何都要拉全，而它一到手，本地分桶就是零请求的真值——那 5 档服务端计数与本地实测**逐档相等**（181/122/104/18/5/14 全中）⇒ **多打 6 发换同一批数字**。∴ **别为了与 crypto 统一形态而统一**；`weatherTaxonomy` 那些谓词是 ADR-0075 D2 两轮订正换来的，动它风险大于收益。

⚠️ 相应地 **weather 不拆 `events`/`counts` 端点**（D4）：拆的全部理由是「计数不该随 facet/offset 重算」，而 weather 两者同源于同一份工作集，拆开等于把同一份 7.2 MB 拉两次。

**哨兵**：`weatherUnionQueryContract.live.test.ts`（四个 slug→id + 重复 `tag_id` 是 OR + keyset 翻到底的去重条数 == `totalResults`），同 D3 的反向断言口径。

#### D6 订正（票 15，2026-07-27）：正解不是「拆」也不是「不拆」，是让**切档不发请求**

上面最后那条「weather 不拆端点」的结论**仍然成立**，但它的成本模型漏了一项——**只算了上游字节，没算 RTT**。补量之后结论要往前再走一步：weather 的端点从 `?facet=` 参数化改为 **`GET /api/prediction/weather/events` 回整份并集工作集**，facet 过滤与侧栏 10 档计数全部下沉到壳侧（`projectWeatherSurface` 本地跑一次同时得到两者）。

三条实测判据（2026-07-27 打 `api.testnet.sigla.pro`）：

| 请求 | 字节 | 冷（`x-sigla-cache: MISS`） | 暖（HIT） |
|---|---:|---:|---:|
| `/weather` | 105,218 B | 3.54s | 1.57s |
| `?facet=tornadoes` | 8,480 B | 2.22s | 1.03s |
| `?facet=volcanoes` | 4,412 B | 1.82s | 1.06s |

1. 🔴 **瓶颈是 RTT 不是字节**——**暖命中也要 1.0s**。且 11 个 facet 各一个缓存键 × TTL 60s ⇒ 本站流量下每个键等不到第二个访客，常态取 MISS 那一档（1.8~3.5s）。∴ 省字节救不了切档，唯一杠杆是**让切档不发请求**。
2. **回全量的服务端边际成本为 0**：网格页 `limit=20`，而服务端为了那 5 档算不对的 facet，**本来就把整份并集（今天 198 行）拉齐、10 档计数全算完**，然后扔掉 90% 只回 20 条。回全量只是不扔了。实测新端点 gzip **255,266 B**（198 行 / 888,616 B 原始）——低于按单页外推的 338 KB。
3. **顺带根治侧栏计数闪动**：改前 facet 进 React Query 的 queryKey ⇒ 切档换 key ⇒ `data` 变 `undefined` ⇒ 侧栏 11 个数字集体闪成 `—`。这是 key 耦合的结构性后果，单键之后**不可能再闪**，无需 `keepPreviousData` 之类兜布。

**总账**（进面 + 点 4 个 facet）：本形态 = 1 发 / 255 KB / 首屏一次；参数化形态 = 首屏 34 KB 但每切一档 1.0~3.5s。**用户点第一次侧栏就回本。**

🔴 **本形态不外推到其余十面**。它成立的前提是 **「工作集必须整份拉 + 体量小」**——这个前提只有 weather 满足（前提的来源正是本 D6 上半段：5 档服务端算不对）。其余面能按 facet 服务端窄查询，且并集体量差一个数量级（tech 19.97 MB），整份下发是灾难 ⇒ 它们继续走 D4/D7/D8 的 `events` + `counts` 两端点。**载荷闸**：weather 并集若涨过 500 行（~900 KB gz）须改回分页 + 后台预取（198 行是今天的观测不是契约，181→193→198 已漂过三次）。

旧 `/api/prediction/weather` 端点**保留待退役**：`apps/web` 是独立部署的静态 SPA、`apps/server` 是另一个 Worker ⇒ 部署偏斜窗口内旧壳缓存还在打它。

**新增机器闸**：① 对拍闸——同一批夹具，旧服务端 `facets` 与壳侧本地投影**逐档全等 + 每档网格 event id 有序全等**（计数撞对 ≠ 成员对，ADR-0075 踩过），0 容差；② 反向断言——全量端点响应**不含** `facets`/`hasMore`（只断言「含 events/total」分不出顺手多带一份）；③ e2e——切档时侧栏文本**逐字不变**且 **BFF 请求数 = 0**（改前必红）。

### D7 · sports / esports 变体：`Live` 档独立 `live=true` 窄查询 + tag 档裸 `totalResults`，并**拆端点**（票 08，2026-07-26）

这两个面是 D1+D2+D4 三条一起吃的**第一个 registry 面**（crypto 是 bespoke 面）。取数从「14/10 个 `tag_slug` 各自 offset 翻页」（脊柱每 tag 一批 5 个 offset ⇒ 实际 **70 / 50 发**）换成：

```
网格（/events)  facet=<联赛>  : /events/pagination?tag_slug=<facet>&closed=false&order=volume24hr&ascending=false&limit=20
                facet=all    : /events/pagination?tag_id=<该面全部 root id>&closed=false&order=…&limit=20      ← 重复 tag_id = OR
                facet=live   : /events/keyset?tag_id=<同上>&closed=false&live=true&limit=100  → 本地过 isLiveGame
计数（/counts）              : 每档一发裸 totalResults(tag_slug=<facet>&closed=false) + All 一发 union OR
                             + 上面那条 live 候选集（`Live` 档本地算，零额外请求）
```

实测对拍（sports，2026-07-26，同一时刻、同样并发口径）：

| | 上游发数 | 字节 | 墙钟 |
|---|---:|---:|---:|
| 旧：14 × `tag_slug` offset 翻页（`PAGE_BATCH=5` ⇒ 70 发并行），**每次切 facet 全付** | **70** | **49.36 MB** | **34.9s** |
| 新 · 网格端点 `facet=all`（切 facet 只重打它） | **1** | 2.07 MB | **4.0s** |
| 新 · 网格端点 `facet=mlb` | **1** | 1.51 MB | 5.2s |
| 新 · 计数端点（不含 facet 维 ⇒ 切 facet 命中缓存不重打） | 16 | 2.01 MB | 8.1s |

⚠️ 那 49 MB 不是笔误：sports 事件每条挂多个 market，旧路径把 1093 行全量拉回来只为切出 20 张卡 + 一组本地分桶。

四条判据，每条都是实测（2026-07-26，`NOW=06:20Z`）：

1. **tag 档的计数公式退化成裸 `totalResults`**：union 面桶 slug ∈ rootTags ⇒ `tag_id` AND 是恒真 no-op（票 06 17/17 桶 1.00×；本轮 sports 14 档裸计数之和 **1094 == 并集 OR 的 1094**）。
2. 🔴 **`Live` 档服务端算不出来，但可以服务端*窄查询***：`isLiveGame` 四个分量里只有 `live===true` 能表达（`ended` 参数**不存在且被静默吞**，`start_date_max` 过的是 `startDate` 不是 `startTime`，实测 39/39 行两者不同）。`live=true` 把候选集从全 union（1093/629 行、11/7 页）压到 **1 页 3/3 行**，再本地过谓词 ⇒ **净增益，不是例外债**。
3. 🔴 **本决策重新启用「独立 `live=true` 源」，[ADR-0078](./0078-prediction-sports-esports-live-facet-surface.md) D5 曾否决过它——两条否决理由今天都不成立**：①「`sports&live` 会把 esports 泄漏进 sports」说的是**父 tag** 混装，我们用的是该面 union 的 `tag_id` OR AND `live=true`，泄漏无从发生；②「union 工作集本就翻页到底、live 盘全在」在网格改窄查询后**前提消失**（工作集不再是全集）。**V4 已补爬核对**（票 06 留的坑）：两面并集全量爬（sports 1093 / esports 629）后，`live===true` 的行**没有一条**落在 `live=true` 查询之外，两面本地 `isLiveGame` 集合逐 id 相等。
4. **网格改走 `/events/pagination` 拿 `total`**（脊柱新增 `NarrowQuery.gridTotal`）：该端点与 `/events` 参数/行形状逐字相同、响应多一层 `{data, pagination}`，**一发同时给「这一页的行」与「全库匹配总数」**，且没有 `/events` 那组 `deprecation: true` / `sunset`（已过期）/ `warning` 头。∴ 网格 `total` 是全库真值、与侧栏计数**同源自洽**——不再是 crypto 那种「取回了多少行」。**只有查询条件与 facet 谓词等价时才准标 `gridTotal`**（`Live` 那条**刻意不标**：`live===true` ≠ `isLiveGame`，今天两面各剔掉 2/1 条 `endDate` 早于 `startTime` 的错标盘）。

两条实现期补丁（code-review 抓出，一并记在这里免得后人当 bug 再改回去）：

- **`hasMore` 的判据是「我们还发得出下一页吗」，不是「库里还有没有」**。标了 `gridTotal` 之后两者会分家：`total` 是全库真值（mlb 163），而窄查询取数顶 100 行 ⇒ 只看 `offset+n < total` 会让翻页的调用方**一直被告知还有、却永远拿到空页**。故上限取 `min(total, 100)`。其余面 `total` 本就等于工作集匹配数 ⇒ 行为不变。
- **合并端点（`/api/prediction/<key>`）在窄查询面上改为直接组合两个新出口**，而不是「同一份配置多挂个 counts 插件」。后者会把 `Live` 候选集的行混进网格工作集 ⇒ **同一个 facet 在 `/sports` 与 `/sports/events` 上给出两种网格却报同一个 `total`**。旧端点保留待退役，让它逐字等于两个新端点之和，比省那一发候选集查询重要。

⚠️ **拆端点的判据是「计数与网格是否同源」，不是「面大不大」**：这两个面分家了（计数走 pagination、网格走 facet 直查）⇒ 拆；weather 两者同源于一份并集工作集 ⇒ **不拆**（D6）。落点 `surfaceTagIds.ts` 的 `isNarrowSurface`，壳/路由/api 三处共用同一个判据，**别照抄给别的面加一行**。

**哨兵**：`sportsNarrowQueryContract.live.test.ts`（24 条 slug→id + `live=true` 三态反向断言 + keyset 认 `live`/重复 `tag_id` + **V4 全量爬对拍** + pagination 一发给行与 total），同 D3 的反向断言口径。

### D8 · 泛化到其余 7 个 registry 面，并**退役 `full-scan` 取数策略**（票 09/10，2026-07-26 定案，✅ 两批均已落地）

D6/D7 之后仍走老路径的 7 个面——**union 三面** `tech` / `culture` / `iran` + **root-universe 四面** `politics` / `finance` / `economics` / `geopolitics`——一次吃完 D1+D2+D4。它们比 crypto、也比 sports/esports 更简单：**40/40 滚动 cadence 探针为 0**（票 06）⇒ `exclude_tag_id` 段、公式右项、`active`/`end_date_min` 全部不存在；**无 `Live` 谓词档** ⇒ `FacetCountsSource.combine` 退化成恒等。

```
union（tech / culture / iran）
  档:   /events/pagination?tag_slug=<档>&closed=false&order=volume24hr&ascending=false&limit=20   ← 网格，标 gridTotal
  All:  同上，条件换成 tag_id=<该面全部 root id>（重复 = OR）
  计数: 裸 totalResults(tag_slug=<档>&closed=false)   +   All 一发 union OR

root-universe（politics / finance / economics / geopolitics）
  档:   ……?tag_slug=<子档>&tag_id=<父 id>&closed=false&order=…&limit=20      ← AND 不可省
  All:  ……?tag_id=<父 id>&closed=false&order=…&limit=20
  计数: totalResults(tag_slug=<子档>&tag_id=<父 id>&closed=false)  +  All 一发 totalResults(tag_id=<父 id>&closed=false)
```

**六条判据：**

1. **形态判据从隐式变显式**：`SurfaceSpec` 改**判别联合**——`{shape:"union", tags}` | `{shape:"root-universe", parent, children}`（工厂 `union()`/`rootUniverse()` 保留）。今天这个区分只由结构隐式编码（`rootTags === facetSlugs` vs `rootTags = [父]`），而 D8 之后**每次取数都要问它**，且两支公式的差别是「AND 段在不在」这种静默算错的量级。显式判别联合让「写 union 却给了 parent」根本表达不出来。⚠️ `economics` 的 `parent` 是 gamma tag **`economy`**（≠ registry key），判别联合把它作为字段显式带上，正好消灭这个老坑。
2. **root-universe 的 AND 段不可省**（票 06 实测污染 1.01×–2.80×，`finance/weekly` 98→35、`politics/china` 42→20）；**union 的 AND 段整段删掉**（桶 slug ∈ rootTags ⇒ 恒真 no-op，17/17 桶 1.00×）。**别为了形态统一而统一。**
3. **`All` 一律走 `tag_id`、不走 `tag_slug=<父>`**（root-universe 面）：子档 AND 已经需要父 id，`All` 用同一个 id 来源 = 一张表一个真相，且抗上游 slug 改名。票面须实测「`tag_slug=<父>` 与 `tag_id=<父 id>` 同值」，不等即停。
4. 🔴 **`full-scan` 同批退役**：7 面迁完后它的用户数归零（crypto/weather/sports/esports 全是 `narrow`）⇒ 删 `fetchAllPagesForTag` / `PAGE_BATCH` / `MAX_PAGES` 的 offset 批量翻页、`FacetSurfaceSource` 从联合降为单形态、`isNarrowSurface` 这个分派谓词连同壳/路由/api 三处分支一起消失。**顺带清掉两处存量风险**：offset 端点已 sunset（`>2000` 返 422）——`politics` 1488 行距那道悬崖只剩 512 行的隐患随之消失；以及并列排序键上 offset 翻页不稳的老坑。
5. **口径一个字不改**（继续裸 `closed=false`，不加 `active`/`end_date_min`）：本决策是**纯性能改造**，验收基线因此是「新旧两条路数字全等」这种机器可判的命题。票 06 V5 挂的「裸 `closed=false` 会不会混进僵尸盘」是**独立的产品问题**，它今天就已经在线上，不由本决策引入，也不在本决策解决。
6. **合并端点 `/api/prediction/<key>` 保留**（照 D7 形态，退化成 `{...counts, ...page}` 一行组合）：`apps/web` 是独立部署的静态 SPA、`apps/server` 是另一个 Worker ⇒ **存在部署偏斜窗口**，server 先上时旧 SPA 缓存仍在打合并 URL，删掉即白屏。退役另行安排（先确认边缘日志里它真的没流量）。

**验收 = 全 108 档（101 子档 + 7 个 `All`）双跑对拍 + 自动去抖**，落 live 哨兵（`LIVE_GAMMA=1` 手动跑，不进 CI）：旧路径（**哨兵自己爬上游**实现，不依赖生产代码 ⇒ 不受 `full-scan` 删除影响）vs 新服务端公式，逐档 0 容差；**不等时该档重取一次再判**——票 08 踩过跨多发采样被实时抖动打破（`Σ 各档 == All` 实测 1190 vs 1192，15 发跨 ~13s），politics 一面全量爬就要 15 发，不去抖必然偶发红、然后被当 flaky 静音。哨兵另补两条票 06 **没验过**的：① union 面 `All` 的 OR 一发 **== 逐 tag 并集去重（集合级双向差集，不是计数）**——票 06 只在 weather/iran 上验过，tech/culture 从未验；② 新增 40 个 slug→id（union 36 + 父 4）逐个 `GET /tags/slug/` 复核。

**分两批交付**：票 09 = union 三面（收益最大：实测每次面加载 60/70/50 发 → 网格 1 发；且结构性无污染、风险最低）；票 10 = root-universe 四面 + 删 `full-scan`。

⚠️ **root-universe 四面「省发数」这个理由不成立，必须如实记账**：它们今天分别只发 ~15/10/5/5 次（父宇宙一路翻页），迁完 counts 反而变多（politics 1 + 24）。**真收益在字节与缓存**——今天每次面加载把父宇宙全量 DTO 拉回来（politics 1488 行、80+ 字段）只为切 20 张卡，迁完是 20 行 + 24 发 `limit=1`，且 `/counts` 不含 facet 维 ⇒ 切档全站共享边缘缓存。**这四面要不要迁，取决于字节/延迟实测，不取决于发数**；票 10 必须先量后落，量不出收益就停在票 09。

> 🔴 **上面这道量化闸已于 2026-07-26 订正为「量但不阻断」**——迁移理由改判为**正确性 + 修挂**，字节/延迟仍照 D6/D7 三列表体例如实量、如实记账，但**不再作为停止条件**。改判依据是两条当日实测：
>
> 1. **这四面在 testnet 上已经不是慢，是在挂**：`api.testnet.sigla.pro/api/prediction/{finance,economics,geopolitics}` 一轮 **9/9 全 503**，响应体是 Cloudflare 的 `error code: 1102`（Worker exceeded resource limits）——**不是**我们 handler 的 `upstreamUnavailable()`（那条返 JSON 502）。`politics` 同端点实测 16.4s → 43.0s → 503（2.63 MB）。根因指向 `full-scan` 把父宇宙全量 DTO 拉进 Worker 再本地分桶。
> 2. **`full-scan` 的 2000 行硬顶已逼到 politics 头上**：父 tag `politics`(id 2) 当日 `totalResults` = **1486**，距 `MAX_PAGES(20) × GAMMA_PAGE_SIZE(100)` 只剩 514 行，而撞顶只 `console.warn` 不抛 ⇒ **静默漏档**。crypto 面已经这么错过一次（`all` 档显 259、真值 403，见本 ADR 背景段）。
>
> ∴ 判据从「省不省字节」换成「**会不会算错 + 会不会挂**」，两条都已经是实测既成事实而非预测。

**不动**：`weather`（D6 已用实测拒过服务端计数，它 4/9 档服务端会**算错成员**）、`crypto`（bespoke 完整形态）、任何口径与 UI 语义。

> **✅ 第一批已落地（票 09，2026-07-26）：union 三面 tech / culture / iran。** 实测对拍（同一时刻、同样并发口径；旧路径每次切 facet 全付，新计数端点不含 facet 维 ⇒ 切档命中缓存不重打）：
>
> | 面 | 旧 `full-scan` | 新 · 网格 `facet=all` | 新 · 计数 |
> |---|---|---|---|
> | `tech` | **60 发 · 19.97 MB · 43.6s** | **1 发 · 1.24 MB · 7.1s** | 13 发 · 0.15 MB · 6.4s |
> | `culture` | **70 发 · 17.99 MB · 26.0s** | **1 发 · 2.04 MB · 4.7s** | 15 发 · 0.60 MB · 10.0s |
> | `iran` | **50 发 · 7.17 MB · 7.1s** | **1 发 · 1.47 MB · 4.7s** | 11 发 · 0.21 MB · 6.1s |
>
> 「60/70/50 发」不是按行数算的页数——脊柱 `fetchAllPagesForTag` **每个 tag 一批 5 个并行 offset**（`PAGE_BATCH=5`），哪怕该 tag 只有 7 行也照发 5 发。
>
> **验收收据**：36 个 slug→id 逐个现测全中（与票 06 的 07-25 底稿一致）；**全 39 档双跑对拍 0 容差通过**（哨兵自己爬逐 `tag_slug` 并集 + 本地分桶 vs 服务端 `totalResults`）；**union `All` 的 OR 一发 == 逐 tag 并集去重是 event id 集合级相等**（tech 313 / culture 264 / iran 115，双向差集为空——票 06 只在 weather/iran 验过集合级，tech/culture 本轮首次）。
>
> **三处实现期发现（票面没写）：**
>
> 1. 🔴 **`FacetCountsSource.combine` 必须改可选，且 counts 出口的工作集查询组要能为空**。照抄 D7 的写法会让这三面**白发一发 `live=true` 候选集**、并往 `facets` 里塞一个不存在的 `live` 档键——右项不存在时正确的形态是「服务端左项即全部答案」，不是「注一个恒等 `combine`」。
> 2. 🔴 **`?facet=live` 那条分支必须 gate 在「该面有没有 `Live` 档」上**（`hasLiveFacet`），否则 tech 上手打 `?facet=live` 会走 live 候选集查询，而本地投影却按 `hasTag("live")` 过滤 ⇒ 网格与 `total` 不自洽。gate 之后它退化成一个普通（未注册）slug，与旧 `full-scan` 行为一致。
> 3. 🔴 **测试不进 typecheck ⇒ 改 domain 字段形状时，live 哨兵会静默失联**。本轮把 `SurfaceSpec` 换成判别联合后，`sportsNarrowQueryContract.live.test.ts` 仍在读已删掉的 `.facetSlugs`——**typecheck 绿、单测绿、CI 绿**（`contexts/prediction/tsconfig.json` 把测试文件整个 `exclude`，vitest 也不做类型检查，而 live 哨兵默认 skip）。它的两种坏法一好一坏：`facetSlugs[0]!` 会抛（看得见），`new Set(undefined)` 只是让每一行都变成「孤儿」⇒ **断言反向成立却不报错**。code-review 靠人眼抓到。**对策 = 改 domain 形状后两个哨兵都真跑一遍**；把测试纳入 typecheck 是独立的存量问题（baseline 会涌错），不在本 ADR 范围。同批把两个哨兵重复的探针抽成 `gammaLiveProbe.ts`——它**不是**测试文件 ⇒ 反而进得了 typecheck，未来这类漂移至少有一半会被机器接住。
> 4. **`full-scan` 的测试覆盖同批换样本**：`fetchSurface.test.ts` / `fetchSurfaceApi.test.ts` / server 路由测试里的 full-scan 样本从 tech/culture 换成 politics/geopolitics——那条路径的用户已只剩 4 个 root-universe 面。这同时是票 10 「删 `full-scan`」的准备：删的时候连样本一起删，不必再改断言。
>
> **哨兵**：`unionSurfaceNarrowQueryContract.live.test.ts`（36 个 slug→id + 全档双跑对拍 + OR 集合级相等 + 网格比集合 + `tag_slug`×`tag_id` AND 恒真 + 未知参数静默忽略对照组），`LIVE_GAMMA=1` 手动跑。本轮 **16/16 绿**。⚠️ **两个 live 哨兵不能并跑**：同时跑（vitest 默认文件级并行）会把上游挤到 sports 那条最重的 V4 全量爬撞 300s 超时——本轮实测 28/29，单跑即绿。⚠️ 首版每个测试各爬一遍全并集 = **748s**，把 per-tag 爬取按面记忆化后 **518s**（36 个 tag 全量爬本身就是大头，省不掉）；它**不进 CI**（打真上游，ADR-0050/0051 分层）。

> **✅ 第二批已落地（票 10，2026-07-27）：root-universe 四面 politics / finance / economics / geopolitics，`full-scan` 同批退役。**
>
> **父 tag id 现测**（`GET /tags/slug/<slug>`，与票面 07-26 底稿一致）：`politics` **2** / `finance` **120** / `economy` **100328**（⚠️ 面 key 是 `economics`）/ `geopolitics` **100265**。
>
> **量化记账**（照 D6/D7 三列表体例；⚠️ **测量时点 = 票 11〔线格式裁 `markets`〕与票 12〔Trending 收进 BFF〕均已落地之后**，故这里的「旧」是今天的 develop。三列全是**上游 Gamma → Worker** 那一段——票 11 裁的是 Worker → 浏览器那一段，不影响本表）：
>
> | 面 | 父宇宙行数 | 旧 `full-scan` | 新 · 网格 `facet=all` | 新 · 计数 | 字节比 |
> |---|---:|---|---|---|---:|
> | `politics` | 1498 | **15 发 · 63.11 MB · 6.5s** | **1 发 · 3.02 MB · 0.8s** | 24 发 · 1.69 MB · 0.6s | **13.4×** |
> | `finance` | 524 | **10 发 · 15.75 MB · 1.7s** | **1 发 · 1.13 MB · 0.5s** | 16 发 · 0.53 MB · 0.9s | **9.5×** |
> | `economics` | 157 | **5 发 · 4.63 MB · 0.9s** | **1 发 · 0.85 MB · 0.5s** | 12 发 · 0.33 MB · 0.6s | **3.9×** |
> | `geopolitics` | 379 | **5 发 · 9.35 MB · 1.4s** | **1 发 · 1.44 MB · 0.5s** | 17 发 · 0.36 MB · 0.6s | **5.2×** |
>
> **票面「发数反而涨」这条如实成立**（politics 15 → 1+24）——收益全在字节与缓存：63.11 MB 拉进 Worker 正是 CF `1102` 资源超限的成因，而 `/counts` 不含 facet 维 ⇒ 切档全站共享边缘缓存不重打。本地 `wrangler dev` 打自家 BFF 复核：四面 `/<key>` 全 200，politics **3.6s / 336 KB**（testnet 上旧路径是 16.4s → 43.0s → 503）。
>
> ⚠️ **`politics` 的 `totalResults` 当日已涨到 1498**（07-26 是 1486），距 offset 端点 2000 行硬顶只剩 502 行——那道悬崖随 `full-scan` 退役一并消失。
>
> **验收收据**：全仓单测绿（prediction 888 / server 172 / web 369 / 全仓 0 红）、`pnpm -F web e2e` 清场跑 **141/141 绿**、`pnpm react-doctor --scope changed` **28 文件 0 issue**、`pnpm eslint:baseline` 无新增、`arch:dir-shape` + `arch:headless-purity` 绿；浏览器实看**七个面**（本票四面 + 回看票 09 的 tech/culture/iran，另顺带 sports）全部渲染正常、侧栏计数与 `totalResults` 一致（politics All 1498 / finance 524 / economics 157 / geopolitics 379 / tech 311 / culture 263 / iran 114）。4 个父 slug→id 现测全中；**`tag_slug=<父>` == `tag_id=<父 id>` 四面逐面相等**（D8 判据 3 的实测前提）；**全 69 档（65 子档 + 4 个 `All`）双跑对拍 0 容差通过**（哨兵自爬父宇宙 keyset + 本地按子 tag 分桶 vs 服务端两路 AND 的 `totalResults`）；**AND 段反向断言成立**（`finance/weekly`、`politics/china` 上「带 AND < 裸查」）；**同一 tag 跨面计数确实不同**（`courts` culture vs politics、`oil` iran vs geopolitics）；网格页比**集合**四面全等。哨兵 `rootUniverseNarrowQueryContract.live.test.ts` **23/23 绿**（探针复用 `gammaLiveProbe.ts`，未抄第三份）；同批复跑另两个哨兵 **16/16 + 13/13 绿**（三个哨兵**逐个单跑**，不并跑）。
>
> **五处实现期发现（票面没写）：**
>
> 1. 🔴 **0 容差闸抓到一个与本票无关、但一直在线上的错值 bug**：Gamma 的 **event 内嵌 tag slug 与该 tag 的 canonical slug 大小写会不一致**（`GET /tags/slug/global-rates` 回 `global-rates`，而挂着它的 event 内嵌 `Global-Rates`）。上游按 tag **身份**匹配 ⇒ `tag_slug=global-rates` 返 30 行；本地 `hasTag` 做字符串全等 ⇒ **一条都不认**。症状是 `economics/global-rates` 档侧栏显 0、网格空白，**旧 `full-scan` 路径同样错**（它也走 `hasTag` 分桶）——迁移只是把它从「两边一起错」变成「侧栏 30 / 网格 0」这种**看得见**的不一致，逼出了修复。归一落在 `PredictionEvent.hasTag`（大小写不敏感）；⚠️ **不能落在 `mapTagSlugs` 里把整个 `tags` 数组小写掉**——crypto 分类法的 canonical slug 本身是大写的（`CRYPTO_CADENCE_SLUGS` 的 `5M`/`15M`/`1H`），全量小写会打掉整个 crypto 面的 cadence 档。哨兵侧同样按大小写不敏感分桶。⚠️ **这一条上两侧不再是真正独立的复算**——哨兵与生产各写各的 `toLowerCase()` 比较，谁的归一想错了都不会被对方逼红；真正独立要比 tag **id**，而探针的 `ProbeEventLite.tags` 今天只带 `slug`。记在这里当已知缺口，不假装它是双证。
> 2. **网格与计数的 tag 条件必须同源**：两支公式（union 裸 `tag_slug` / root-universe 两路 AND）收在**一个** `surfaceTagQuery(key, facet)` 里，网格直查与侧栏计数同吃它。分开写 = 「侧栏说 35、网格画出 98」，而 root-universe 面上这个差可以到 2.80×。
> 3. **`isNarrowSurface` 删干净后，`surfaceRootTags` 的调用方只剩对齐闸**（id 表 key 集 === registry root tag 名册，单测 + 哨兵）。它不再参与取数，但**不能因此删**——那是手工维护的 id 表与 registry 之间唯一的机器绑带。id 表同批从 `Partial<Record<SurfaceKey, …>>` 收紧成**全覆盖** `Record<SurfaceKey, …>`：加一个面却忘了给 id，编译当场红。
> 5. ⚠️ **`hasTag` 那条归一的 blast radius 超出本票四面**：它是 domain 基元，crypto / weather / sports / esports 的本地分桶全走它。D8 判据 5 说「口径一个字不改」——严格讲这是一处口径修正，只是修的是**我们自己读错**而非上游语义。为此同批复跑了 crypto 与 weather 的 live 哨兵（各自逐档对拍，全绿），确认那两面的数字没有被这条归一挪动。
> 4. **壳侧 `useSurfaceCounts` 的 `facet` 入参同批消失**（`full-scan` 那条「计数与网格共用同一个合并端点缓存条目」的分支没了 ⇒ 传 facet 只剩害处）。`fetchSurfaceApi`（客户端合并端点 fetcher）与 `SurfaceData` 类型随之成孤儿，一并删；**服务端的合并端点仍在**（判据 6 的部署偏斜窗口）。

## 后果

- **正确性先于性能**：5M 网格不再显示未开盘窗口；live 全集不再被砍掉 42%。**侧栏数字会大幅跳变**（daily 12→22、weekly 59→63、**all 259→403**）——这不是回归，是修掉了截断。
- 🔴 **D1 与 D2 必须同批上线**：D2 的计数取消截断后，网格若还带着 2000 行截断，「侧栏计数 === 网格卡片数」这条自洽性闸（ADR-0076 D1 / 0077 D3 承下来的质量闸）必红。

  > **⚠️ 实现期订正（2026-07-25，票 03）——这条自洽闸对 crypto 已不再成立，且不是同批上线能救的。** 侧栏是**全库真值**（服务端公式），网格是**首页 top-N**（20 行 + 全部 live 滚动窗口）⇒ 真值 > 页大小的档必然「侧栏 161 / 网格 20」。`all` 的 396 物理上不可能靠拉行数对上（拉全 = 29 MB / 35 页），而**不拉全集正是 D2 存在的全部理由**。
  >
  > 自洽判据因此改成两条：① **侧栏该档数字 == 该档全量真值**（对拍独立公式复算，实测 17/17 相等）；② 真值 ≤ 取数行数的档仍逐档 == 网格卡数（实测 9/17 档：5M 7 · 15M 7 · 1H 9 · 4h 7 · daily 15 · monthly 11 · dogecoin 7 · bnb 7 · microstrategy 9）。`contexts/prediction/CONTEXT.md` 已同批把 crypto 从 ADR-0077 D3 那条等式里摘出。网格翻页（keyset）+ `total`/`hasMore` 归属留给 D4。
  >
  > ➕ 顺带修掉一个 D1 遗留 bug：**top-N 那条查询也必须带 `exclude_tag_id`**。coin/all 的 tag 宇宙里绝大多数行是未来预建滚动窗口（`bitcoin` 489 行里只 48 行非滚动），不排掉它们，20 行取数配额会被「随后就被 collapse 掉的窗口」吃光 ⇒ 网格**漏掉真实存在的非滚动 live 卡**（实测 dogecoin 侧栏 7 / 网格 6、bnb 7 / 5）。滚动成员一律由那四条权威窗口查询供给，故排掉零损失。
- **验收口径要改**：初版目标写的「缓存 MISS 下亚秒级」**达不到**——上游 Gamma 自己就要 0.6–2.3s。改为「冷请求 TTFB < 上游 TTFB + 200ms」，且**多次采样取中位数**：Gamma 延迟方差实测 0.60s ↔ 73s（`x-envoy-upstream-service-time` 恒定 34–143ms ⇒ origin 不背锅，方差源未查明）。
- **上游配额压力顺带解决**：`/events` 限额 500 req/10s 且**超限是节流不是报错**（症状正是「越来越慢但不报错」）。每请求上游次数从 20 降到个位数。
- **`CONTEXT.md` 有一处会变陈述**：`contexts/prediction/CONTEXT.md` 描述脊柱为「翻页越 100-cap + 计数 + 侧栏 + 路由 + 边缘缓存端点」。D1/D2 落地时**同批更新**，别让 ADR 与 glossary 打架。
- **✅ 泛化已验证（U5 结案，2026-07-25 票 06）** → [`FINDINGS-surfaces.md`](../../.scratch/prediction-perf/FINDINGS-surfaces.md)。**本条初稿写的「跨垂类污染*几乎肯定*同样影响其余十面」有一半是错的**——这正是那句「几乎肯定」该被实测替换的示范：

  | 形态 | 面 | 污染实测 | 公式 |
  |---|---|---|---|
  | **root-universe** | politics / finance / economics / geopolitics | **真的，1.01×–2.80×**（`finance/weekly` 98→35，污染物是 BTC/ETH/SOL/XRP——crypto 的 `daily` 被 TSLA/NVDA 污染的**镜像**） | `totalResults(tag_slug=<子档> & tag_id=<父>)`，AND **不可省** |
  | **union** | tech / culture / iran / sports / esports / weather | **结构上不可能**（桶 slug ∈ rootTags ⇒ AND 恒真），实测 **17/17 桶恰好 1.00×** | 退化成**裸 `totalResults(tag_slug=<桶>)`**，AND 段整个删掉 |
  | **谓词档** | sports/esports 的 `Live`；weather 的 `volcanoes`/`tornadoes`/`global` | — | **服务端算不出来**，见下 |

  **只有 crypto 有滚动 cadence 档**（其余各面 40/40 探针为 0）⇒ `exclude_tag_id` 段与公式右项**在别的面上全部消失**。别把 crypto 的常量表泛化成「每面一组滚动 id」，那张表在别处是空的。

- **🔴 两个面破坏图式，各需单独一票**：
  - **`weather`**（✅ 票 07 已落地 = **D6**）：9 个侧栏档里 **4 个不是 tag 查询**（`volcanoes` 纯标题 / `tornadoes`·`hurricanes`·`earthquakes` 是 tag∪标题 / `global` 余项取反，ADR-0075 D2 的订正段已记这套判据）。实测 `volcanoes` 的 2 个成员**没有一个挂 `volcano` tag** ⇒ 服务端 tag 公式在这几档会**算错成员**，不是算慢（票 07 复核：服务端 `tag_id=495` 回的 2 个成员与本地谓词认的 2 个**交集为 0**）。另：`WEATHER_ROOT_TAGS` 里 `arctic-sea-ice` / `sea-ice` **在 Gamma 根本不存在**（404）——已随 D6 剔除。
  - **`sports` / `esports`**（✅ 票 08 已落地 = **D7**）：`Live` 是时间谓词，服务端不可精确表达（`ended` 参数**不存在且被静默忽略**；`start_date_max` 过的是 `startDate` 不是 `startTime`）。但 `live=true` 是真过滤器，把 Live 工作集从全 union 压到 **1 页** ⇒ 是**变体不是例外**：窄查询 + 本地 `isLiveGame`，验收比**集合**不比计数。

- 🔴 **同一个 tag 在不同面上的正确计数不同**（`courts`：culture 22 / politics 18；`oil`：iran 38 / geopolitics 27）⇒ **D4 的 `counts` 缓存键必须含 surface key**，不能按 tag slug 全局共享。这是拆端点时最容易踩的一脚。

- ⚠️ **顺带发现的同类风险**：`politics` 父宇宙今天 **1488 行**，距 offset 端点 `>2000` 的 422 悬崖只剩 512 行——与 crypto 那个截断 bug 同一类，只是还没撞上。D1 换 `/events/keyset` 顺带解决。
- **无文档契约的长期风险**：D2 整个建立在四个无文档参数上。D3 的契约测试是唯一的哨兵；它红了就是 Gamma 改了契约，**不要当 flaky 测试静音**。
