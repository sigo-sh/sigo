---
status: accepted
date: 2026-07-26
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0087-prediction-trending-featured-layer-and-ended-filter
codified_in: []
---

# prediction 浏览读的线格式收口 + Trending 收进 BFF

## Status

accepted（2026-07-26，`.scratch/prediction-perf/` 票 11/12 立项）。**D1~D4 全部已落地**（票 11：`markets` 段裁到 mapper 实读的 9 字段，实测四面 7.5×–9.5×；票 12：Trending 收进 BFF，实测 9.19× —— 各自的实现期订正见对应决策下方，**D3 订正 1 反过来修正了 D1 订正 3 的一处判断**）。承 [ADR-0072](./0072-prediction-read-aggregation-bff-crypto-surface.md)（`/api/*` charter 扩张到「吸收上游别扭形状 + 边缘缓存的公开数据只读聚合」）与 [ADR-0084](./0084-prediction-facet-surface-server-side-narrow-query-and-counting.md)（facet 面的**查询形状**：窄查询取数 + 服务端计数 + 拆端点）。

> ⚠️ **D2 部分放宽（非 supersede）见 [Addendum 1](#addendum-1--d2-的一次部分放宽game-行按六值白名单裁-markets2026-08-07prd-54-票-050613)**（2026-08-07）：渲三档赔率格的 game 行按六值白名单裁 `markets`，其余 event 照旧「一条都不许少」。
>
> ⚠️ **D3 部分 superseded by [ADR-0087](./0087-prediction-trending-featured-layer-and-ended-filter.md)**（2026-08-03）：被推翻的只是 D3 的「口径一个字不改 / 纯搬运 + 裁剪」这条**前提**——0087 改成两发上游（叠官方 `featuredOrder` 编辑精选层）+ 服务端拼接去重 + 按游标翻页补足 + 滤 `ended === true`。**D3 的落点（Trending 归 BFF）与它给的两条理由继续成立**（共享边缘缓存收敛的是并发用户数 / 线格式收口只有服务端做得到——两发上游只让第一条更强）。`TRENDING_LIMIT=100` 与 D1 / D2 / D4 全部不变。

本 ADR 管的是另一根轴——**载荷形状**，以及**唯一还没进 BFF 的浏览面 Trending**。0084 管「打几发、打什么查询」，本篇管「一发回多少字节、从哪儿回」。

判官 = [docs.polymarket.com](https://docs.polymarket.com)（Polymarket 例外，ADR-0065）+ 下面每条附的 curl 实测。

## 背景

### 窄查询把发数打下来了，字节没跟着下来

ADR-0084 落地后 tech 面每次加载从 60 发 / 19.97 MB 降到 1 发 / 1.24 MB。但那 1 发本身仍然大得离谱——**20 行网格 = 1,437,919 B**：

```
GET https://api.testnet.sigla.pro/api/prediction/tech/events   (2026-07-26 实测)
  → 200 · 20 行 · 1,437,919 B
  20 个 event 共挂 348 个 market（单个 event 最多 74 个）
  单个 market 原始 4,626 B，其中：
    description        1,432 B   ← 31%，客户端一个字都不读
    clobTokenIds         168 B
    image / icon      各 120 B   ← event 层已有自己的图
    conditionId / questionID / negRiskMarketID / negRiskRequestID / feeSchedule  各 68 B
    resolvedBy / submitted_by / createdAt / startDate / slug / question …
```

根因在 `shapeEventDto`（`contexts/prediction/src/infrastructure/gamma/fetchFacetSurface.ts`）：它的 docblock 写着「避免把 Gamma 80+ 字段全推给客户端」，也确实裁了 **event 层**——但 `markets` 是**整段原样透传**的（`...(dto.markets !== undefined ? { markets: dto.markets } : {})`）。而 event 层裁完只有 627 B，`markets` 段占了整个响应的 **~99%**。这条决策做了一半。

**客户端到底读几个字段是可枚举的**：`mapGammaMarket`（`mapGammaEvent.ts`）实读 **9 个**——`id` · `conditionId` · `groupItemTitle` · `outcomes` · `clobTokenIds` · `outcomePrices` · `closed` · `active` · `sportsMarketType`。这 9 个正是 `GammaMarketDto`（`gammaDto.ts`）声明的全部字段。其余 30+ 字段**没有任何消费者**。

### Trending 是最后一个没进 BFF 的浏览面，也是最重的一发

`fetchTrendingEvents` 直接 `gammaClient.get("events")`，**浏览器直连上游**，`shapeEventDto` 够不着它：

```
GET https://gamma-api.polymarket.com/events?order=volume24hr&ascending=false&active=true&closed=false&limit=100
  → 200 · 100 行 · 2,318 个 market · 9,722,224 B      (2026-07-26 实测)
  且 useTrendingEvents 挂 refetchInterval: 30_000 —— 每 30 秒重拉一次
```

**9.72 MB / 30 秒 / 每个浏览器各自一份**，而这是 `/prediction` 的默认落地页。

## 与 ADR-0072 判据的正面辨析（Trending 凭什么进 BFF）

0072 把 `/api/*` charter 扩到「只读聚合」时，给的理由是 gamma 的三个结构性痛点（`/events` 100-cap / 单次不能 AND 两个 tag / 无全库 count）——**Trending 一个都不占**：它是单发查询、无交集、无侧栏计数。照 0072 的原判据，Trending **本不该进 BFF**。这一条必须正面回答，不能无视。

新理由有两条，都是 0072 当年没有的：

1. **共享边缘缓存**（0072 D4 列为「本 charter 扩张的决定性理由」，但那条实测**一天都没生效过**，由 [ADR-0084 D5](./0084-prediction-facet-surface-server-side-narrow-query-and-counting.md) 修好并接管）。今天 Trending 是**每个浏览器每 30 秒各自直打上游 9.72 MB**；收进 BFF 后同一 colo 内 TTL 期共用一份。这正是 0072 说的「把 N 个浏览器的 fan-out 收敛成每 TTL 一次上游拉取」，只是这里收敛的不是 fan-out 的**发数**而是**并发用户数**。
2. **线格式收口只有服务端做得到**（本 ADR D1/D2）。在客户端裁字段等于零收益——那 9.72 MB 已经过完网络了。**裁剪必须发生在上游与浏览器之间**，而我们唯一能插进去的位置就是 BFF。

∴ charter 表述再收紧一格：**`/api/*` 的只读聚合职责，不止「吸收上游别扭形状」，也包括「定义线格式」**——Gamma 原始 DTO 不上公网线。这不是新的滑坡，是把 0072 已经在做的事（`shapeEventDto` 本来就是线格式定义）说清楚并覆盖到最后一个漏网面。

⚠️ **这不构成「所有 Polymarket 读都得进 BFF」**。详情页 / 盘口 / 概率图 / CLOB 写路径不在本 ADR 范围，判据仍是 0072 那条：服务端有没有只有服务端能提供的真实价值。Trending 有（上面两条），它们没有。

## 决策

### D1 · 线格式 = mapper 实读字段的最小集，`markets` 同等裁剪

`shapeEventDto` 增一层 `shapeMarketDto`，按 `GammaMarketDto` 声明的 9 个字段逐个映射（条件展开缺省字段，守 `exactOptionalPropertyTypes`），与 event 层现有裁法同构。

**这是可证明无损的**，不是「大概够用」：客户端复原路径只有 `mapGammaMarket` 一条，它实读的字段集与 `GammaMarketDto` 的声明集**逐字相同**。因此验收写成机器可判命题——

> 同一批上游 DTO，**新旧两条线格式各自过完 `mapGammaEvent` 后，`PredictionEvent` 深度相等**。

不写「看起来对」，也不写字节阈值断言（字节数随实况漂移，会变成 flaky）。

实测收益（tech 面 20 行样本，2026-07-26）：

| | 字节 | 倍数 |
|---|---:|---:|
| 今天（`markets` 原样透传） | 1,437,919 B | 1.0× |
| 裁到 9 个声明字段 | **151,081 B** | **9.5×** |

**收益面是全部十二个面**——`shapeEventDto` 是 spine（`fetchSurface`）/ crypto（`fetchCryptoSurface`）/ weather（`fetchWeatherSurface`）三条管道共用的**唯一收口点**（三者的 `SurfaceEventDto`/`CryptoSurfaceEventDto`/`WeatherSurfaceEventDto` 都是 `FacetSurfaceEventDto` 的别名），改一个函数全面受益。

> **⚠️ 实现期订正三处（2026-07-26，票 11 落地）**：
>
> 1. **实测收益按面走，`markets` 段占比越高倍数越大**（同一时刻同并发口径：`api.testnet.sigla.pro` = 改前，本地 `wrangler dev` :8787 = 改后，各 20 行网格）：
>
>    | 面 | 旧字节 | 新字节 | 倍数 | market 条数（旧 → 新） |
>    |---|---:|---:|---:|---|
>    | tech | 1,433,886 | 151,054 | **9.5×** | 348 → 348 |
>    | sports | 1,974,881 | 244,392 | **8.1×** | 531 → 531 |
>    | weather | 886,898 | 103,125 | **8.6×** | 220 → 220 |
>    | crypto | 883,025 | 117,211 | **7.5×** | 257 → 257 |
>
>    market 条数逐面**不变**是 D2 的现场证据（截行数会在这一列露头）。⚠️ 这张表的两列**不同宿主**（改前 = 部署在边缘的 testnet Worker，改后 = 本机 `wrangler dev`）——同一时刻打的同一批上游数据，但严格说不是同一口径。倍数因此按「同一批 event / 同样的 market 条数下载了多少字节」读，别当延迟基准；对照组就是那列 market 条数（20 行网格逐面相同 ⇒ 比的是同一堆东西）。
>
>    编译期兜住这条无损性的是 `MarketWireGate`（`fetchFacetSurface.ts`）：`GammaMarketDto` 加了字段而 `shapeMarketDto` 没跟上 → tsc 报 `Type '"<新字段>"' does not satisfy the constraint 'never'`。**这个方向的漏裁没有别的红灯**（客户端只是少画东西），单测也抓不到——测试断言的是「不多带」，编译闸断言的是「不漏带」。
> 2. **「三条管道各验一发」实测确认它们真的共用一个收口点**（不是靠读代码推的）：四面的 market 字段键集从 109 个塌到 9 个（`sportsMarketType` 只在 sports 面出现——条件展开，其余面本就没有这个键）。
> 3. **event 层另有一处既存有损，本票不动**：`shapeEventDto` 从来没下发过 `live` / `ended` / `startTime`（`FacetSurfaceEventDto` 也没声明），故「线格式过完 `mapGammaEvent` 与**原始 DTO** 深度相等」这条更强的命题**今天就不成立**。今天无害——`Live` 谓词档的过滤发生在服务端投影里，壳侧无任何 `event.live` 消费者。∴ 验收命题按票面原文钉在「**新旧两条线格式**各自过完 `mapGammaEvent` 后相等」（= 本次改动的 blast radius），而不是「与原始 DTO 相等」。**若哪天壳要画 LIVE 徽标，先补这三个字段再说，别以为线格式已经带着。**

### D2 · 🔴 线格式**不许截行数**——`kind` 由全量 `markets` 推

同一批实测里，再砍掉 `clobTokenIds` + `conditionId` 能到 **58,119 B / 24.7×**；服务端只回 top-N 个 market 还能更低。**两条都不做**，且要在此写死理由，因为下一个看到「裁字段省了 9.5×」的人一定会想再省一倍：

- **`clobTokenIds` 不能砍**：卡片的 `yesTokenId` 是订 WS 实时价的 key（`BinaryPredictionCardView` / `MultiOutcomeRow`），砍了实时价直接死。
- **不能截行数**：`PredictionEvent.kind` 是 `markets.every(m => m.isYesNo)` 推出来的（`PredictionEvent.ts`）——服务端截 top-N 会把本该 `unsupported` 的异构事件**静默变成 `multi`**。这不是慢，是错，且错得没有任何红灯。

要截行数，前置条件是**先把 `kind` 推导从「全量 markets」解耦**（服务端下发已定的 `kind`，或下发 `every(isYesNo)` 的布尔量），同时壳的 `"+N more"` 与 `paletteIndex` 口径同改——那是**领域改造，不是性能改造**，另开票另行立论。本 ADR 明确拒绝在此顺手做掉。

> ### Addendum 1 · D2 的一次**部分放宽**：game 行按六值白名单裁 `markets`（2026-08-07，PRD #54 票 05/06/13）
>
> ⚠️ **是「部分放宽」不是 supersede**：D2 的命题（线格式不许**与内容无关地**截 top-N 行）**逐字继续成立**，
> 且对**除 game 行以外的每一种 event 照旧是绝对禁令**。放宽的只有一个口子——**渲三档赔率格的那种行**
> （`sportsMarketType` 命中六值白名单 `moneyline` / `spreads` / `tennis_set_handicap` / `map_handicap` /
> `totals` / `tennis_match_totals`）**只下发这六档**，其余档整条不发（`trimGameMarkets`，票 05 实测省
> **22 KB gzip / 发**）。
>
> **凭什么这个口子可以开**（D2 拒的那个风险在这里是被量出来的，不是被论证掉的）：
>
> 1. **判据是内容不是位次**。D2 拒的是「取前 N 条」这种与内容无关的截断——它把「本该 `unsupported` 的
>    异构事件静默变成 `multi`」，取多少条完全看运气。白名单裁的判据是「**这一档我们一条腿都渲不出来**」：
>    行式赛事卡只画 MONEYLINE / SPREAD / TOTAL 三列，白名单外的 `nrfi` / `exact_score` / `total_corners`
>    在浏览面**没有任何渲染路径**（官网也是另起 tab 的形态，本期明确 out of scope）。
> 2. **`kind` 翻转由运行时不变式挡住，两半都要成立**：裁前 `kind` 必须是 `unsupported`、裁后仍是，
>    任一不成立整段不裁。⚠️ 只比「裁前裁后 `kind` 相等」**不够**——3 条白名单 Yes/No 腿 + N 条非白名单
>    Yes/No 腿的 event 裁前裁后都是 `multi`，`kind` 相等却少画了 N 行；`binary`/`multi` 是**逐腿渲染**的卡。
>    ∴ 裁前那半直接要求 `unsupported`（= 没有逐腿渲染路的那类）。
> 3. **gate 只能是「白名单命中」本身**。票面列过的另外三个候选（挂 `games` tag / `teams` 恰 2 队 /
>    `sportsMarketType` 全非 null）**被同一行实测证伪**：`ucl-…-total-corners` 这种兄弟衍生 event 三条全为真、
>    白名单命中 0 ⇒ 按那三个判据会被**整段裁空**，卡片静默消失（findings/g8 §1）。
>
> 🔴 **这个口子换来的新义务：两条取数路径的 `markets` 必须对得上。** 放宽之后，浏览面这一行的 `markets`
> 不再是上游原样——它**既被裁过、又被并过**（票 06 把兄弟 `-more-markets` event 的 SPREAD/TOTAL 归组进主行），
> 而详情页走的是壳直连 gamma 的另一条路。∴ 本 ADR 在此**追加一条与字节无关的验收命题**：
>
> > **环闭合**：行卡上**点得到的每一格**，在该行 event 的详情页 outcomes 里都必须找得到（marketId + 下单侧）。
>
> 它的落地代价是详情页要**条件补同一发** `parent_event_id`（票 13；判据与合并共用 `joinSiblingGameMarkets`，
> 两条路径一个口径），闸是 `gameOddsRingClosure.integration.test.ts`——**必须打两条真管道**，喂同一份录制的
> 上游 DTO 给两个投影的 unit 写法会把「两条路取到的 markets 不一样」这个**唯一真风险**抹平在夹具里。
>
> ⚠️ **D2 未被放宽的部分照旧**：`clobTokenIds` / `conditionId` 不许砍；非 game 行一条 market 都不许少；
> 「先解耦 `kind` 推导再截 top-N」那条前置条件仍然挂着，本 addendum 一个字都没有兑现它。

### D3 · Trending 收进 BFF，与 facet 面共用同一套线格式

> ⚠️ **本节的「口径一个字不改 / 纯搬运 + 裁剪」前提已被 [ADR-0087](./0087-prediction-trending-featured-layer-and-ended-filter.md) 部分 supersede**（2026-08-03）——服务端现在要叠精选层、去重、滤 `ended`、翻页补足。**收进 BFF 这个落点与下面那两条理由不受影响**；`limit=100` 保留、缓存分层不变。下面原文保留作当时的事实陈述。

新端点 `GET /api/prediction/trending`，走 `apps/server` 的 Hono app（ADR-0083），吃 `@sigla/prediction` 的 `/server` 门。内核 `fetchTrendingEvents` 改为打自家 BFF；`gammaClient` 直连那条从壳的浏览路径退出。

- **口径一个字不改**：仍是 `order=volume24hr&ascending=false&active=true&closed=false&limit=100`。本决策是纯搬运 + 裁剪，验收基线因此同样是「新旧两条路的 `PredictionEvent[]` 相等」这种机器可判命题。
- **`limit=100` 保留**：Trending 页一次渲 100 张卡且全仓无任何分页 / Load-more UI，砍 `limit` 是改产品不是改性能。
- **缓存照 ADR-0084 D5 分层**（L0 URL 量化 / L1 `cf.cacheEverything` + `cacheTtlByStatus` / **L2 Worker 内 Cache API**〔`middleware/edgeCache.ts`，见 D5 订正 6；本条初稿把「响应 `Cache-Control`」当 L2，那其实是浏览器本地那层 L3〕），不新发明分档。本查询不带任何时间参 ⇒ URL 与时刻无关、**全站共享一组键**，无需 `cacheAlignedIso` 量化。

实测收益（100 行样本，2026-07-26）：**9,722,224 B → 1,043,146 B（9.3×）**，且这 1.04 MB 从「每浏览器每 30 秒一份」变成「每 colo 每 TTL 一份」。

> **⚠️ 实现期订正三处（2026-07-27，票 12 落地）**：
>
> 1. **🔴 线格式的 event 层曾漏 4 个字段，其中 `seriesSlug` 会让本决策静默劣化产品**。D1 订正 3 记了「`shapeEventDto` 从来没下发过 `live`/`ended`/`startTime`」并判定「今天无害」——**那个判断只对 facet 面成立**：facet 面的 `Live` 过滤发生在服务端投影里，壳侧确实无消费者。**Trending 不同**：它旧路把**原始 DTO** 直接喂 `mapGammaEvent`，而 `PredictionEvent.asset` 的三级解析链（tag → slug → `seriesSlug`）里，HYPE 的 updown 事件**不带任何 coin tag**（ADR-0079 实测），**只有 `seriesSlug` 认得出它** ⇒ 照 D1 原样搬，那类卡片会静默退回冗长原始 title，且 D3 的验收命题（与原始 DTO 相等）根本无法成立。
>
>    ∴ `seriesSlug` / `live` / `ended` / `startTime` **四个字段补进 `FacetSurfaceEventDto`**（十三家浏览面同时受益，字节代价可忽略），并**照 `MarketWireGate` 补一道 `EventWireGate`**——event 层此前只有 `satisfies` 那半边（不许多出），**漏裁这半边一直空着**，而漏裁方向没有任何红灯。补完后 `GammaEventDto` 声明的字段一个不少地上线，D1 订正 3 那条「与原始 DTO 相等这条更强的命题今天不成立」**随本票作废**。
>
>    ⚠️ **这道闸第一版写错了，code review 实测抓出来的**：它量的是 `keyof FacetSurfaceEventDto`（「类型声明了没有」），而**要拦的恰恰是「类型声明了、函数忘了映射」**——DTO 字段全可选，删掉一行条件展开照样 tsc 绿（实测：拿掉 `seriesSlug` 那行后 `tsc -b --force` exit 0）。必须量 `ReturnType<typeof shapeEventDto>`，且 `shapeEventDto` **不许写返回类型标注**（标注一加，推断出的真实形状被抹平成声明形状，闸当场变空断言）——`MarketWireGate` 从一开始就是这么写的，抄的时候抄漏了这条前提。**教训一般化：断言「函数做了什么」的类型闸，量的必须是函数的推断返回类型，不是它声称满足的接口。**
> 2. **实测记账**（2026-07-27，同一时刻、同一批上游数据；旧 = 本机直打 gamma，新 = 本机 `wrangler dev` :8799）：
>
>    | | 上游发数 | 到浏览器的字节 | 墙钟 | 行 / market 条数 |
>    |---|---:|---:|---:|---|
>    | 旧（浏览器直连 gamma） | 1 | 9,238,660 B | 11.92s | 100 / 2,238 |
>    | 新（BFF，**冷未命中**） | 1 | **1,004,806 B（9.19×）** | 18.25s | 100 / 2,238 |
>
>    三条要点：① **发数不变、字节降 9.19×**——这正是「Trending 不占 0072 三痛点」的现场证据，它省的从来不是发数；② market 条数逐字不变（2,238 → 2,238）= D2 不截行的现场证据，顺序也逐 id 相同；③ **冷未命中的墙钟更慢（11.92s → 18.25s）且这是诚实的**：多了一跳（浏览器 → BFF → gamma 串行），本机 `wrangler dev` 又没有边缘缓存。收益兑现在**第 2..N 个用户**身上（TTL 内共享一份），不在第一个人身上——拿单发冷启动当延迟基准会得出相反结论。
> 3. **market 字段键集 112 → 9**（同一批实测）：D1 在 tech 面量到的是 109，Trending 池混合度更高（体育 / updown / negRisk 全在），故基数更大、裁得更狠。

### D4 · Trending 轮询周期 30s → 60s，与边缘 TTL 对齐

`useTrendingEvents` 的 `refetchInterval` 从 30s 提到 60s。理由不是「省请求」而是**周期不匹配没有意义**：收进 BFF 后 L1 边缘 TTL 是 60s，30s 轮询有一半必然拿到同一份缓存副本。卡片实时价本来就由 WS 覆盖（`useLiveBinaryView`），轮询只负责列表成员与成交量的漂移。

> **实现期订正（2026-07-27，票 12 落地）**：这两个 60 是**同一个数字的两处声明**（`TRENDING_CACHE_SECONDS` in `predictionRoutes.ts` ↔ `refetchInterval` in `useTrendingEvents.ts`），且分属两个可独立部署的单元 ⇒ 编译期绑不到一起。两边的 docblock 因此**互相点名**（「改这个数前先看另一个」）——这是本仓能给的最强约束，别指望有闸。
>
> 顺带**拔掉两个死参数**（`tagSlug` / `limit`）：`useTrendingEvents(categoryTagSlug(category), { enabled: !isBespokeSurface })` 这行里，十一个 category key 今天**全是** bespoke / facet surface ⇒ 传 `tagSlug` 时 `enabled` 恒 `false`，那条分支从上线起就没执行过。留着它们比删掉更坏：**传了不报错、静默无效**。壳侧随之孤儿化的 `categoryTagSlug()` / `CATEGORY_TAG_SLUG` 一并删（各面的 gamma tag 口径今天住在 `predictionSurfaceRegistry`）。端点因此**不认任何 query 参** = 全站共享一个缓存键。

## 后果

- **十二个浏览面的网格载荷一次性降一个数量级**，且降幅与 ADR-0084 的发数降幅**相乘**（tech 面：60 发 / 19.97 MB → 1 发 / ~0.15 MB）。
- **`/api/*` charter 第三次记档**：①保管不能进浏览器的密钥并签名（0068）；②吸收上游别扭形状 + 边缘缓存的公开数据只读聚合（0072）；③**定义线格式，原始上游 DTO 不上公网线**（本 ADR）。未来新增浏览读端点有先例可循，无需再逐个立 ADR。
- **`gammaClient` 在浏览器侧的最后一个浏览用户消失**（docblock 已同批订正）。实测坐实（2026-07-27，agent-browser 网络面板，`/en-US/prediction` 冷加载）：**`gamma-api.polymarket.com` 请求数 = 0**，浏览器直连只剩 `clob.polymarket.com/batch-prices-history`（头条概率图）。⚠️ 详情页 / 盘口 / 概率图等非浏览路径仍直连，不在本 ADR 范围，**别顺手一起搬**。
- **D2 是一条会被反复挑战的拒绝**。它拒的是一个看起来白捡的 2× 收益，而拒绝理由（`kind` 推导耦合全量 `markets`）在代码里没有任何显式表达——`markets.every(...)` 那行看不出「所以线格式不能截行」。这正是它必须进 ADR 而不是只留在票面的原因。
- **未决**：Trending 之外的「全站唯一未收口读」还有多少，没有盘点；facet 面端点返回 `hasMore` 但全仓无分页 UI 消费它（facet 面固定 20 张卡、Trending 100 张，两者口径不一致）——**独立问题，本 ADR 不解决**。
