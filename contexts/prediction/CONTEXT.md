# Prediction Context — 术语表

> Polymarket 预测市场（Prediction Markets）bounded context——Sigla 首个非-HL 集成。
> **判官 = [docs.polymarket.com](https://docs.polymarket.com)（Polymarket 官方文档，非 HL 文档）。** 架构见 [ADR-0065](../../docs/adr/0065-prediction-polymarket-context-integration.md)（含完整分期领域地图）。
>
> ⚠️ 与 `contexts/outcome`（HL HIP-4 预测市场）**并存但完全独立、禁互引**——协议/链/结算互斥（HIP-4 `#coin` / allMids / HL L1 vs Polygon CTF / ERC1155 / UMA oracle）。唯一共享底座 = `@sigla/shared-kernel` 的 Money / BigNumber。

## 目录

`src/domain/` 按 ADR-0102 的战术类型分为 `entities/`、`value-objects/`、`calculators/`：有稳定 identity 的 Polymarket 读投影在 entities；协议枚举、查询/状态值与格式判别规则在 value-objects；单聚合内的 `project/derive/reconcile/classify/select` 纯派生在 calculators。跨聚合派生与编排进入 `application/`，I/O 与协议 DTO/mapper 继续按 API 面留在 `infrastructure/`，React 接线只在 `headless/`。

## 术语

### PredictionEvent
一个可浏览的预测事件（卡片 / 容器），对应 Gamma `GET /events` 的一个 event，聚合一个或多个 `PredictionMarket`。
- identity = Gamma `id`；URL 标识 = 服务端 `slug`（**采信、不合成**——与 outcome 的前端合成 slug 相反，Gamma 已给稳定 human-readable slug）。
- 边界归一化投影：`title` / `image` / `endDate` / `negRisk`；`volume`（累计成交额）/ `volume24hr` / `liquidity` 经 `safeBN` 归一为 BigNumber（event 级这三个字段线上返 JSON number，无 string 版可取——ADR-0065 Addendum E）。
  - **`tags` 我们不消费**（Gamma event 有，是分类 tab / 分类过滤的前置——那些面按 ADR-0065 决策 9 未接）。
- 卡片形态按 `kind` 分流，见 §Event Kind。

_Avoid_: Market（那是内层的二元腿）、Question（那是 outcome context 的词）。

### PredictionMarket
最小可交易单元，**恒为一个二元盘、恰持两个 `OutcomeToken`**，对应 Gamma market（`conditionId`）。
- identity = Gamma market `id` / `conditionId`。
- `groupItemTitle`：该腿在多结果 event 里的候选名（如 `"Spain"`）；二元 event 里可为 `null`。
- `isResolved`：该腿已结算（Gamma market 级 `closed`）。⚠️ **判据是 `closed` 不是 `active`**——实测已淘汰候选（World Cup 的 England / France / Brazil）仍是 `active: true`，但 `closed: true` + `umaResolutionStatus: "resolved"`、Yes 价钉死 0。
- ⚠️ 命名消歧：Polymarket / Gamma 官方称其 "market"，故沿用 `PredictionMarket`；**与 perps `PerpMarket`（= 整个可交易场馆）语义不同**，各 context 术语自洽（本表即消歧源）。

_Avoid_: Leg、Candidate、Outcome（歧义）。

### OutcomeToken
一个 `PredictionMarket` 的一侧，Polygon CTF 上的 ERC1155 outcome token。
- identity = `clobTokenId`（77 位大整数**字符串**，永不转 number、永不进 URL）。
- `label`：**任意字符串**——经典预测是 `"Yes"` / `"No"`，但体育 / 电竞实测可为队名（`"Golden State Valkyries"`）/ `"Over"` `"Under"` / `"Odd"` `"Even"`。
- `price` ∈ 0..1（`BigNumber`，= 市场隐含概率；`$0.50 ⇒ 50%`）。
- 由 `outcomes` / `clobTokenIds` / `outcomePrices` 三个 **stringified-JSON** 数组在 ACL 边界解析对齐产出，见 §Stringified-JSON 边界。
- 结算：赢家 token 各兑 $1、输家归 $0（CTF 全额抵押，1 对 Yes/No 背书 $1）。

### isYesNo
`PredictionMarket` 的两 `OutcomeToken` **canonical side** 恰为 `{yes,no}`。同族还有 `isUpDown`（`{up,down}`）与 `isOverUnder`（`{over,under}`），三组正交、同一套判据。
- **domain 层无特权「Yes 侧」**——Yes/No 只是侧别恰如此时的**展示细化**。
- `yesToken` / `noToken`（及 up/down、over/under 四个同族 getter）是**按 canonical side 定位**的可选 getter（`!isYesNo` → `null`），**永不靠 index 猜**：非-Yes/No market 的两侧顺序不稳定（实测同一对队伍两种顺序都出现），靠 index 会静默买反侧。
- 🔴 **判据从「label 字面量恰为 `Yes`/`No`」换成了 canonical side**（SIGLA-564）：**上游会把 `outcomes` 这个判别式也本地化**。2026-09-08 实测（`/events/keyset`，`order=volume24hr`，limit 100 = 2774 条 market，逐 `conditionId` 与英文基线对拍）15 个 Gamma locale 里 **13 个翻 `Yes`/`No`**（只有 `en`/`ms` 不翻），`Up`/`Down` 同样被译且**同一门语言内多种译法并存**（`zh` 见过 `涨/跌` 与 `上涨/下跌`；`de` 一门语言五组）。字面量判据在这些语言下 ⇒ `isYesNo=false` ⇒ `chance=null` ⇒ `projectPredictionCard` 回 `null` ⇒ **整张卡从浏览网格消失**，且**零错误、零 toast、零日志**。
- **canonical side 的裁定收在 ACL 一处**（`mapGammaEvent`）：取数层带 `locale` 请求时按 `conditionId` 另取一发**不带 locale** 的英文基线（`annotateCanonicalOutcomes` → `canonicalOutcomes`），ACL 据它定 `OutcomeToken.side`。`label` 仍是**上游原文、绝不归一化回英文**（把译文改回英文是方案 A，已否：Yes/No 是 Sigla 自有文案该走 Lingui，而按 15 locale × 3 组维护一张归一化表会在上游改译法时静默复发同一类失效）。逐字段对拍同一条 market 的 en/zh 响应（84 键）确认**不存在**不随 locale 变又能定侧的上游字段 ⇒ 只剩 join 这一条路。见 `.scratch/sigla-564/FINDINGS.md`。
- **canonical side 必须跨过 BFF 线格式**：BFF 只裁字段、回的仍是 Gamma 形状，壳会再跑一次 `mapGammaEvent` 复原 ⇒ 漏发 `canonicalOutcomes` 时服务端算对了、客户端又退回按译文判。漏带这一格**没有编译闸**（`MarketWireGate` 只管「DTO 长了字段而 shape 没跟上」），靠 `localeFallbackContract.test.ts` 的 wire 测钉住。
- 英文基线那一发**挂了就原样降级**（侧别退回按 label 判，那些卡少画一张），不抛——整面 502 比少画几张卡糟得多。

### Event Kind
`PredictionEvent` 按其 `markets` 形态分流（Phase-1 渲染判据）：
- **binary** — `markets.length === 1` 且该 market `isYesNo`。→ 二元卡（Yes 半环 gauge + 只读 Yes/No 价）。
- **multi** — `markets.length >= 2` 且**所有** market `isYesNo`。→ 多候选卡（每 market 一行 = `groupItemTitle` + Yes 价，按 chance 降序 top-N + "+N more"）。
- **unsupported** — 其余（含任意非-Yes/No market 的异构体育 / 电竞事件；或 `markets` 空 / 某 market `outcomes.length !== 2`）。→ **Phase-1 trending 过滤**（记 count 日志、不静默截断），留给 defer 的 Sports / Esports bespoke 面。

### chance
一个 Yes/No `PredictionMarket` 结算为 Yes 的隐含概率 = `yesToken.price`。
- 非-Yes/No market 无单一 chance（各侧各自 price）。
- 多候选卡每行 chance = 该 market 的 `yesToken.price`。

### ProbabilitySeries
概率图上的**一条线** = 一个 `clobTokenId` 的历史序列 + 展示名 + 配色槽位（`colorIndex`，domain 不认颜色，壳映射 chart token）。
- **选线判据**（实测官方前端坐实）：`binary` → 只画 Yes 一条；`multi` → **剔除 `isResolved` 腿后**按 chance 降序取 **top 4**（官方硬上限：5 个市场的 event 只画 4 条）。
- **排概率不排量**：实测 Ethiopia 的 Gedion（$52M vol）高于 Shimelis（$41M）却没上图，上图的是概率前四。
- 无历史点的腿**整条剔除**（不画空线、不占图例位与配色槽）。

### PredictionOrderBook
**一个 `OutcomeToken`** 的盘口 ladder 读模型 + 可视投影。
- **identity = `clobTokenId`：per-token，不是 per-market。** Yes / No **各有各的一本**（实测互为精确镜像，但读端各取各的、不做镜像推导——守「两侧价都取真实 token 价」的既有教条）。
  - ⚠️ **`Prediction*` 前缀会把人误导成 per-market**——这是刻意接受的命名小谎，靠本表消歧（先例：`PredictionMarket` 与 perps `PerpMarket` 同名不同义，也是靠本表消歧）。
- **两侧皆「最优价优先」**：协议原始序（bids 升 / asks 降、最优价在**末档**）的怪癖已在 ACL 边界一次性归一，domain 及下游永不再碰。
- **TOTAL = 从最优价起【累计】notional**（Σ price×shares），**不是本档金额**。官方逐档差恰为该档 `price×shares` 坐实。
- **深度条分母 = 该侧【全量】notional**（非显示切片之和），且**两侧分母各自独立、不共享 max**。⇒ 投影必须**先在完整 ladder 上求和、再切片**，顺序不可颠倒。
- **粒度 = 该 market 的真实 tick**（原始档，不聚合）；**价格显示精度从 tick 派生**，不写死。
- **Last** = 最近成交价，以**所选侧**计价，取两侧较新的那笔、来自对侧则取补数 `1−p`。两个来源：WS `last_trade_price` 帧（带 `asset_id` ⇒ 方向自证，毫秒精度）+ Data API `/trades` 的**冷启动种子**（秒精度，ACL 归一为毫秒后比较；**同刻让 WS 赢**——种子精度更粗，同刻判种子胜会顶掉真正更新的那一帧）。两者皆无 → `—`。

#### 盘口取数四态（`BookStatus`）——**四者必须可辨**

| 态 | 语义 | 判据 | 出 Retry？ |
|---|---|---|---|
| `loading` | 首帧未到 | — | — |
| `ready` + 零档 | 该侧**真的没人挂单**（冷清） | `/book` 200 且两侧空 | — |
| `error` | 取数**失败** | 网络 / 5xx / 超时 | ✅ 可重试 |
| `ended` | 该 token 的盘口**已不存在** | **只有 `/book` 的 404** | ❌ 重试一万次也还是 404 |

- 🔴 **`ended` 的判据只有 `/book` 404**——**不是**客户端倒计时，**也不是** Gamma 的 `closed`（实测存在 `closed=false` 而 `/book` 已 404 的组合，两者不同步）。
- 「已到期**未**结算」这一段 `/book` 仍 **200 且有真内容**（结算前堆在 0.99 的清算墙，此时 `bestAsk=null` ⇒ `spread=null`）⇒ **照常渲 ladder**，不属 `ended`。
- `ended` 态**不订阅 WS**、**不播种 `Last`**（`/trades` 对已结算 market 仍返 200 + 陈旧历史，与 `/book` 不同调）。

_Avoid_：拿 `PredictionOrderBook` 当 per-market（它是 per-token）；把 TOTAL 当本档金额；把深度条分母当「显示档之和」或「两侧共享 max」；**拿 REST `/book.last_trade_price` 当某一侧的成交价**（该字段两侧恒同值且**方向不可知**，见 ADR-0065 Addendum 5）；**把「已终结」混进 `error`**（这曾是线上 bug：所有已结算市场都显示「取数失败」+ 一个永远点不成功的 Retry）；**给 `/trades` 传 `asset` 想按 token 过滤**（该参数被静默忽略，返回全站 firehose——见 ADR-0065 Addendum 7）。

### 图形态（ProbabilityChartMode）
按**线数**分派（非按 event kind——multi 事件也可能只剩 2 条活跃腿）：`1 条 = bare`（无图例无末端标签）/ `2 条 = endLabels`（末端跟随标签）/ `3–4 条 = legend`（顶部图例）。官方三形态实测，证据见 `.scratch/prediction-probability-chart/evidence/`。

### `p`（prices-history 的价）
`/prices-history` 每点的 `p` = **裸盘口中价（raw midpoint）**，**非成交价**——官方 schema **未定义**语义，由 spike 实测坐实（[FINDINGS](../../.scratch/prediction-probability-chart/FINDINGS-price-history-semantics.md)）。
- ⚠️ **与 `observedProbability` 不是同一个量**：后者带 10¢ 守卫、宽价差退回成交价。实测宽价差市场上两者可差 **8 倍**（0.1 vs 0.8）。
- ⇒ **禁止把 WS 实时点 append 到 history 序列**（会把两种量拼成一条线）。图的实时性走**定时重拉 + morph**，服务端是 `p` 的唯一真相源。

_Avoid_: 把 `p` 当成交价；把前端展示价的 10¢ 规则套到 `p` 上（官方从未这么说）。

### headlineEvent
落地页首屏突出展示的头条（横幅）= **官方编辑精选层里首个可渲染的 binary/multi**，**不再出现在下方网格里**（同一市场不重复）。选取是个**总函数**（[ADR-0087](../../docs/adr/0087-prediction-trending-featured-layer-and-ended-filter.md) D7）：`first(featured, binary|multi) ?? first(成交量层, binary|multi)`——第二段**不是降级分支**，是函数在「精选层为空数组」这个正常输入上的定义（那一发降级了、或整层被 `ended` 滤空）。updown/game 无横幅正文变体 ⇒ **跳过继续找**，不是放弃；两层都没有 binary/multi 才为 null。
- **`featured`** = Gamma 官方编辑精选的**那一批**（`order=featuredOrder` 的运营手排，今天 20 条）。🔴 **我们现在消费它了**——见 [[Trending 面]]。
- **`headline`** = 从精选层里挑出来上横幅的那**一条**。两者仍是不同的东西（**一批 vs 一条**），只是不再互不相干。
- 🔴 **为什么变**：旧口径是「池序首个可渲染卡」= 24h 量最高那条，而实测首屏 30/100 是已定价死盘、前 20 名占 10 个 ⇒ 头条常年摆一个四条腿全 100% 的事件（横幅那张概率走势图毫无信息量）。官网的差别不是排序算法更好，是**多了一层人工**；那层公开可直连 ⇒ 借它。**这条 glossary 此前写着「我们不声明、不消费 `featured`」，已被 ADR-0087 反掉。**
- ⚠️ **不取「精选层里量最大的」**：那会落回 $1.34M 的 `Israel x Iran ceasefire`——正是四条腿全 100% 那张。**官方的人工序在这一点上比按量挑更准。**
- **代码标识符一个不改**（`HeadlineBanner` / `HeadlineChart` / `projectTrendingView.headline`）：blast radius 不值当，且新定义下 `headline` 这个词仍然准确。
- **UI 徽章仍印 `FEATURED`**：展示语 ≠ 模型语，且现在它比过去更准——那条真的来自官方精选层。

_Avoid_: 拿 `featured`（一批）当 headline（一条）的同义词；把 headline 也塞进网格；靠「拼接后池序首个」自然落到（那会让头条隐式耦合到网格拼接顺序，拼接一改头条静默变）。

### HotTopic
Trending 池里一个**有落地页的主题**及其池内热度——`{ 落点, 池内 24h 成交量, 池内件数 }`（ADR-0086）。
- identity = **落点**（一级分类面，或某面下的一个 facet 档），不是 tag slug：同一 slug 可能同属两个面（实测 9 个，如 `fed-rates` ∈ finance ∩ economics ⇒ 归 finance），归属按 registry 固定序取首个命中，**同一落点只存在一个 HotTopic**。
- **档 slug 若本身就是一级分类（今天只有 `iran`），那个档不参赛**——它该落的页已经有一个候选，且带着那张页自己的成员规则。🔴 不能改成「把落点改写成分类页再按量去重留高的」：`/prediction/iran` 刻意不并父 `iran` tag，那样会让行上印出一个点进去看不到的数（同名 ≠ 同集）。**落点归一，成员规则必须跟着归一。**
- **同台竞争、允许父子同现**：一个 LoL 事件既让 `Esports` 面上榜、也让 `LoL` 档上榜，两行各指各的页（这不是重复——它们是两张不同的落地页）。
- **成员判据 = 该落地页自己的规则**（`union` 取子 tag 并集 / `root-universe` 取父宇宙 / crypto·weather 走各自分类学），**不是「事件带同名 tag」**：实测裸 `sports` tag 在池内 39 件，而 `/prediction/sports` 面按自己的规则只有 11 件。
- **两个量都是「池内」口径**，不是全库——它与落地页上的数字**本就不相等**，这是刻意接受的（ADR-0086 后果节）。
- 🔴 **「热」= 我们排的量，不是官网那个热度**：官网同名栏的排序键是其私有信号（实测第 3 名 $45.4K 排在第 4 名 $10.8M 之上），且其金额用公开 Gamma 复现不出（iran 实测 $13.8M vs 官网 $22.4M）。**别拿官网数字当验收标准。**

_Avoid_: 把 HotTopic 当 tag 的同义词（tag 是它的取数材料，不是它的身份）；拿它的量与落地页的量对账。

### UI 文案里的 “market”（**与领域术语不是一回事**）
壳文案（`N markets matching`、Hot topics 行的 `N markets`）里的 “market” 指的是**领域里的 `PredictionEvent`**，不是 `PredictionMarket`。
- 沿用理由：官网文案同此（首页 “All markets” 数的也是 event），且壳内既有文案早已这么写，改一处 = 制造两套说法。
- **只有展示层能这么说**：`domain` / `application` / `infrastructure` 里 `market` 恒指 `PredictionMarket`（二元腿），命名与类型不许沾这层展示语。

_Avoid_: 在内核层用 “market” 指代 event；在 UI 文案里为了术语纯洁把 event 叫 “events”（与官网、与既有文案两头不一致）。

### paletteIndex
多候选卡某候选在**存活腿**中的原始位次（Gamma 返回顺序，被守卫跳过的腿不占号），用作该候选**稳定的视觉身份**——壳据此取色板色，使「行的色块」与「概率图上它那条线」同色。
- **不是名次、不参与排序**：行按 chance 降序，但取色恒按 paletteIndex。
- 为什么必须绑原始位次：本面接 WS 实时价，概率跳动致**名次交叉是必然事件**；色若绑名次，候选会随行情换色。

_Avoid_: 拿排序后的下标取色。

### Order Draft
用户在下单票据上**尚未提交**的意图草稿：选中侧（token）+ 订单类型 + 限价 + 数量 + 数量单位。
- **不是聚合**：Phase-2a 无写不变量可守（不提交、不签名）→ 只是 headless 状态机 + 纯 calculator 派生。真聚合 `PredictionOrderSession` 随写路径落地（Phase-2b，ADR-0009「每交易 context 一个真聚合」）。
- 限价「用户没碰过」时是**派生**（跟随对齐 tick 后的市价），非 state——否则实时价每跳一次就打断用户输入。
- 限价 state **自带 tokenId**：切侧后旧限价自动失效（拿 Yes 的价挂 No = 直接是钱）。

_Avoid_: 把 Draft 叫 Order（Order 是已提交到 CLOB 的东西，Phase-2b 才有）。

### Prediction Order Ticket
用户围绕一个 `OutcomeToken` 完成一次 BUY 的交互会话：选择意图、确认 buying power 与 tick、满足
Enable Trading 前置条件，并提交到 CLOB。它是壳可消费的**完整下单能力**，不是一张已提交的 Order；
内部以 `Order Draft` 表达尚未提交的输入，以 `PredictionOrderSession` 守写不变量。

_Avoid_: 让壳分别拼账户、余额、tick、Draft、Enable Trading 与提交；把 Ticket 当作 CLOB Order；让
caller 传内部 Order Intent 或自行选择 setup 步骤。

### Order Intent
Draft 的诚实出口 = 可提交时产出的下单意图，字段名对齐 CLOB 线格式，也是 Phase-2b 提交口的 seam。
- `limit` → `price` + `size`（shares）+ `orderType: "GTC"`。
- `market` → `amount`（USDC 金额）；**不带 orderType**——FOK vs FAK 是提交策略、不是草稿决策。

### Order Type（挂单 vs 吃单）
官方语义：**GTC / GTD = limit（挂在盘口）**，**FOK / FAK = market（立即吃掉挂单流动性）**。
- ⚠️ **「market」不是独立订单类型**，是 FOK/FAK 的用法——别按 CEX 心智理解成「另一种价格」。
- 票据的 `Expiration = Never` 即 GTC；GTD（`expiration` = **UTC 秒**、须至少 3 分钟后、且实际提前 1 分钟过期）随 Phase-2b 一起上。
- 🔴 **market 定 FOK**（Phase-2b 提交策略，票 05 定案）：与官网「立即成交或取消」心智一致；**FAK 的部分成交剩余处理是额外状态，YAGNI**。提交经 `createAndPostMarketOrder(…, OrderType.FOK)`；limit 经 `createAndPostOrder(…, OrderType.GTC)`。

### 数量单位不对称（Unit asymmetry）
数量的**原生单位随 orderType × side 翻转**，是三种语义、不是一个字段：
| 模式 | 原生单位 | 官方字段 |
|---|---|---|
| limit（GTC/GTD） | shares | `size` |
| market **buy** | **USDC 金额** | `amount` |
| market **sell** | shares | `amount` |

官方原文：「BUY: specify the dollar amount you want to spend / SELL: specify the number of shares you want to sell.」另一单位在 limit 下是**精确换算**（限价已知），在 market 下只能是**估算**（真实成交吃 ladder）。

_Avoid_: 把 Shares/USD 当成一个自由显示开关。

### Open Order（挂单）
一张**未成交的 resting 限价单**（`PredictionOrder` 读模型，identity = CLOB order id）。My Predictions 的 Orders tab 的行；来源 = CLOB **`getOpenOrders`（L2 鉴权，无公开 endpoint）**，非公开 Data API ⇒ **与 Positions/Position 正交**（一张挂单可存在而无对应持仓）。
- **富化不对称**：CLOB 挂单 DTO 只给 conditionId + tokenId + outcome + 数字，**标题/图标/分类须从 Gamma `/markets` 反查**（Positions 由 Data API 预富化，Orders 不）。缺富化 → 行降级为占位，绝不阻断（挂单是用户真实挂着的钱）。
- **派生**（皆在 entity）：`total` = 限价 × 原始量；`filledFraction` = 已成交 ÷ 原始量；`isUntilCancelled` = GTC/`expiration="0"`（Sigla 只造 GTC ⇒ 恒 until-cancelled；GTD 到期时刻 = **unix 秒 ×1000**）。
- **outcome 是任意字符串**（含队名/Over-Under）⇒ **禁从 label 猜 Yes/No 配色**（同 Position）。
- 🔴 **认证语义**：光列表就要一次解锁签名（derive creds）；**cancel/cancelAll 走 L2 HMAC、零额外签名**（源码坐实；perps 那套 EIP-712 撤单是另一产品）。见 ADR-0071。

### pUSD
Polymarket 的**结算抵押品**：`Polymarket USD`，ERC-20，**6 decimals**，合约 `0xC011a7E12a19f7B1f670d46F03B03f3342E82DFB`（Polygon 137），**1:1 backed by USDC.e**（合约强制，无算法锚）。判官 = [concepts/pusd](https://docs.polymarket.com/concepts/pusd.md)。
- ⚠️ **文档自相矛盾**：[trading/overview](https://docs.polymarket.com/trading/overview.md) 仍写 "Collateral: USDC on Polygon"。**以 pusd 页为准**（实测站 pusd 这边）。
- 账户余额、Cash 卡、到账判据**全部以它计价**。
- **展示用语约定**（领域名恒为 `pUSD`，下面只管**屏幕上印什么**）：
  - **资产面**（My Predictions 的 Cash 卡）→ 标 **`pUSD`**。那里的职责之一就是回答「为什么我的余额不叫 USDC」（PRD user story 15）。
  - **交易面**（下单票据的 Balance 行）→ 标 **`USD`**。那里要回答的是「这单能花多少」，不该在下单前上一堂抵押品课；pUSD 由合约 1:1 backed，口语渲染成 USD 不构成币种误认。
  - **任何面都不得写 `USDC`**（见下 _Avoid_）。
  - 两处后缀不同是**有意的**，不是漂移——别为「统一」把其中一处改掉而不读这三行。
  - 🔴 **禁称 "Sigla Balance"**（充值弹窗头部的稿子原文就是这么写的）：**Sigla 不托管任何资产**——不代发、
    不托管，钱在用户自己的 Polymarket 账户合约里。正确措辞是 **Polymarket balance**（单位 `pUSD`）。
    见 [ADR-0081](../../docs/adr/0081-prediction-deposit-dialog-not-page.md) 决策 7。

_Avoid_: **叫它 USDC**；**用 USDC 余额去量 pUSD 账户**——ADR-0065 I-3 正因此误判（拿 USDC 量 whale 的 proxy 得 0，而其 pUSD 是 12,689,119.11），据此砍掉的 Cash 卡已随 [ADR-0066](../../docs/adr/0066-prediction-deposit-account-model-and-per-venue-funding.md) 复活。也别与 **USDC.e**（`0x2791Bca1…`）混——那是 bridge 的终点、pUSD 的背书物，**不是**账户余额。

### `signer` vs `wallet`（**两者不是一回事**）
- **`signer`** = **出签的 EOA**（壳给的 owner EOA）。
- **`wallet`** = **资金 / 持仓 / 执行的归属账户**（= `PredictionAccount`）。

下单的 `maker` / `signer` / `signatureType` **与充值的收款地址，全部从这一对派生**（官方 `AccountIdentity`；findings §2.2）⇒ 账户模型是充值与 Phase-2b 下单的**共同前置**。

_Avoid_: 把「用户的地址」当成单一概念；拿 signer 当收款目标（**EOA 持有的 pUSD 不算 buying power**）。

### PolymarketWallet（四类，各有 signatureType）
一个 signer **确定性拥有 4 类钱包**（`domain/entities/PolymarketWallet.ts`；推导见 `domain/calculators/polymarketWallets.ts`）：

| kind | signatureType | 说明 |
|---|---|---|
| `eoa` | 0 | signer 自己。需自付 gas，无 relayer。**绝不可作充值收款目标** |
| `poly-proxy` | 1 | 旧 Magic Link 邮箱/Google 用户，**EIP-1167 minimal proxy（45B）** |
| `gnosis-safe` | 2 | 旧 browser wallet 用户 |
| `deposit-wallet-uups` | 3 | **legacy** DepositWallet（POLY_1271）。现行 factory **造不出新的**，只对老用户存在 |
| `deposit-wallet-beacon` | 3 | **新用户官方默认**的 DepositWallet |

**比官方 `WalletType` 多一档**：官方把 BEACON / UUPS 都叫 `DEPOSIT_WALLET`（签名类型确实同为 3），但两者**是不同地址、不同部署年代**，且官方解析规则要按这个区别排序 ⇒ 我们在类型层拆开、到 `signatureType` 再合回去。

_Avoid_: **假设一个 EOA 只有一个钱包**——实测一个真实 EOA **同时持有两个已激活、各自有钱的账户**（Safe 10.00 + UUPS 1.91，findings §3.2）。

### Bridge Address
`POST bridge.polymarket.com/deposit` 分配的**转账目标**（四个地址族：`evm` / `svm` / `tron` / `btc`；**所有 EVM 链共用同一个 EVM 地址**）。**幂等**——同一账户重复调返回相同地址。

🔴 **它 ≠ 账户地址，两者在类型层面不可互换**（`BridgeAddress` branded 类型，brand 只在 ACL mapper 铸造）：
- **账户地址**语义 = 「**你的钱在这里**」（余额 / 持仓的查询主体）；
- **bridge 地址**语义 = 「**转账到这里**」（钱只从这儿过一道，**查它的余额毫无意义**）。

两者在自然语言里**长得一模一样**（都是 42 字符 hex）——设计者本人在实测出「传错地址=静默丢钱」并写进 PRD 的**同一天**仍搞混过一次（findings §7.5）。**人和 LLM 都无法靠记忆区分，只有类型能。**

_Avoid_: 与 `PolymarketWallet` 混用；把它当作持仓 / 余额的查询主体；`GET /status/{…}` 传成账户地址（会得到一个「什么都没发生」的空响应，而那与「真的还没到账」**在数据上无法区分**）；**以为它能像账户地址那样本地推导出来**——账户地址是从 owner EOA 客户端 CREATE2 **派生**（离线可算、幂等），bridge 地址是拿账户地址去 bridge 服务端**分配**换来的，**客户端算不出，唯一取法是 `POST /deposit`**（因幂等 ⇒ `staleTime: Infinity` 每账户每会话只取一次，见 `useDepositAddresses`）。

### PredictionAccount
我们读取其持仓 / 活动、并作为充值收款目标的那个 **Polymarket 账户**——即**持有该用户 outcome token（ERC1155）与 pUSD 的地址**。实现 = `PolymarketWallet` + 链上状态（`deployed` / `pusdBalance`）。
- **账户是复数**：`usePredictionAccount` 产出**集合**（`accounts` 全集 + `active` + `otherFunded`），不是单值。`active` 照官方 `resolveRequestedWallet` 顺序：**已部署的 legacy UUPS > BEACON**。见 [ADR-0066](../../docs/adr/0066-prediction-deposit-account-model-and-per-venue-funding.md) 决策 1。
- ⚠️ **不叫 `depositWallet`**：那特指 type 3，而集合里还有 EOA / Safe / Proxy 三类。
- ⚠️ **不叫 `proxyWallet`**：与官方 type-1 `POLY_PROXY` 仅差大小写，必被误读成那个特指类型。
- **`user` 参数接受任意地址**（实测：vitalik 的纯 EOA 也能查出持仓）⇒ 「该传 EOA 还是 proxy」是**错误的问题**，真问题是「token 存在哪」——答案是**官方规则选出的 active 账户**（票 03 已据此接通 seam）。
- ⚠️ **`deployed` 与 `pusdBalance` 是两个独立事实**：pUSD 是 ERC-20，余额只是合约里一条记录 ⇒ **未部署的地址照样持有它**（B 档实测：$2.2 落在一个未部署的 BEACON 上）。**别互相推断。**

_Avoid_: 拿 `PredictionAccount` 当「钱包类型」的同义词；假设它一定是合约；假设它只有一个。

### `proxyWallet`（响应字段，**是个回显、不是事实**）
Data API 各响应回显的 `proxyWallet` 字段 = **查询参数 `user` 的纯回显**，**不是服务端告知的任何事实**。
- 实测三次 `echoed == queried`，含 `0x…0001` 这种明显非 proxy 的地址——**它连「这地址是个 proxy」都不保证**。
- ⇒ ACL 边界**必须**改名为 `PredictionAccount`，下游永不见此字段（先例：`clobTokenId` 在响应里叫 `asset`，同样在边界改回）。

⚠️ **措辞订正**（原文写「`proxyWallet` 是个谎」，会让人误以为 **proxy 钱包不存在**）：**type-1 `POLY_PROXY` 是真实存在的钱包类型** —— 仓库 `.env.example` 里那个 whale `0x204f72f3…` **本身就是一个**（45 字节 EIP-1167，implementation 与 SDK 的 `proxyImplementation` **逐字节一致**，持有全网 2.19% pUSD）。**是谎的是这个「字段」，不是这个「钱包类型」。**

_Avoid_: 拿它当「用户的 proxy 地址」读；拿它区分 EOA / 合约；据此以为 POLY_PROXY 不存在。

### Enable Trading（下单前置门）
用户在 Sigla 下**第一单**之前必须完成一次的**账户 setup**。官网同名弹窗画的是**三步**（Deploy Wallet / Enable Trading / Approve Tokens）——**在 Sigla 只有两步**。

🔴 **判据是「这一步的状态存活多久」，不是「官网画了几步」**：

| 步骤 | 状态属于 | 在门里？ |
|---|---|---|
| **Deposit Wallet Deployment** | **账户**（链上，永久，跨会话） | ✅ |
| **Trading Approvals** | **账户**（链上，永久，跨会话） | ✅ |
| **L2 Credentials**（官网那步叫 "Enable Trading"） | **会话**（内存，冷启动即失） | ❌ **沉进提交路径惰性 derive** |

**官网能把第三步画成一次性，是因为他们存了 creds；我们刻意不存**（ADR-0065 E-2：HMAC secret 落 localStorage = XSS 泄漏面）⇒ 画进一次性清单，这清单做完之后下次打开还亮着。见 [ADR-0067](../../docs/adr/0067-prediction-enable-trading-gate-and-sdk-risk-tiering.md) 决策 1。

_Avoid_: 照官网抄三步；把 L2 creds 当 checklist item；**把这个门跟充值绑一起**——充值**全程零签名、不过此门**（ADR-0066），两者唯一的关系是「都需要一个 active 账户」。

### Deposit Wallet Deployment（部署）
把 active 账户（type 3，BEACON 或 legacy UUPS）**真正部署到链上**。经 relayer `WALLET-CREATE`，**Polymarket 出 gas**，且 **payload 里没有签名字段**（官方原话："There is no user signature field in this payload"）⇒ **零签名**，按钮叫 Deploy 不叫 Sign。

- ⚠️ **`deployed` 与「有钱」是两个独立事实**（见 §PredictionAccount）——未部署的地址照样持有 pUSD。**部署是下单的前置，不是收钱的前置。**
- ⚠️ **查询必须显式带 `type=WALLET`**：`GET relayer-v2.polymarket.com/deployed?address=…&type=WALLET`（免鉴权 GET，**一个裸 fetch 即可**）。**`type` 缺省是 `SAFE` 不是「任意」**——漏传 = 在问另一种钱包存不存在。
- ⚠️ **不能信 `STATE_MINED` 或 `/deployed` 的第一个 true**：relayer 的 registry 更新**滞后于 mined**，抢跑报 "wallet registration error" ⇒ 必须 poll 到 **`STATE_CONFIRMED`**。
- **legacy UUPS 造不出新的**（现行 factory 只造 BEACON）⇒ 若 active 是 UUPS，它按定义**已部署**（`selectActiveAccount` 选它的前提就是 deployed），这一步自动跳过。

_Avoid_: 拿 `deployed` 推断有没有钱（或反之）；漏传 `type`；信第一个 true。

### Trading Approvals（授权）
active 账户对 Polymarket 各撮合/适配合约的 pUSD `approve` + outcome token（ERC-1155）`setApprovalForAll`。经 relayer **gasless 批** ⇒ 折成**一次 EIP-712 Batch 签名**。

🔴 **授权必须由 deposit wallet 发出，不是 owner EOA**（官方原话："approvals must be made **from the deposit wallet**, not from the owner EOA"）——EOA 的 `approve()` **不授权 deposit wallet 的花费**。
- 🔴 **官方文档从不公布权威清单**，且清单**在长** ⇒ 交给 SDK 的链上 diff（只补缺的、一个不缺连签名都不弹），**不自建子集**。见 [ADR-0067](../../docs/adr/0067-prediction-enable-trading-gate-and-sdk-risk-tiering.md) 决策 4。
- 🔴 **approve 后必须调 `GET /balance-allowance/update`（`signature_type=3`）**同步 CLOB 缓存，否则下单报 **"not enough balance"**——一个把授权问题伪装成余额问题的错误。

_Avoid_: 从 EOA 发 approve；照 `gasless` 文档页那个示例抄（**它 approve 的是 CTF，那是 split/merge 用途、不是交易集**）；拿 `/balance-allowance` 当「用户 setup 完没」的判据——**它是 CLOB 侧缓存，答的是「我下一单会不会过」**。

### L2 Credentials（会话状态）
`{ key, secret, passphrase }` 三元组。L1 EIP-712 签 `ClobAuth`（domain `ClobAuthDomain` / v1 / chainId 137，**无 `verifyingContract`**）换取，之后每个写请求带 5 个 `POLY_*` header（`POLY_SIGNATURE` 是 **HMAC-SHA256**）。

- 🔴 **下单必须有它**——L1 与 L2 **两层都要**，不是二选一：官方明写「Even with L2 authentication headers, methods that create user orders still require the user to sign the order payload」。⇒ 冷启动首单 = **L1 auth 签名 + order 签名两次**（embedded 钱包下不可见；外部钱包下两次弹窗）。
- **它没有可丢的状态**：同 `nonce`（缺省 `0`，是**用户选的 key 槽位**、不是防重放计数器）必得同一份 creds ⇒ **随时可重新 derive、不必持久化**。
- **只存内存**（ADR-0065 E-2）。

_Avoid_: 把它当 checklist item（见 §Enable Trading）；落盘；以为有了它就能下单（order payload 仍要单独签）。

### Builder API key vs builderCode（两把 builder 东西，**别混**）
名字都带 "builder"、都关乎「Sigla 作为 builder 从 Polymarket 赚 fee」，但**是两样不同的东西、走两条路、机密性相反**：

| | **builderCode** | **Builder API key**（`POLY_BUILDER_*`） |
|---|---|---|
| 是什么 | 一个 **bytes32 归因码** | `{ key, secret, passphrase }` 三元组 |
| 从哪来 | `polymarket.com/settings?tab=builder` 复制 | 用 builder 钱包私钥经 CLOB `/auth/builder-api-key` **铸** |
| 机密性 | **公开**（上链、进 `OrderFilled` 事件）⇒ 可入库、可进 bundle | **机密** ⇒ 只留服务端（CF Worker `env` / `.dev.vars`），永不进 bundle |
| 用途 | 落**每笔 order struct 的 `builder` 字段**赚 fee | HMAC 签 **gasless setup**（deploy/approve）请求鉴权（`remoteBuilderSigning`，ADR-0068） |
| 挂法 | client 构造级 `builderConfig`（**非** per-call 参数） | Worker `/api/builder/v1/sign` 每请求现签 |

🔴 **两者必须同属一把 builder 钱包身份**：`getBuilderTrades()`（第 5 项验收用 API key 的 creds 查）只返回**该 builder 的 code** 归因的成交 ⇒ 若 order 挂的 `builderCode` 与铸 API key 的钱包不是同一把，成交明明归因成功、却在错误的地方查、**看不到** = 假失败。

_Avoid_: 把两者当一回事（正是「`VITE_POLYMARKET_BUILDER_CODE` 从没接进 vite」这个 bug 的病根）；把 `builderCode` 当密钥藏进 Worker；把 API key 写进 order struct；以为配了 `POLY_BUILDER_*` 就有归因（那只签 setup，order 归因还得单独配 `builderCode`）。

### Supported Asset
bridge 支持的「一条链上的一个可充值资产」（`GET /supported-assets`；实测 **220 个资产 / 13 条链**）。

🔴 **零硬编码**：链清单 / 资产表 / 最小充值额**全部实时拉**——官方原话「Always call `/supported-assets` for the current list before initiating a deposit」，且文档在这些「可枚举的事实」上**系统性落后于实现**（15 vs 13 条链、Ethereum 最小额 $7 vs **$5**、字段 `tvm` vs **`tron`**；findings §7）。
- ⚠️ **`chainId` 恒为字符串、永不转 number**（Solana 是 `1151111081099710`、Bitcoin 是伪 id `8253038`）。
- **链 → 地址族的映射是本地表**（`bridgeFamilyOfChain`）：`/supported-assets` **不说某链该用哪个地址族**，且**代币地址格式不可用作判据**——实测 Solana 的 SOL 与 Bitcoin 的 BTC **都**用 EVM 哨兵地址 `0xEeee…EEeE` 表示原生币。未知链默认落 `evm`，由 `pnpm polymarket:drift` 探针的地址族金丝雀兜底。

_Avoid_: 硬编码链清单 / 最小额；照文档写 `tvm`；把 `chainId` 当数字。

### Bridge Selection
用户「钱从哪条链的哪个币过桥」的意图，= 一个 **`(token, chain)` 二元组**（`{ symbol, chainId }`）。
**充值与提现共用同一个概念**（充值 = 从哪打进来、提现 = 收到哪条链的哪个币）——同一张表、同一条不变量、
同样两组分组语义，故 2026-07-24 由 `Deposit Selection` 更名（[ADR-0082](../../docs/adr/0082-prediction-withdraw-two-step-single-signature.md) 决策 16）。
提现侧唯一的差别是喂进去的资产表被收窄成 **EVM-only**，规则一字不改。

🔴 **不变量**：一个 Bridge Selection **恒对应 `/supported-assets` 里真实存在的一行**——即「该链确实收该币」。
维护这条不变量的是 domain 纯函数 `reconcileBridgeSelection`（React-free、零 I/O）：它吃资产全集 + 当前意图，
吐一个**保证合法**的二元组。改币时当前链不收该币 → 跳到支持该币的第一条链；改链时该链不收当前币 →
换成该链上的 USDC（无 USDC 则取该链响应顺序第一个资产）。

⚠️ **归一化是领域规则，不是渲染细节**——这条分派逻辑若散进壳，就是「Up/Down ≠ Yes/No」那类在本 context
复发过三次的老病。壳只调不写。

⚠️ **选币不改收款地址**：地址只由链的**地址族**决定（§Bridge Address），币只是筛选器。

_Avoid_: 在组件里手写「这个币在这条链上吗」；把 selection 当成两个互不相干的独立 state（那正是非法组合的来源）；
**照抄充值侧的链档附注到提现侧**——`minCheckoutUsd` 是**充值**下限，用在提现侧无任何凭据（ADR-0082 决策 13）。

### Withdrawal Destination
「钱要去哪」的**三元组**：`{ chainId, tokenAddress, recipient }`（目标链 + 目标币合约 + **用户手填的**收款地址）。
`POST bridge.polymarket.com/withdraw` 就是拿它换一个提现中转地址（`WithdrawalAddress`）的。

🔴 **提现地址与这个三元组一一绑定**：三项任何一项变了，上一次申请来的地址即作废。故它**永不进 UI 状态**
——点 CTA 那一刻才申请、拿到立即转账，只活在一次提交动作的作用域内（`application/executeWithdrawal.ts`）。
官方也明令 "Do not pre-generate withdrawal addresses."（[trading/bridge/withdraw](https://docs.polymarket.com/trading/bridge/withdraw.md)）
——但**更强的理由是结构性的**：地址在状态里活一秒，就有「用户改了链、钱按旧地址走」的漂移窗口。
用构造消灭这类 bug，不是加守卫防它。见 [ADR-0082](../../docs/adr/0082-prediction-withdraw-two-step-single-signature.md) 决策 6。

🔴 `WithdrawalAddress` 与 `BridgeAddress`（充值地址）**类型层面不可互换**，尽管两者都是 42 字符 hex、
都由同一个 bridge 分配：把充值地址当提现目标 = 把钱转到「别人往你这儿打钱的入口」上。
两个 brand 各自只在自己的 ACL mapper 铸造。

_Avoid_: 把它拆成三个独立 state；缓存/复用上一次的提现地址；预先申请。

### Collateral Offramp
pUSD 出金的链上路径：pUSD **解包**成 USDC.e，再经 **Uniswap v3 池**换成目标币，最后由桥送到目标链。
官方两条硬警告（不是我们编的）：① 池子**可能枯竭** —— 提现失败时可拆小额或等池子再平衡；
② 大额（**> $50,000**）建议拆单或走第三方桥。⇒ UI 上 > $50k 显示官方那条拆单建议原文。

### 提现 vs 充值：四条非对称（**最容易被照搬出错的一节**）
| | 充值 | 提现 |
|---|---|---|
| 签名 | **零签名**（钱是用户从外面打进来的） | **一次 EIP-712**（要从他的账户合约里转出去，走 relayer） |
| 地址幂等性 | **幂等**、可预先申请、可长期展示 | **与目的地绑定**、官方明令**不许预生成** |
| 收款地址由谁给 | **我们**显示的，错不了 | **用户手填的，填错 = 钱不可逆地没了**（故 v1 只放 EVM：有 EIP-55 可校验） |
| `/status` 可信度 | 🔴 **不可信**（腿的终点是 USDC.e，还差包装成 pUSD 那步 ⇒ 到账判据只能读链上 pUSD 余额） | 🔴 **可信**（终点就是用户填的目的地 ⇒ 它正是完成判据） |

⚠️ **最后一行最重要**：充值侧「不信 `/status`」是一条写得很显眼的结论，照搬到提现侧就会把一个可信的
事实源弃之不用。反过来把提现侧的「信 `/status`」搬回充值侧，则会在包装步失败时**谎报到账**。

_Avoid_: 把两条路径的任何一条结论「顺手」搬到另一条上而不先读这张表。

### PredictionPosition
**一个 `OutcomeToken` 上的持仓**读模型（Data API `/positions` 的一行）。
- **identity = `asset`（= `clobTokenId`）：per-token，不是 per-market。** 同一 market 的 Yes / No 各是**独立的一行**。
  - ⚠️ 同 `PredictionOrderBook`，`Prediction*` 前缀会把人误导成 per-market——**刻意接受的命名小谎，靠本表消歧**。
- 边界归一化投影（**全部数值线上是 JSON float** ⇒ `safeBN` 归一为 BigNumber）：
  - `size` 当前持有份额 / `totalBought` **累计买入**（**二者不等**：卖出后 `size < totalBought`，实测 23/500 行）。
  - `initialValue` = **权威成本**；`avgPrice` 是 **4dp 展示值**，⚠️ **禁用它反算成本**（实测 346/500 行 `size × avgPrice ≠ initialValue`）。
  - `currentValue` ≡ `size × curPrice`（实测 500/500 恒等）。
  - `redeemable` 已结算可兑付 / `mergeable` Yes+No 可合回 USDC（**读端不消费**）。
- `outcome` label 是**任意字符串**（实测含 `Over`/`Under`/队名）⇒ **禁从 label 猜 Yes/No 配色**（沿 §OutcomeToken）。

_Avoid_: 当成 per-market 持仓；拿 `avgPrice × size` 当成本；假设 `size == totalBought`。

### curPrice（持仓的标记价）
`PredictionPosition` 的当前价 = **裸盘口中价（raw midpoint）**——**实测坐实**（6 个 asset 比对 CLOB：**6/6 命中 `/midpoint`、0/6 命中 `/last-trade-price`**），官方 schema **未定义**其语义。
- ⇒ **与 §`p` 是同一个量族**，那条教条在此**同样成立**：`currentValue` / `cashPnl` 全部**按中价标记** ⇒ **禁止拿 WS 成交帧本地重算市值**（会把「中价口径的盈亏」与「成交价口径的市值」拼成一行互相矛盾的数）。实时性走**定时重拉**。

_Avoid_: 把 `curPrice` 当成交价；拿实时成交帧覆盖 `currentValue`。

### cashPnl / percentPnl（未实现盈亏）
- `cashPnl` ≡ `currentValue − initialValue`（实测 500/500 恒等）⇒ **纯未实现盈亏，不含已实现**（已实现在 `realizedPnl`）。
- 🔴 **`percentPnl` 的单位是「百分数」不是分数**：`-0.9228` 意即 **-0.9228%**（实测 `percentPnl ≡ 100 × cashPnl ÷ initialValue`）。**当分数用再 ×100 会放大 100 倍。**
- `percentRealizedPnl` 与 `percentPnl` **是不同的量**（实测 213/500 行不等）。

_Avoid_: 把 `percentPnl` 当 0..1 的分数；以为 `cashPnl` 含已实现。

### PredictionPositionsSummary
`PredictionAccount` 全部 `PredictionPosition` 的聚合（喂统计卡）：`Σ currentValue` / `Σ cashPnl`（%= `Σ cashPnl ÷ Σ initialValue`）/ `Σ realizedPnl`。
- **刻意不叫 `Portfolio`**：① 它**不含现金**——含现金的那个量今天叫 §Prediction Portfolio，是另一条口径；② `contexts/portfolio` 是另一个 context，**决策 4 明写「不并 portfolio」**，占名会诱导将来的人去合并。
  ⚠️ 这一条**旧理由已作废**：原写「Cash 要 L2 鉴权、Phase-2b 才有」——pUSD 余额链上 `balanceOf` 免鉴权、任意地址可查（ADR-0065 Addendum 19）。今天不叫 portfolio 是因为**口径不同**，不是因为拿不到现金。
- **市值只认 `Σ currentValue`、不调 `/value`**：一个数一个源（`/value` 是第二真相源，迟早与行内数打架）。

_Avoid_: 叫它 portfolio；往里塞 Cash。

### Prediction Portfolio
`positionValue + cash` = 「这个 `PredictionAccount` 一共有多少」。落点 `projectPredictionPortfolio`（`application/positionsSummary.ts`），消费方 = prediction 顶栏账户下拉。
- 🔴 **本仓自算的口径，官方没有**：Polymarket 无「持仓 + 现金」合计端点（`/value` 返的就是持仓市值，与 `positionValue` **同数**）。两个加数各自都是我们本来就诚实展示的量，合起来不构成编造——但它是**新口径**，唯一定义处就是那个函数。
- 🔴 **两个加数异源异时刻**（Data API `/positions` / 链上 pUSD `balanceOf`）⇒ **缺任一返 `null`**，壳渲 `—`；**不得回落成 `positionValue`**——回落出来的数在有现金的账户上看着完全正常（只是偏小），没有任何一层会报错。
- `cash` 为 **0 是真值**（账户就是没钱），照常参与相加；只有 `null` 才是缺失。
- **mine 面的统计卡刻意仍不出这张卡**（Addendum 19 记账）——本口径当前只服务顶栏下拉。

_Avoid_: 拿它当官方口径引证；缺现金时用 `positionValue` 顶上；与 `contexts/portfolio`（HL 侧）混为一谈。

### PredictionActivity
`PredictionAccount` 的一条活动记录（Data API `/activity` 的一行）。**12 种 `type`，字段形状极不均质**（官方未写明，以下为实测）：
- `TRADE` — 唯一字段齐全的 type（`price` / `side` / `outcome` / `asset` 俱全）。
- `REDEEM` / `MERGE` — **无 `outcome` / `price` / `asset`**（只有 `conditionId` + `outcomeIndex`）⇒ 无法显示 Yes/No、无法定位 token。`REDEEM` 可 `size`=`usdcSize`=**0**（输家侧兑付 $0，**合法行非脏数据**）。
- `REWARD` / `MAKER_REBATE` / `TAKER_REBATE` — **连 `title` / `conditionId` 都没有** ⇒ **账户级入账、无市场**。
- `SPLIT` / `CONVERSION` / `YIELD` / `REFERRAL_REWARD` — enum 合法但**无样本** ⇒ **不为没见过的形状写排版**，走通用兜底行。
- `DEPOSIT` / `WITHDRAWAL` — enum 合法但 **30+ 地址扫描 0 命中**，见 §Phase-2c 边界。
- 🔴 **`isCombo` 文档有、真实响应里 absent**（2000/2000 行）⇒ 禁止依赖。反向：**`eventId` 响应里有、spec 没列**。
- **源用 `/activity` 而非 `/trades`**：后者 `takerOnly` **默认 true**，**静默隐藏 maker 成交**，且无 SPLIT/MERGE/REDEEM。

_Avoid_: 假设每种 type 都有 market / price；读 `isCombo`。

### PredictionEventTrade
`PredictionEvent` 所辖任一 market 的一条公开成交参与者记录；同一链上 transaction 可有多条记录（maker / taker、互补 outcome 或多个 maker fill），`transactionHash` 只标识 transaction group、不是唯一 row id。它属于 event-scoped all-participant 成交流，不属于任何 `PredictionAccount` 的生命周期活动；滚动系列的每个窗口是独立 event，成交不得跨窗口聚合。

_Avoid_: 叫作 `PredictionActivity`；混入 REDEEM、MERGE、奖励或充值等账户活动；压成 taker-only；把 `transactionHash` 或客户端指纹冒充唯一成交 id；按 series 聚合多个窗口。

### Tick Size
一个 market 的最小价格变动单位，**per-market 运行时事实、必取不可假设**（`GET /tick-size?token_id=…` → `minimum_tick_size`）。
- 官方取值含 `0.1 / 0.01 / 0.001 / 0.0001`，**且实测存在 `0.0025`**（World Cup to-advance / moneyline / spreads / totals）——连官方 SDK 的 `TickSize` 联合类型都没覆盖它 ⇒ **禁字面量联合类型 / 常量表**，只认运行时值。
- 官方警告：「if the tick size changes and you continue using the old tick size, your orders will be rejected」⇒ 拿不到 tick 时**绝不回退硬编码 0.01**，而是判限价不合法。
- 合法价区间的**开闭官方未写明**（只说 priced between $0.00 and $1.00）→ 现取保守 `[tick, 1 − tick]`，标记待 spike 实测（ADR-0065 Addendum 3）。

### toWin / cost
写端派生（全程 BigNumber）：`cost = shares × 价`；`toWin = shares × $1`（赢家每股恰兑 $1，CTF 全额抵押的直接推论）。
- market 下两者均为**估算**（`estimated` 标记），UI 必须标明，不得冒充确定值。
- **不含手续费**：v2 费在**链上撮合时**收、**maker 零费只 taker 付**、且成交前 maker/taker 身份不可知；费率曲线参数（`fd.e` exponent）在公式中的位置官方未写明 ⇒ Phase-2a 不渲染费用数字（渲了就是臆测）。

### 不归一化（No-normalization boundary）
多候选卡各行的 Yes 价是**各自独立**的隐含概率，**可能不和为 100%**（市场未必被套利对齐；实测 World Cup Winner 各队 Yes 价和 ≠ 1）。读端**按实显示、不强行归一**（归一 = 杜撰）——沿续 outcome 同一钦定边界。negRisk 是写 / 结算结构，读端不碰。

_Avoid_: 把多候选各行百分比 rescale 到和为 100。

### Stringified-JSON 边界
Gamma market 的 `outcomes` / `clobTokenIds` / `outcomePrices` schema 标 `string`，实为 **JSON 字符串化的数组**（Polymarket quirk，实测 `'["Yes", "No"]'`）。防腐边界 mapper 一次性 `JSON.parse` + 按 index 对齐（`outcomes[i] ↔ clobTokenIds[i] ↔ outcomePrices[i]`），下游永不再碰此怪癖。malformed / null → `safeBN` 兜底 0 + 空数组守卫。

### Market Lifecycle（一条腿的三态）
一条腿（market）此刻处于三态之一，决定详情页侧栏给下单票据还是结束卡：

| 态 | 含义 | 判据 |
|---|---|---|
| `open` | 还能下单 | 下面两条都不成立 |
| `awaitingResolution` | 交易已终结、结果尚未落地 | **仅 updown**：窗口 `awaiting`（代理挂时退到盘口已终结） |
| `resolved` | 结果已定 | updown：窗口 `settled`；其余：该腿 `closed` |

- **判据挂在腿上，不在事件上**：multi 事件里单腿可以先结算（World Cup 淘汰候选 `closed:true` 而事件仍开着）。
- **updown 以窗口事实优先**：官网实测在窗口结束 55 秒时就给出结果，彼时 UMA 尚未裁决、CLOB 还在收单。裁决一旦落地则以裁决为准——赔付按 token 结算，那才是钱的真相。
- 🔴 **`endDate` 不是判据**（三态一条都不用它）。官方文档定义它是「market **eligible for** resolution」的时刻；实测普通盘过 endDate 19 分钟仍在正常收单。
- 🔴 **`acceptingOrders` / `enable_order_book` 也不是判据**——实测滞后：盘口已 404 两分半，这两个 flag 仍写 `true`。本仓**刻意不收这两个字段**。
- 🔴 **binary/multi 没有 `awaitingResolution`**：那段间隔只在 updown 上被观测到，普通盘无证据；为它订盘口要给每个详情页加三发请求（ADR-0065 A-11.2）。

_Avoid_: 拿 endDate / 客户端倒计时判「结束了没」；拿 `acceptingOrders` 当收单闸。

### Winner（赢家）
已 `resolved` 的腿上，价**恰为 1** 的那一侧。输家恰为 0（[docs](https://docs.polymarket.com/concepts/resolution)：winning tokens redeemable for \$1.00, losing tokens worthless）。
- **只在 `resolved` 时解读**：未裁决时 0.985 也很像赢家，但那是市场定价不是结果（实测窗口结束前一刻两侧就是 0.985 / 0.015）。
- 两侧都不是 1（含 50-50 裁决、缺价）→ **无赢家**，UI 显 `—`，不猜。
- 赢家的展示词一律取该 token 自己的 `label`（实测出现过 `70k` / `Yes` / `Up`），**不硬编码 Yes/No**（见 §isYesNo）。

### Tradeable predicate（crypto surface 的 live 判据）
「这个市场此刻真能下单吗」= `active && !closed && endDate > now`。crypto surface 的 count / grid / LIVE 徽全部从它派生（`selectLiveMarkets`，[ADR-0074](../../docs/adr/0074-prediction-crypto-live-window-counting-model.md)）。
- **判据只有 `endDate`**：Gamma 里僵尸窗口就是 `active:true/closed:false`，`acceptingOrders` 对所有未来窗口也全 `true`——三者都区分不了「当前 live」，唯一信号是 endDate（findings/03 字段级坐实）。
- 无 `endDate` 的事件**保留**（无法证伪已结束，保守）；但 LIVE 徽只在**有正证据**（未来 endDate）时亮，与倒计时同源（票 11）。

### Live instance（当前 live 实例）
滚动系列此刻**唯一**可下单的那个窗口。Gamma 里一个系列同时有大量未来预建窗口 + 已过期僵尸窗口，官网只显当前实例（5M → 每资产一条 = 7）。判据 = 该系列里 `endDate > now` 中 **endDate 最早**的那条。

### Rolling series（滚动系列）
cadence ∈ `{5M, 15M, 1H, 4h}`（`ROLLING_CADENCE_SLUGS`）的 up/down 系列——同刻仅一个 live 实例，须 collapse。分组键 = **`seriesSlug`**（如 `"btc-up-or-down-5m"`），比 coin tag 稳（HYPE 无 curated coin tag 但有 seriesSlug）。粗 cadence（daily+）**不**属此列：多窗口并存、不 collapse。

### 标的资产（asset）
一个 crypto 事件**讲的是哪个币**（BTC / ETH / SOL / XRP / DOGE / HYPE / BNB / MSTR）。与 [[Facet surface（facet 浏览面）]] 的 coin facet 档**不是一回事**：coin facet 是「侧栏有哪几档可点」的策展清单，asset 是「这条盘的标的」这个领域事实——HYPE 是 asset 但不是 curated coin 档。
识别信号有三个且**都不完备**，故按 **coin tag → event slug → seriesSlug** 逐级降解（[ADR-0079](../../docs/adr/0079-prediction-rolling-surface-curated-asset-order.md)）：coin tag 最准但**实测缺席于 HYPE 的 updown 事件**；slug 段能兜住 HYPE 但会被散文标题误伤（`will-microstrategy-…-selling-any-bitcoin-…` 含 `-bitcoin-` 却是 MSTR 的盘）。同一资产在不同系列上**既写 ticker 也写全名**（`sol-up-or-down-4h` vs `solana-up-or-down-hourly`），故别名两种形态都得认。

### Curated asset order（滚动面的资产序）
[[Rolling series（滚动系列）]] 四档（5M/15M/1H/4h）网格的卡片顺序 = **一份固定的资产名单序**（BTC→ETH→SOL→XRP→DOGE→HYPE→BNB），不在名单上的资产沉底。**刻意不按成交量排**：滚动面的每张卡都是 [[Live instance（当前 live 实例）]]，其 24h 成交量每个窗口从 0 重新累积，拿它排序等于让顺序每几分钟抖一次。粗 cadence（daily+）无此问题，仍按成交量排。名单照抄官方前端常量（[ADR-0079](../../docs/adr/0079-prediction-rolling-surface-curated-asset-order.md) 附证据链与失效模式）。

### Zombie window（僵尸窗口）
Gamma 里 `active:true / closed:false` 但 `endDate` 早已过去（实测有 7 个月前的）、从未被 resolve 的过期窗口。不加 `end_date_min=now` 过滤，工作集会被它们灌爆（5M count 165 vs 官方 7 的一半病根，另一半是没 collapse）。`selectLiveMarkets` 的 tradeable predicate 兜底剔除。

### Window instance（窗口实例）
> 本条与下面五条（[[Instance strip（窗口切换条）]] / [[Strip viewport（视口）]] / [[Viewport origin（视口原点）]] / [[Anchor instance（锚实例）]] / [[Window slug codec]]）**与上面 ADR-0074 那四条同族**——[[Rolling series（滚动系列）]] / [[Live instance（当前 live 实例）]] / [[Zombie window（僵尸窗口）]] / [[Tradeable predicate（crypto surface 的 live 判据）]] 描述「滚动面上此刻能交易的是哪一格」，这六条描述「一条时间轴上有哪些格、怎么在格之间走」。定案见 [ADR-0065](../../docs/adr/0065-prediction-polymarket-context-integration.md) Addendum 10（`Strip viewport` / `Viewport origin` 与 `Anchor instance` 的语义收窄在其 2026-08-02 补记 A-10.3）。

[[Rolling series（滚动系列）]] 里**一个具体的窗口** = 一个 gamma event = 一个 slug。与 [[Live instance（当前 live 实例）]] 的关系：live instance 是「此刻恰好可下单的那个 window instance」，同刻唯一；window instance 是整条时间轴上的任意一格（含已结算的、[[Zombie window（僵尸窗口）]]、以及尚未开盘的未来窗）。identity = slug（**不是** event id——导航与批量取数全按 slug 走，见 [[Window slug codec]]）。
⚠️ **射程比 [[Rolling series（滚动系列）]] 宽一档**：有窗口语义的**五档**（`5M`/`15M`/`1H`/`4h`/`daily`）都有 window instance，而 `daily` 按上面那条定义不属 Rolling series（它多窗口并存、浏览面不 collapse）。两条不冲突——collapse 射程与「时间轴上有哪些格」是两个问题。`weekly` 及更粗的档**没有窗口长度定义**，无 window instance 也无 [[Instance strip（窗口切换条）]]。
每格自带独立 `conditionId` / token / 盘口 / 票据 ⇒ 切窗 = 路由导航，**不是页内 state 切换**（[ADR-0065](../../docs/adr/0065-prediction-polymarket-context-integration.md) Addendum 10 A-10.1，PRD D1）。

### Instance strip（窗口切换条）
crypto up/down 详情页图表下方那条**横向窗口导航条**：[[Viewport origin（视口原点）]] 附近若干 [[Window instance（窗口实例）]] 的胜负 pill（左段 4 个，绿↑/红↓，`-6 · -5 · -4 · -3`）+ 时间 chip（右段 4 个，`-2 · -1 · 原点 · +1`）+ `Past▾` / `More▾` 两个下拉。
- 🔴 **四段切片的基准是 [[Viewport origin（视口原点）]]，不是 [[Anchor instance（锚实例）]]**（[ADR-0065](../../docs/adr/0065-prediction-polymarket-context-integration.md) Addendum 10 A-10.3，supersedes 旧 D8a/D8c）：点一格**只移高亮、行零位移**。高亮判据是**逐格比对锚 slug**，不是「取第 3 格」——锚落在 pill 段上时那个 pill 进选中态（描边环，不是反色实心）。
- **不参与生命周期判定**：四态仍由服务端 `crypto-price` 的 `completed`/`incomplete` 决定（标的价格图那轮的 D4，那条是被实测当场推翻过一次才立下的）。这一行只做两件事——**列出兄弟窗** + **标记谁是 [[Live instance（当前 live 实例）]]**（后者由壳侧逐秒 tick 派生，`live: boolean` 刻意**不进服务端响应**：随时钟翻面的布尔值进快照就会馊）。
- **胜负真相 = 链上结算结果**（gamma `outcomePrices`），且判据是**双条件**：`closed === true` **且**两值恰为 `"1"`/`"0"`。已结束但未结算的窗实测回 `["0.0005","0.9995"]`（= 市场最后成交价，不是 `null`）⇒ 只看「哪个数大」会把未结算窗渲染成一个确定的胜负 pill。不满足双条件 → `outcome: null` → 中性渲染。`umaResolutionStatuses` **任何档都不当判据**（它只在 5M/15M/4h 恒 `[]`，1H/daily 是 `["proposed"]`）。
- **缺格只渲染真实返回的**，不补灰格、不往外猜——**绝不出现点了落到 "Market not found" 的格子**。daily 档 `More▾` 恒空、4h 档只有 5 条是**正确行为**（未来窗上架深度实测：5M 286 · 15M 95 · 1H 48 · 4h 6 · daily 1）。

_Avoid_: 拿它当生命周期真相源；或按 `closed=false` 枚举兄弟窗（会灌进 [[Zombie window（僵尸窗口）]]，官网那条查询实测混了 13~14 个）。

### Strip viewport（视口）
[[Instance strip（窗口切换条）]] 上**时间 chip 段当前覆盖的那一小段窗口区间**——回答「行上排哪几格」。与 [[Anchor instance（锚实例）]]（回答「页面在看哪个窗」）是**两件事**：把它们拆开正是这一行的核心决策（[ADR-0065](../../docs/adr/0065-prediction-polymarket-context-integration.md) Addendum 10 A-10.3）。合着的年代里点一格 = 换锚 = 整行重切 ⇒ **「点哪激活哪」结构上做不到**。
视口**只在三种情形重算**：从两个下拉里选一条 / 深链或首次进页 / `Go to live market` 且目标在视口外。**普通点击不重算**；🔴 **wall-clock 推进（新窗上架、live 换窗）也不重算**——判据是「**会自己动的行，触发源是点击还是时钟都是同一个病**」。

### Viewport origin（视口原点）
定义 [[Strip viewport（视口）]] 的**那个窗口 slug**：四段切片（`sliceInstance*`）全部相对它算，取数（`useSeriesWindows` 的入参与 queryKey）也按它取 `±12`。视口重算时它落在 chip 第 3 格——理由是**首次定位**时把宽度分给信息量更大的历史侧（过去格带涨跌色是真内容，未来格只有一个素色时刻），**不是**「锚恒居第 3 格」那条旧规则。
🔴 **它什么时候换，只由域层 `domain/calculators/stripViewport.ts` 的 `resolveStripViewportOrigin` 一处答完**（三分支：锚在可见 8 格内 ⇒ 不变；锚在**最外侧** ⇒ 朝该方向推 1 格；锚在 8 格外 ⇒ 原点 = 锚）。三分支散进壳 = 三处各自的记性，错位的表现是「**行有时动有时不动**」。**边缘推进有一条例外**：锚那一格同时是返回集**真正尽头**时不推（外面没有窗可以露出来，推了行动而内容不变）。
🔴 **原点住在壳的组件态**（`InstanceStrip`），靠详情页无 Suspense + `keepPreviousData` 才活得过路由导航 ⇒ 任何让这个组件卸载的改动都会让它复位（后果是**行复位**不是行错乱，但**静默**）。哨兵 = e2e `updown-instance-strip` 的主闸（点中间一格 ⇒ 八格逐字不动 / 连点三格行不动），红了别静音。

_Avoid_: 拿「第 3 格」当高亮判据（今天高亮逐格比锚 slug）；在壳里重写一份「可见 8 格是哪几格」或「这次算不算视口重算」；把 `now` 喂进原点决策。

### Anchor instance（锚实例）
**本页正在展示的那个** [[Window instance（窗口实例）]]。🔴 **语义已收窄**（[ADR-0065](../../docs/adr/0065-prediction-polymarket-context-integration.md) Addendum 10 A-10.3）：它只决定 [[Instance strip（窗口切换条）]] 上**哪一格高亮**，**不再决定排哪些格**（那是 [[Viewport origin（视口原点）]] 的事）。
🔴 **锚是 Anchor，不是 `now`**：以 `now` 为锚缓存命中率更高（同一系列全站一份），但深链到旧窗时选中项根本不在行里、整行与页面脱节——**导航控件与它所导航的页面必须自洽**优先于缓存效率。视口模型把这条**原样保住**（深链 / 首次进页时原点 = 锚），同时消掉了锚锚定连带的「点了会跑」——官网走 `now` 锚定的补丁（额外挂一格 `Ended: <日期>`，同一天 288 个 5 分钟窗同名）正是那条路走不通的证据，**不抄**。
[[Window slug codec]] 的**前缀与形态一律从喂给它的那个窗口 slug 剥**（取兄弟窗时喂 [[Viewport origin（视口原点）]]，`Go to live market` 的 `liveInstanceTargetSlug` 仍喂锚），**绝不硬编码「币 × cadence」对照表**。

### Window slug codec
「[[Window instance（窗口实例）]] ↔ slug」的**双向编解码器**（域层 `domain/value-objects/seriesWindows.ts` 纯函数）：从**喂给它的那个 slug**（取兄弟窗 = [[Viewport origin（视口原点）]]；`Go to live` = [[Anchor instance（锚实例）]]）解出前缀 + 窗口时刻 + **后缀形态**，再按同一形态编出任意兄弟窗的 slug。**它的存在理由是一条架构决策**——兄弟窗**算出来、不用任何未文档化的发现型端点**（连 gamma 那个实测能用的 `series_id` 也不用），改用已文档化的 `?slug=` 数组参一发取回（上限实测恰好 100，我们用 25），[[Zombie window（僵尸窗口）]] 顺带自动消失（按**确切时间点**要窗口，不是要「所有 `closed=false` 的」）。**理由 / 被否决的替代 / 代价全文在 [ADR-0065](../../docs/adr/0065-prediction-polymarket-context-integration.md) Addendum 10 A-10.1**（含「为什么不用 `series_id`」）。
🔴 **后缀分三种形态、不是一条算术**（票 01 实测）：epoch 三档（`5M`/`15M`/`4h`）`<ticker>-updown-<cadence>-<epoch秒>` 指窗口**起点**；`1H` 是 ET 日期+小时串指**起点**；`daily` 是 ET 日期串指窗口**终点**（与另两族相反）。三条硬约束：时区必须是 `America/New_York` 且含 DST（daily 边界恒 ET 12:00pm ⇒ **兄弟窗按 ET 日历日 ± k 推，全程不做 24h 乘法**，DST 那两天是 23h/25h）· 前缀从锚剥 · chip 标签一律取 gamma 回的 `endMs`（**不从后缀反推**，三族指向不同必错一档）。
🔴 **文法不是契约**：1H/daily 的日期串在 2026-03 中旬加过年份（旧代不带）⇒ 年代边界**不特判**，落在另一侧的兄弟窗查不到就是那一格不渲染。**失效表现是「静默少格子」**（gamma 返 0 条，不红不崩）⇒ 唯一哨兵是 live 契约测试 `infrastructure/gamma/seriesWindowsContract.live.test.ts`；**它红了 = 上游改了 slug 文法，别当 flaky 静音**。

_Avoid_: 硬编码币名 × cadence 的 slug 对照表；拿 slug 后缀当 chip 标签来源；给 daily 的兄弟窗做 `± k × 24h` 毫秒乘法。

### Stale panel（陈旧面）
切 [[Anchor instance（锚实例）]] 之后、新 event 落地之前，屏上仍在渲**上一窗数据**的那些面（读数 / 图 / stat / 盘口 / 侧栏票据）。由 `keepPreviousData` 造成——也正因为有它，页面不再塌成整页 spinner（[ADR-0065](../../docs/adr/0065-prediction-polymarket-context-integration.md) Addendum 12 A-12.1）。
🔴 **陈旧面必须同时「标出来」和「掐掉交互」**（`opacity-50 pointer-events-none` + `aria-busy`）：那半拍里票据与盘口挂的是**上一窗的 tokenId**，放着能点 = 放着让用户对上一盘下单。**这是安全闸不是视觉装饰。**
🔴 **[[Instance strip（窗口切换条）]] 与标题不属陈旧面**：strip 的锚跟 **URL** 走（A-12.2）⇒ 点击那一帧就已经是新的；updown 标题跨兄弟窗逐字相同（不含窗口）。灰它们等于把「点了没反应」重做一遍。
_Avoid_: 用「是不是首次进页」的标志位来决定要不要 spinner——三态（`isLoading` / `isPlaceholderData` / `data === null`）已自明；给 strip 也套上陈旧态。

### View state（视图态）
详情页里**跟着用户走、且必须住 URL** 的那些视图选择：`?view=price|prob`（图表档）与 `?side=up|down`（选侧，票据与盘口联动）。判据是「切窗 / 刷新 / 分享后不该被打回默认」——页内 `useState` 在跳远窗与刷新时必丢（[ADR-0065](../../docs/adr/0065-prediction-polymarket-context-integration.md) A-10 / Addendum 12 A-12.5）。
**只有非默认值落 URL**（`?view=price&side=up` 是噪音），非法值回落默认；键必须**可选**（写成必填会要求全仓每处指向详情页的 `<Link>` 都显式传 `search`），值域必须**同时收 `undefined`**（父路由 `/$locale` 无 `validateSearch` ⇒ 它的 search 是生 URL 参、会合并盖过子路由的校验结果）。读与写共用**同一个归一化器**（`upDownMarketSearch`）⇒「默认值不落 URL」只实现一次、两个写路径互不擦除对方的键。
🔴 **存「侧」不存 tokenId**：token 每窗一换，进了可分享链接就会在下一窗变成指不到任何东西的字符串。
_Avoid_: 把倒计时、盘口滚动位置这类**不是用户选择**的东西塞进 search 参。

### 浏览线格式（browse wire format）
自家 BFF 回给壳的 event DTO 形状（`FacetSurfaceEventDto`）= **客户端 mapper 实读字段的最小集**，壳再经 `mapGammaEvent` 复原成领域 [[PredictionEvent]]。**十三家浏览面共用一个收口点** `shapeEventDto`（十二个 facet 面 + [[Trending 面]]）。**不是**服务端预投影的卡片（保留客户端渲染灵活性、避免 BigNumber 过线，ADR-0072 D2）。两条不变量（[ADR-0085](../../docs/adr/0085-prediction-browse-wire-format-and-trending-into-bff.md)）：**① 上游原始 DTO 不上公网线**——裁剪必须发生在 BFF，客户端裁等于零收益；**② 不许截行数**——[[Event Kind]] 由**全量** `markets` 推（`markets.every(isYesNo)`），截 top-N 会把异构事件从 `unsupported` 静默变 `multi`。**漏裁方向（该带的没带）没有任何红灯**——客户端只是少画东西——故 event 层、market 层与队伍层**各配一道编译期闸**（`EventWireGate` / `MarketWireGate` / `TeamWireGate`：`Gamma*Dto` 加了字段而 `shape*Dto` 没跟上即 tsc 报 `does not satisfy the constraint 'never'`）。**反方向（多裁）没有编译闸**——只会撑大 payload——只能靠 wire 测钉键集（[[Game 卡]] 的 `teams[]` 恰 `{name, alias, logo, color}` 4 键即此，[ADR-0089](../../docs/adr/0089-prediction-game-card-official-compact-tier.md) D5；同批新增原样透传的 `score` / `period`）。装 `EventWireGate` 的直接教训见 ADR-0085 D3：`seriesSlug` 从线格式诞生起就漏在外面，而 HYPE 的 updown 事件**不带任何 coin tag**、只能靠它认出（ADR-0079）。
_Avoid_: 与 [[Order Intent]] 那句「字段名对齐 CLOB 线格式」**不是一回事**——那条是下单提交口的形状，本条是浏览读的返回形状。

### Trending 面
`/prediction` 的**默认浏览面**（URL 无 `category` 参）：**两层**热门池（官方编辑精选层 + `order=volume24hr` 成交量层）+ [[headlineEvent]] 横幅 + 网格 + 页级自由文本搜索。**与 [[Facet surface（facet 浏览面）]] 是两种面**——无 facet 侧栏、无计数、无 tag 分桶，故不进 [[Surface Registry]]。数据经自家 BFF `GET /api/prediction/v1/trending`（ADR-0085（0085-prediction-browse-wire-format-and-trending-into-bff） D3；此前是浏览器直连 Gamma），返回体是 **`{featured, events, hotTopics}`**（[ADR-0087](../../docs/adr/0087-prediction-trending-featured-layer-and-ended-filter.md) D6：`featured` = 官方编辑精选层、`events` = 成交量层，**两个数组而非一个数组加布尔标签**——层的产生方式与不变量不同，用标签表达就错了；仍无 `facets`/`total`/`hasMore`——它没有侧栏也没有翻页），线格式与 facet 面同一个收口点（见 [[浏览线格式（browse wire format）]]）。
⚠️ **两发上游、服务端拼接**（ADR-0087 D1/D4/D5）：精选层 `order=featuredOrder`（官方运营手排，实测死盘 0/20）+ 成交量层 `order=volume24hr`（滤掉 `ended === true` 的赛事盘、按游标补足，两层合计仍 100 条、精选层优先去重）。**两层都滤 `ended`**（规则按语义施加不按来源）；**降级两条路分开**——精选层挂 → 200 + `featured: []`，成交量层挂 → 502。Hot topics 的量仍用**滤前**的全量成交量池算（D9）。
⚠️ **它进 BFF 的理由与 facet 面不是同一条**：Trending 一条 ADR-0072 痛点都不占（单发 / 无交集 / 无侧栏计数）。理由是 ADR-0085 新给的两条——共享边缘缓存收敛的是**并发用户数**（此前每浏览器每 30 秒各自 9.72 MB）+ **线格式收口只有服务端做得到**。别拿它当「又一个只读聚合」的先例。
⚠️ **端点刻意不认任何 query 参**（含 `tagSlug`/`limit`）⇒ 全站共享一个缓存键；壳侧 `refetchInterval` 60s **是照端点 TTL 定的**（ADR-0085 D4），改一边先看另一边。

### Facet surface（facet 浏览面）
「左侧单选 facet 侧栏（每档带计数）+ tag 分桶密集网格」这个面模式。**十一家**：crypto / weather / tech / culture + politics / finance / economy / geopolitics / iran（[ADR-0077](../../docs/adr/0077-prediction-facet-surface-registry-root-universe-and-union.md)）+ **sports / esports**（[ADR-0078](../../docs/adr/0078-prediction-sports-esports-live-facet-surface.md) 降维接入）。脊柱通用（取工作集 + 计数 + 侧栏 + `/prediction/$category/$facet` 路由 + 边缘缓存端点，[ADR-0075](../../docs/adr/0075-prediction-facet-surface-generic-spine-weather.md)）。🔴 **取工作集只剩一条策略**（`FacetSurfaceSource`，[ADR-0084](../../docs/adr/0084-prediction-facet-surface-server-side-narrow-query-and-counting.md) D1 换掉 0075 D1 的取数机制；**D8 票 10 起是单形态**）：**查询自己表达工作集**（crypto 的 facet×type 直查组 / weather 的一条 `tag_id` OR 并集 / **9 个 registry 面按当前 facet 一发直查**）。曾经并列的 `full-scan`（翻页越 100-cap 拉 root tag 并集）**已随票 10 退役**——最后四个用户是 root-universe 四面，它们在 testnet 上已经不是慢是**在挂**（`{finance,economics,geopolitics}` 一轮 9/9 全 503 = CF `error code: 1102` Worker 资源超限；politics 16.4s→43.0s→503），且 offset 端点的 2000 行硬顶已逼到 politics 头上（`totalResults` 1498，撞顶只 `console.warn` 不抛 ⇒ 静默漏档）。**侧栏计数随「工作集是不是全集」分两条**：全集的面本地分桶（**只剩 weather**）；不是全集的走**服务端计数**（ADR-0084 D2：crypto `type=all` 时 17 发 `/events/pagination` 的 `totalResults` 当非滚动左项 + 工作集里已 collapse 的滚动窗口当右项；**9 个 registry 面走 D7/D8 退化形态**——每档一发 `totalResults`、`All` 一发 `tag_id`；`Live` 档〔仅 sports/esports〕由一发 `live=true` 候选集本地过 `isLiveGame` 当右项，**无该档的面连右项都没有**）。**canonical wire interface 只保留职责单一的读端点**：crypto + 全部 9 个 registry 面走 `events`/`counts` 两端点；weather 两者同源，走唯一的 `/weather/events` full-set 端点，由壳本地一次投影出计数与网格。旧 `/crypto`、`/weather`、`/<registry-key>` 合并端点已退役。**声称「必须取全」的窄查询走 `/events/keyset` 游标翻到底**（offset 端点已 sunset 且 `>2000` 返 422），单页仍顶 100。per-category 差异**收成 [[Surface Registry]] 的数据条目**（9 个纯浏览面走通用 `<FacetBrowseSurface>` + 一套通用机器；crypto〔类型 pill 二维 + live〕/ weather〔两层树 + Global〕真特殊，保留 bespoke 壳）。**Sports / Esports 走降维 union 面**——[ADR-0078](../../docs/adr/0078-prediction-sports-esports-live-facet-surface.md) **推翻 0077 D5**：不做高保真体育产品（两层树 / 模式 tab / 实时比分 theater），只做单层 facet 侧栏（`Live` [[predicate facet]] + `All` + 各联赛·游戏），网格用 [[Game 卡]]（moneyline）；工作集按 league tag union 绕开父 `sports`(2102 分页顶)。[[Trending 面]]不是 facet 面（无侧栏无计数）。**facet 的 URL slug 常是壳侧策展别名 ≠ gamma tag slug**（`high-temperature`→实 tag `highest-temperature`；`US Election`→`us-presidential-election`；`Indices`→`indicies`〔官方拼写错〕；`IPOs`→`ipo`；iran `Ceasefire`→`diplomacy-ceasefire`——每 slug 必 curl 实测，禁按 label 猜）。

🔴 **event 内嵌的 tag slug 与该 tag 的 canonical slug 大小写会不一致**（票 10 实测：`GET /tags/slug/global-rates` 回 `"slug":"global-rates"`，而挂着它的 event 内嵌的是 `"Global-Rates"`）。上游查询按 tag **身份**匹配 ⇒ `tag_slug=global-rates` 照样返 30 行，**只有本地字符串全等会栽**——`economics/global-rates` 档因此长期侧栏显 0、网格空白，零红灯。归一落在 `PredictionEvent.hasTag`（大小写不敏感），**不能落在 `mapTagSlugs` 把整个 `tags` 数组小写掉**：crypto 分类法的 canonical slug 本身是大写的（`5M`/`15M`/`1H`）。

### Surface shape（面形态）= root-universe vs union
facet 面的两种数据形态，**由 `SurfaceSpec` 的判别式 `shape` 声明**（[ADR-0077](../../docs/adr/0077-prediction-facet-surface-registry-root-universe-and-union.md) D1 定义形态；[ADR-0084](../../docs/adr/0084-prediction-facet-surface-server-side-narrow-query-and-counting.md) **D8 把它从结构巧合改成判别联合**——两支的取数公式差在「`tag_id` AND 段在不在」，那是会静默算错数的量级）：
- **root-universe**（politics / finance / economics / geopolitics）：`{shape:"root-universe", parent, children}`；`All` = 父 tag 宇宙；子档是父的**子集** child tag（可泄漏出父、父有孤儿尾）；**父孤儿只落 `All`、无 `Other`/余项桶**；子档桶重叠非 partition。**取数上的后果**：子档必须 `tag_slug=<子> & tag_id=<父 id>` **两路 AND**（污染实测 1.01×–2.80×），`All` 一律走 `tag_id=<父 id>` **不走 `tag_slug=<父>`**（与子档 AND 同一个 id 来源、抗 slug 改名；两者同值已实测）——ADR-0084 D8 票 10。⚠️ **`economics` 面的父 gamma tag 是 `economy`**（registry key ≠ 父 tag slug），判别联合的 `parent` 字段显式带着它。
- **union**（tech / culture / weather / **iran** / sports / esports）：`{shape:"union", tags}`（weather 是 bespoke 面、不在 registry 表里，形态同 union）；工作集 = 子 tag 并集去重；`All` = 并集 dedup。**取数上的后果**：桶 slug ∈ 并集条件 ⇒ 各档裸 `tag_slug` 查即可，`tag_id` AND 是恒真 no-op（实测 17/17 桶 1.00×）；root-universe 那支的 AND **不可省**（污染 1.01×–2.80×）——ADR-0084 D8。⚠️ **iran 虽在顶栏是一级 category 却是 union**——父 `iran` tag 仅 96、`/iran` 页 193 = 10 个邻近策展子 tag 并集（借 geopolitics 的 `oil`/`lebanon`），单查父漏一半。**形态由 recon 的父/页面关系决定，不由导航层级决定。**

两形态共守：`All` = 实际抓到的工作集去重条数，**不特判**官网 "All" 徽标（官网徽标算法跨类不一致：politics/economy/geopolitics/iran = Σ子档重叠双计，finance ≈ 父）——内部自洽（侧栏 All === 网格实际卡片数）优先于逐字节对官网（ADR-0077 D3，承 0076 D1）。

⚠️ **crypto 已不在这条等式里**（ADR-0084 D1/D2 之后）：它的侧栏是**全库真值**（服务端计数公式），网格是**首页 top-N**（20 行 + 全部 live 滚动窗口）⇒ 真值 > 页大小的档必然「侧栏 161 / 网格 20」。自洽性判据因此改成：**侧栏该档数字 == 该档全量真值**（对拍独立公式复算），且真值 ≤ 取数行数的档仍逐档 == 网格卡数（实测 9/17 档相等，其余 8 档真值 >20）。`total`/`hasMore` 归属与网格翻页是 ADR-0084 D4 拆 `events`/`counts` 端点时的事。

### Surface Registry
把 per-category facet-surface 胶水从「每面一套 twin（约 9 文件 + 4 埋点）」收成**数据驱动的注册表**（domain `predictionSurfaceRegistry`: `Record<CategoryKey, SurfaceSpec>`，`SurfaceSpec = {shape:"union", tags, liveFacet?} | {shape:"root-universe", parent, children}`；派生读法走 `surfaceFacetSlugs` / `surfaceRootTags` / `hasLiveFacet`），配一套通用机器（`fetchSurfaceEvents` + `fetchSurfaceCounts` / 对应 API fetchers 与 hooks / worker canonical split routes `/api/prediction/v1/:category/{events,counts}` / 通用壳 `<FacetBrowseSurface>`）——[ADR-0077](../../docs/adr/0077-prediction-facet-surface-registry-root-universe-and-union.md) D2。rule-of-three 早在 tech 达成、又要加 5 个同形面 → 抄第 5~11 份 twin = 债，故抽注册表。**加下一个纯浏览 category = 1 条 config + recon**。crypto/weather 保留 bespoke 壳（真特殊，硬塞通用组件 = 投机抽象=另一种债）。见 [[Surface shape（面形态）= root-universe vs union]]、[[Facet surface（facet 浏览面）]]。

### Weather 子分类（weather subcat）= N-tag 并集工作集的客户端桶
weather 面的 facet = 子分类（Temperature〔High/Low〕/Precipitation/Global/Tornadoes/Hurricanes/Earthquakes/Volcanoes/Pandemics，照官网科学伞原样搬含非天气项）。与 crypto facet **同一「拉工作集 + 客户端分桶」机制**，唯一差别：working set 从「1 个 root tag」换成「**root tag 并集去重**」（`weather`(84)+`pandemics`(570)+`climate-change`(102890)+`climate`(87) = 官网 All，2026-07-19 时 228 / 2026-07-26 时 181，随活跃集波动；crypto = N=1 特例）。**取法 = 一发 `tag_id` OR 的 keyset 查询**（[ADR-0084](../../docs/adr/0084-prediction-facet-surface-server-side-narrow-query-and-counting.md) D6 收编 0075 D2 的 N 发并集：折叠是 event id 集合级相等）；⚠️ 原先声明的 `arctic-sea-ice`/`sea-ice` **在 Gamma 根本不存在**（`/tags/slug/` → 404，fail-closed 返 0），已剔除。子分类**partition 并集**（Σ = All）：大桶真实 tag 钉死（`highest-temperature`(104596) / `lowest-temperature`(104597) / `precipitation`(103041) / `pandemics`(570)；条数随活跃集漂，2026-07-19 = 150/26/5/14、2026-07-26 = 104/18/5/14 —— **tag id 是契约、条数是当日观测**），**`Global`(14) = 余项桶**（并集减其他具体桶，非 gamma tag——`global` slug 返 0）。坐实见 `.scratch/prediction-weather-surface/findings/01`（ADR-0075 D2）。

### Temperature 两层树
weather 侧栏唯一的嵌套：父 `Temperature` 展开成 `High Temp`（`highest-temperature`）/ `Low Temp`（`lowest-temperature`）两子档。crypto/tech 侧栏纯扁平无此——通用 FacetSidebar 组件泛化出可选一层子项支持之（ADR-0075 D4）。

### Tech 子分类（tech subcat）= 12-tag 并集工作集的客户端桶、**无余项桶**
tech 面的 facet = 官网 12 个真实 gamma tag 原样镜像（`ai`/`elon-musk`/`app-store`/`spacex`/`apple`/`science`/`openai`/`fda`/`microstrategy`/`big-tech`/`tiktok`/`prediction-markets`，偏品牌/实体味，扁平无嵌套；含长尾 `tiktok`=1）。🔴 **取法已换成窄查询**（[ADR-0084](../../docs/adr/0084-prediction-facet-surface-server-side-narrow-query-and-counting.md) **D8**，票 09，2026-07-26）：不再逐 tag 翻页拉并集（实测 **60 发 / 19.97 MB / 43.6s**，culture 70 发 / 17.99 MB、iran 50 发 / 7.17 MB），改成**按当前 facet 一发直查**（tech 实测 **1 发 / 1.24 MB / 7.1s**）+ 侧栏各档裸 `totalResults`（13 发 `limit=1` / 0.15 MB，不随 facet 变 ⇒ 切档命中缓存）。id 表在 `surfaceTagIds.ts`（tech 12 + culture 14 + iran 10 = 36 个实测 id，无文档 ⇒ 配 live 哨兵 `unionSurfaceNarrowQueryContract.live.test.ts`）。**分桶语义一个字没改**（下面两点仍成立，且已被全 39 档双跑对拍钉住）。两个 tech 专属点（[ADR-0076](../../docs/adr/0076-prediction-tech-facet-surface-third-instance.md)）：① **工作集 = 这 12 个 facet tag 自身的并集去重**（≈279），**不并根 `tech`**（根 tech=183 既非 All 也非并集，20 个 event 落它外）——∴ **每 event 必落 ≥1 桶、首个无 `Global` 余项桶的实例**（`TECH_ROOT_TAGS` 与 `TECH_FACET_DEFS` = 同一份 tag 清单的拉取/分桶两投影）。② **桶重叠严重、非 partition**：官网 All 徽标（451）= Σ12 子档（重叠双计），我们 All = **去重并集 279**（内部自洽优先，侧栏 All === 网格卡片数；Σ子档 > All 是重叠诚实反映）。URL slug = gamma tag identity（无别名映射）。坐实见 `.scratch/prediction-tech-surface/findings/01`。

### Sports / Esports 子分类（sports/esports subcat）= league/游戏 tag 并集 + Live predicate facet（降维面）
sports/esports 面的 facet = 策展**联赛 / 游戏** tag（扁平单层）+ 顶部一个 `Live` [[predicate facet]]。[ADR-0078](../../docs/adr/0078-prediction-sports-esports-live-facet-surface.md) **推翻 0077 D5**：不做高保真体育产品（两层 sport→league 树 / games·futures·props 模式 tab / 实时比分·时钟·BOx theater），降维成和 tech/culture 同形的 union 面。⚠️ 「不做实时比分 / BOx」这条**只对面的形态成立**——[[Game 卡]]自己已经印比分与 `GAME n`（[ADR-0089](../../docs/adr/0089-prediction-game-card-official-compact-tier.md) 部分 supersede ADR-0078 D4）；不做的是**记分板那一档面**（`/sports/live` 的每盘分列 + 三列盘口）。
- **工作集绕开父 `sports`(2102 > 分页顶)**：按 league/游戏 tag 表达（**禁 `soccer` 大类(2.7K)当单档**——放具体联赛）。🔴 **取法已换成窄查询**（[ADR-0084](../../docs/adr/0084-prediction-facet-surface-server-side-narrow-query-and-counting.md) D7，2026-07-26）：不再逐 tag 翻页拉并集（sports 实测 **70 发 / 49 MB / 34.9s**），改成**按当前 facet 一发直查**（`tag_slug=<facet>` 裸查，或 `All` 用 `tag_id` OR；走 `/events/pagination` 一发同时拿行与全库 `total`）+ 侧栏各档裸 `totalResults`。id 表在 `surfaceTagIds.ts`（24 个实测 id，无文档 ⇒ 配 live 哨兵）。esports = `counter-strike-2`/`league-of-legends`/`valorant`/`dota-2`/`mobile-legends-bang-bang`/`overwatch`/`honor-of-kings`/`rainbow-six-siege`/`call-of-duty`/`starcraft-2`（**主 tag**，弃小别名 `cs2`(32)/`lol`(36)/`dota2`(10)）。
- **别名坑（实测勿猜）**：`crint`(URL)=`international-cricket` · `cs2`(label)=`counter-strike-2` · `lol`=`league-of-legends` · `ucl`≠`champions-league` · `mls`≠`major-league-soccer`。
- **Live 档 = 独立 `live=true` 候选集 + 本地 `isLiveGame`**（ADR-0084 D7 **反转** ADR-0078 D5 R7）：`tag_id=<该面 union> & closed=false & live=true` 一发 keyset（今天 3 行，旧路径要过全 union 1093/629 行），再本地过谓词。**当初否决它的两条理由都已不成立**——「union 翻页到底所以 live 全在」随网格改窄查询而失效；「`sports&live` 泄漏 esports」说的是父 tag，用该面 union 的 `tag_id` OR 就不会。V4 已补爬核对（`live===true` 无一落在窄查询之外）。`Live ⊂ 展示的 league/游戏` 不变。
- 🔴 **`live=true` 之外的三个分量只能本地过**：`ended` 参数**上游不存在、被静默吞**（`&ended=false` 与 `&ended=true` 同值），`start_date_max` 过的是 `startDate` **不是** `startTime`（实测 39/39 行两者不同）。用了不报错，只是悄悄返回错的集合。
- 坐实见 `.scratch/prediction-category-batch/RECON-sports-esports-live.md`。

### Live game predicate（sports/esports 的 live 判据）
「这场比赛此刻真在进行吗」= `live === true && !ended && startTime <= now && endDate > now`（domain `isLiveGame(event, now)`，`now` 注入）。与 [[Tradeable predicate]]（crypto 无 live 字段、靠 `endDate` 推窗口）**判据不同**：sports/esports 有 Gamma 一等 `live` 布尔字段，但 `live=true` 集**不纯**——混僵尸（endDate 早于 startTime 的 stale MLB）+ 预开赛单（startTime 在未来），故要时间窗兜底剔僵尸（官网 Live 页亦如此）。game event 独有字段：`live`/`ended`/`startTime`/`seriesSlug`。

### Finished game predicate（sports/esports 的已完赛判据）
「这场打完了吗」= `ended === true || 全部 moneyline 腿 closed === true`（domain `isFinishedGame(event)`，**不收 `now`**——与时钟无关）。派生挂 [[Game 卡]] 的 `finished` 字段，行式赛事面据此 `filter`（施加点在两区分流之后）。
- **两条判据缺一不可**：传统体育多数 event **根本没有 `ended` 键**（ITF 53/53 缺席、mlb 带键率 7/52）⇒ 只看 `ended` 对这批联赛永远不成立；电竞的 `closed` **永不翻**（CS2 的 `closed=false` 池里 81% 的 game 行是打完的、中位 87 天）⇒ 只看 `closed` 又漏掉整个电竞池。
- 🔴 **「全部」不是「任一」**：[[三向盘]]的三条 Yes/No 腿**每条都满足 `isMoneyline`**，写成「任一腿 closed」会在逐条翻转的中途抹掉还在打的比赛。
- 🔴 **与 Trending 面那条同义不同据**：`fetchTrendingSurface` 里的私有 `isEndedGame` 判据**只有** `dto.ended === true`（[ADR-0087](../../docs/adr/0087-prediction-trending-featured-layer-and-ended-filter.md) D2，在传统体育大盘池上量的「零误伤」结论在 facet 池两个方向都破）。**两条刻意不合并**，名字也不同。
- ⚠️ **显式接受两类误伤**（⛔ 不加第三条判据）：`ended=true` 但已取消 / 还在收单的场（`period=CAN`）、从未结算的僵尸。⛔ 不引 `period` 终局标记做第二分支（`FT → VFT` 两段、**开放集**）。

### predicate facet（谓词档）
facet 侧栏档的第二种语义：桶成员由**谓词**（`isLiveGame` 等）而非单个 tag 决定（[ADR-0078](../../docs/adr/0078-prediction-sports-esports-live-facet-surface.md) D2）。**脊柱本就支持**——`projectFacetSurface` 的 `FacetDef.matches` 是任意 `(event)=>boolean`，weather 的 `Global` 余项档自 [ADR-0075](../../docs/adr/0075-prediction-facet-surface-generic-spine-weather.md) 起就是非-tag 谓词档。sports/esports 的新增能力落在 **registry 层**：`SurfaceSpec.liveFacet` + `surfaceFacetDefs(key, now)` 前置 `liveFacetDef(now)`（`now` 闭包进 `matches`，脊柱签名不动）。首个消费者 = `Live` 档（`matches = e => isLiveGame(e, now)`）。见 [[Live game predicate]]。

### Game 卡（moneyline game card）
sports/esports 比赛盘的卡片投影，`PredictionCardView` 的第四支 `kind: 'game'`（并列 binary/multi/updown）：两队行 `{ title, tokenId, cents, chance, logoUrl, accent, score } × 2`（moneyline 二元）+ `gameNumber` / `leagueSlug` + [[Live game predicate]] 的三分量 + [[Finished game predicate]] 的派生 `finished`（🔴 与原样搬运的 `ended` 不是一回事）。**收进通用 `projectPredictionCard`**（同 updown 收编——防别的面偶有 game 盘被静默丢）。
- **为什么必须新增**：league 盘 `outcomes = ["England","India"]`（非 Yes/No）⇒ `PredictionEvent.kind` 派生归 `unsupported` ⇒ 现有 binary/multi/updown 分支全丢卡、空网格（「Up/Down ≠ Yes/No」同类陷阱的第 N 次复发）。
- **识别判据** = event 挂 `games` tag（id `100639`）→ `projectGameCard`；决胜盘靠 `sportsMarketType === "moneyline"` 精确定位（「首个 2-队盘」会错选 `child_moneyline` 分局盘）。
- 🔴 **卡的形态 = [[官方紧凑档]]**（[ADR-0089](../../docs/adr/0089-prediction-game-card-official-compact-tier.md)，2026-08-05）：**没有缩略图、没有事件标题**——两队行本身就是标题面。旧结构（binary 卡标题头 + 两队行）内容高 209 > 卡高常量 186，网格里每张 game 卡都画到卡外；**溢出由结构消失，不是调尺寸**。三块写死 `shrink-0`（flex 会先压扁再溢出，而压扁不动 `scrollHeight` ⇒ 不关压缩，溢出闸就是哑的）。整卡不是一个 `<a>`：**三个 `<Link>`**（行区 + 两个按钮）同一目的地，故网格分派壳对 game kind 不包外层 Link。
- **Tier-2 边界已改判**（[ADR-0078](../../docs/adr/0078-prediction-sports-esports-live-facet-surface.md) D4 被 [ADR-0089](../../docs/adr/0089-prediction-game-card-official-compact-tier.md) **部分 supersede**）：**已兑现** team logo / 实时比分 / BOx「Game N」赛程进度；**仍 defer** 比赛时钟 / 每队 map W/L 点阵 / spread / total。一个 game event 带 moneyline+spread+total 三 market 时**仍只投影 moneyline**。HeadlineCardView 排除 game（同 updown）。
- **队 ↔ 盘口两侧靠队名字符串对齐**（`teams[].name` 与 moneyline outcome 实测逐字相同，**不是 id 关联**）：对不上则**逐项独立降级**（无队标 / 该侧中性色 / 名字退回 outcome label），🔴 **绝不因此不投影这张卡**（「卡片静默消失」已复发四次）。派生详见 [[Game scoreboard]] / [[Team accent]] / [[Game league slug]]。⚠️ 这条讲的是**两队盘**（两侧本来就在盘口里，队伍资料只是加料）；[[三向盘]]的两侧要靠队名才找得到腿，配不齐时印不出两侧——那一支的判据另说，见下条。
- ⚠️ **队标刻意不用 uikit `Avatar`**（手写 `<img onError>` + 占位）：Radix 的 `AvatarImage` 要等图真 resolve 才渲 `<img>`，而 jsdom 不加载图 ⇒ 有图与无图渲出来的 DOM **完全一样**，「缺队标出占位」那条组件闸会退化成恒绿空断言。判据是**闸还能不能红**，不是少写几行 state——想换 `Avatar` 的人先回答这一条。
- **展示名 = `alias ?? name`，不是 `abbreviation`**：后者是小写代号（`tl1` / `svitoli`），官网从不印。行与按钮印同一个名 + CSS 截断（官网那档更短的形态 `S. Cost.` 规则逆推不全，不复刻）。⚠️ 回落链有**三级**（`alias → name → 盘口 label`）：三向盘的盘口 label 是 `"Yes"`，少了中间那级，没有 alias 的足球队会印成 `Yes`。
- **两种上游形态**（[[三向盘]] 是第二种）：两队盘一条 market 两侧队名；三向盘每支一条 Yes/No 腿。选取见下一节。
- **概率两侧各订各的 WS 实时价、🔴 不取补数**：两队同属一个 moneyline 盘，但**各有各的 book**，中价不保证互补 ⇒ 取补数 = 编造另一侧读数（与二元卡 `useLiveBinaryView` 的「Yes/No 同源同刻」判据**刻意不同**：问的是「是不是同一个 book 的两侧」，不是「是不是同一个 market」）。冷启动可能一侧实时一侧快照。三向的三支同理各订各的（三格之和 ≠ 100¢ 是**正常**的）。

### 三向盘（three-way moneyline）
足球的胜负盘有**三个结局**（主胜 / 平 / 客胜），上游把它写成**三条 Yes/No 腿**（同 event、同 `sportsMarketType: "moneyline"`），腿名在 `groupItemTitle`：两条**逐字等于** `teams[].name`、一条是 `Draw (A vs. B)`。实测只有足球是三向（NFL 40/40 · CS2 40/40 · tennis 39/39 · LoL 38/38 · MLB 12/12 全是两队单条），但**判据取结构不取联赛白名单**。
- 🔴 **存量缺陷的成因**：Yes/No 腿也满足 `isMoneyline`（`sportsMarketType` 对且恰 2 token）⇒ 「取第一条 moneyline」在足球上取到的是一条腿，两张卡都把两侧印成 `Yes` / `No`、队伍资料全对不上（票 04 修）。
- **配对**：按 `teams[]` 定序（**不是 market 序**——上游把 Draw 排在中间）逐队找腿，**一条腿只配一次**（两队同名的坏数据场否则会「自己打自己」）；平局腿从剩下的腿里按 `/^Draw\b/` 取。每支**取 Yes 侧价、丢 No 侧**——「哪一侧是这一支赢」是业务选择，归投影不归 ACL。
- 🔴 **平局是独立字段 `draw`、不进 `outcomes`**：`outcomes` 是**恰两队的 tuple**，比分靠「第 n 侧属 `teams[n]`」对位，Draw 混进去这条不变量当场失效。类型也刻意不复用 `GameOutcome`（没有队标 / 队色 / 比分 / 战绩，全填 null 会分不清「没有」与「不适用」），展示名 `Draw` 是**要翻译的文案**、留在壳。
- **两队配不齐 ⇒ 整场不出卡**（实测坏数据场 `Odisha FC vs. Odisha FC`：两队同名 + `teams` 为空），且**不许落回通用 multi 分支**（那会印出一行 `Draw (A vs. B)` 候选）。🔴 但这条只对**多腿**成立：`games` tag 也挂在兄弟衍生 event 上，**单条** Yes/No moneyline 的那些照旧回落 binary/multi——一律不出卡会让它们在别的网格里整片静默消失。
- **行式卡的形态**：ML 列三格、`DRAW` 居中且中性无队标；SPREAD / TOTAL 仍各两格（足球实测这两档仍是队名 / Over-Under 两侧），⛔ 不补第三个 `—`。方卡（186 定高）**只印两队**，不印平局。

### 官方紧凑档（official compact tier）
Polymarket 首页混合网格用的那一档 game 卡形态（实测 180 高，我们保 186 = 四 kind 同高的既有不变量）：两队行（队标 28 + 比分 + 竖线 + 队名 + 右侧 `%` 概率）+ 两个等宽队色按钮（印展示名、**不印价**）+ footer（live 时 `● GAME N`，否则开赛时间；后接成交量、联赛名、收藏星）。官方另有两档我们**不做**（[ADR-0089](../../docs/adr/0089-prediction-game-card-official-compact-tier.md) D1）：`/esports` 分类网格 268 档、`/sports/live` 记分板。
⚠️ **设计稿里没有 game 卡**（`prediction-pc.jsx` 对 `game`/`team` 零命中）⇒ 这张卡的视觉判官是**官网实测**，[ADR-0061](../../docs/adr/0061-mockup-restoration-contract-tokens-over-pixels.md)「稿是视觉权威」对它不适用。

### Game scoreboard（比分 / 赛程进度串）
`score` / `period` 是上游**无契约的展示串、按 sport 异构**（gamma 文档不描述格式），ACL 原样透传，解析是 domain 纯函数（`gameScoreboard.ts`）。实测：esports `000-000|2-1|Bo3` + `3/3` · mlb `0-0` + `Top 1st` · 网球 `6-2, 5-7, 0-4` + `S3`。
- 🔴 **白名单解析**：只认 `a-b` 与 `x|a-b|BoN`（取**中段**——首段是回合分、末段是赛制），整串锚定；未命中 ⇒ **比分列整列不渲**，卡照出。**否决「取最后一组 `\d+-\d+`」的通用解析**——印错比分与印错价格同级，白名单的降级是「少一列」，通用解析的降级是「印了个错数字且没有红灯」。
- **两位按 `teams` 原序位置对位** ⇒ 只在恰两队时解析；**一侧解不出则两侧一起清空**（`pairScores`，半列比分会让两行错位）。
- **两条判据分开**（[ADR-0089](../../docs/adr/0089-prediction-game-card-official-compact-tier.md) D8）：比分 `live` 才印（我们对 mlb / 网球印当前盘比分而官网不印，**刻意**）；footer 的 `GAME {n}` 只在 `period` 解得成 `n/m` 时印，其余 live 态回落 `LIVE`——**这是官网的判据不只是我们的**（网球 live 卡 `period="S1"` 官网两样都不印）。
- ⚠️ **投影里没有时钟**：`live`/`ended`/`startTime` 原样搬到卡上，壳按渲染时刻喂 [[Live game predicate]]（不给 `projectPredictionCard` 加 `now`——那会逼六个调用点全持有时钟）。

### Team accent（队品牌色按钮配色）
两个队伍按钮的配色，domain 纯函数 `teamAccent.ts` 一处算完（[ADR-0089](../../docs/adr/0089-prediction-game-card-official-compact-tier.md) D10/D11）。官方用法实测 = 队色作字色 + **同色遮罩**（亮 10% / 暗 20%），原样用 gamma hex、零校正。**我们照它的用法但不照抄它的失效态**：
- 🔴 **撞色 ⇒ 两侧一起回退中性**（不是只退一侧）：上色的唯一功能是区分两队，同色时它 100% 失效。官方在野六张卡撞两次（≈33%：`#f54336` vs `#f54336`；`OG #134F89` vs `GamerLegion #364B88`）。
- 判据 = **OKLab 欧氏距离**低于阈值，**不是色相差**（那两对色相差 0 与 ~16°，深浅撞色靠色相测不出）。阈值由三对实测夹具夹出（**取值以 `teamAccent.ts` 常量为准**，别在这儿抄一份跟着漂）。
- **只钳字色的 OKLCH 明度**（暗色设下限 / 亮色设上限，**单向**；两个限值对齐 theme.css 分类色 ramp，取值同样只在 `teamAccent.ts`），**遮罩底色不钳**——深色当字色在黑底不可读是纯渲染问题，与队色数据无关。字色**吐 `oklch()` 不转回 hex**（抬明度会出 sRGB 色域，映射交给浏览器；自己转会 clip 成浑浊色）。
- ⚠️ 壳里手写 `dark:` 是**有意例外**（uikit 那条针对语义色 token，队色是运行时 API 数据、无 token 承载）；队色 hex 进 style **不违反**「禁写死 hex」——那条探针拦的是源码字面量，队色是**数据不是设计**。🔴 **这个例外唯一的端到端闸在 e2e**（实测遮罩 `background-color` + 按钮 `color`）：组件测停在 CSS 变量的值上，量不到 Tailwind 有没有真为 `bg-[var(--team-surface)]` / `dark:text-[var(--team-text-dark)]` 生成规则（漏生成时变量照样在 style 里、遮罩却透明）。

### Game league slug（赛事卡 footer 的联赛 / 项目归属）
这场比赛属于哪个联赛 / 项目（[ADR-0089](../../docs/adr/0089-prediction-game-card-official-compact-tier.md) D13）。**域层只出 slug、壳出显示名**，两侧都**不新增数据源**：
- 名册 = esports + sports 两面的侧栏档，**转问 [[Surface Registry]] 不另抄一份**（这一格印的名字与「点进去落到哪张档页」必须同源）；🔴 **定序取名册序不取 `event.tags` 序**（gamma tag 顺序不稳，跟着它挑 = 同一场比赛两次响应印不同联赛）。一个都不命中 → null。
- 显示名走壳里已有的 curated 字典（`leagueCopy`），**缺文案整格不印**（不回落 `mobile-legends-bang-bang` 那种裸 slug），配 parity 单测当闸——**这条闸只能长在壳里**（名册在域、文案在壳）。
- ⚠️ **只到项目级**：名册里是 `tennis` 不是 `wta-tour` ⇒ 网球卡印 `Tennis`。要印联赛级得新增线格式字段或第二份文案表，两条都被 D13 明文排除。

### Culture 子分类（culture subcat）= 14-tag 并集工作集的客户端桶
culture（`/prediction/culture`，root tag `pop-culture`）面的 facet = 官网 14 个真实 gamma tag 原样镜像（`art`/`music`/`celebrities`/`awards`/`mrbeast`/`movies`/`taylor-swift`/`gta-vi`/`tweets-markets`/`youtube`/`reality-tv`/`aliens`/`courts`/`eurovision`，偏名人/实体/事件味，扁平无嵌套；含长尾 `aliens`=3 / `eurovision`=2）。**数据模型 = tech 逐字同构**（照 [ADR-0076](../../docs/adr/0076-prediction-tech-facet-surface-third-instance.md)，无新 ADR）：① **工作集 = 这 14 个 facet tag 自身的并集去重**（≈264），**不并根 `pop-culture`**（官网 subcat badge = 该 tag 的 standalone 全集计数、非 `pop-culture ∩ tag`——`awards` standalone 54=官网徽标 vs `pop-culture ∩ awards` 仅 26 坐实）——∴ **每 event 必落 ≥1 桶、无 `Global` 余项桶**（`CULTURE_ROOT_TAGS` 与 `CULTURE_FACET_DEFS` 同一份清单两投影）。② **桶重叠非 partition**：官网 All 徽标（336）= Σ14 子档（重叠双计），我们 All = **去重并集 264**（内部自洽优先，侧栏 All === 网格卡片数）。URL slug = gamma tag identity；**唯一** `Tweet Markets`→`tweets-markets` 是 label≠slug（展示 label 走 copy，内核零映射）。坐实见 `.scratch/prediction-culture-surface/findings/01`。

### CommentStream（评论流）
详情页 Discussion 块 Comments tab 背后的**一条评论流**，identity = `CommentStreamRef { kind: "event" | "series", id }`（`id` 是 Gamma **数字** id——上游 `/comments` 只认数字，不认 slug）。
- **归属是纯结构判据**：event 有 `series[0]` 就挂 `series`、没有就挂 `event`，与 binary / multi / updown / game / weather 形态**无关**（[ADR-0088](../../docs/adr/0088-prediction-comments-read-only-mirror.md) D2；坐实见 `.scratch/prediction-comments/issues/03`）。
- 🔴 **一条流跨多个 [[PredictionEvent]]**：滚动系列（见 [[Rolling series]]）的每个窗口是独立 event，但共用 series 层的同一条流 ⇒ **updown 切窗评论列表不变**。挂错成 event 级会让 updown 评论区**永远空且像正常空态**，无红灯。
- **无 market 级评论流**：上游运行时只认 `Event` / `Series` / `PerpsAsset`（文档 enum 里的 `market` 是错的，422）。
- 计数徽章 = 该 parent 实体自己的 `commentCount`（挂 series 就是整条 series 的数），**不是**列表长度——两者实测会对不上（有 event 标 29 条却一行拉不出）。

_Avoid_: Discussion（那是壳里那块三 tab 容器的名字）、Thread（那是 [[CommentThread]]，回复串）、Feed。

### PredictionComment
评论流里的一条评论（上游 gamma `/comments` 的一行），**只读镜像**——本仓永不代用户发 / 回 / 赞 / 删 / 举报（上游写路四层封死，[ADR-0088](../../docs/adr/0088-prediction-comments-read-only-mirror.md) D1；坐实见 `.scratch/prediction-comments/issues/05`）。
- identity = 上游 `id`；`parentCommentId` 串回复，**严格一层**（回复的回复不存在）。
- 🔴 **正文的「空」有两种含义，必须分得开**，且**由结构而非两个可空字段保证**：entity 出判别式 `content = {kind:"text"} | {kind:"media"} | {kind:"text-media"} | {kind:"empty"}`（`text` = 剥不可见字符 + trim；`media` = giphy GIF）。`media` 档 = 纯 GIF 评论（合法、要渲，上游 `body` 线上就是 `null`），`empty` 档 = 剥完什么都不剩（不渲）。**不用「两个可空字段 + 壳自己组合」**——四种态里漏掉一种没有任何红灯。
- 🔴 **赞数口径 = BFF 按 `proxyWallet` 去重后的 `likeCount`**（只认 `reactionType === "HEART"`），与官网印的数字**逐条一致**；`reactions[]` 去重完即裁掉不上线。**去重是零边际成本**：读路进 BFF 的理由是体积（见 [[评论线格式（comment wire format）]]），而 BFF 为裁体积本来就已经把全量 `reactions[]` 吃进内存了——三种口径的上游流量一个字节不差。
  - 🔴 **差额不是「偶差 1」，量级是产品级的**（`.scratch/prediction-comments/findings/06`）：宽样本 1132 行合计 `Σ reactionCount` 比 `Σ 去重` 高 **13.2%**、31.7% 的行有正差；单条最坏 **25 → 1**（同一 proxyWallet 刷 25 行 reaction）。6 个实体里 4 个 Most liked 首屏顺序变、3 个有本该进前 6 的入侵者 ⇒ **印 `reactionCount` 会换掉置顶评论**，不只是数字差。官网 UI 实测**从未读过 `reactionCount`**。
  - **排序仍用服务端 `reactionCount` 序、候选集不按去重数重排**：官网那套「每次 Show more 把已加载全部重排」在 offset 分页下顺序不稳定，我们要分页稳定。⇒ **数字与官网一致、Most liked 顺序仍可能与官网不同**，这是刻意取舍。
  - ⚠️ 两条实测约束：`reactionCount` **可为负**（线上真见 `-1`）且**会小于 `reactions.length`**（1781 行里 20 例）⇒ 展示数钳 ≥0，**禁写「`reactionCount ≥ 去重数`」这条不变量**。`reactions[].profile.proxyWallet` 实测恒小写（841/841），去重仍按仓内 `sameAddress` 口径小写比较兜底。
- **不建模删除态 / 举报态**：上游被删的评论直接从结果里消失（无 tombstone 字段），`reportCount` 无消费方、连线格式一起裁。
- 剥不可见字符不是洁癖：实测置顶评论正文里塞满零宽空格（刷赞 / 绕去重用）。

_Avoid_: Post、Message、Reply（回复也是 PredictionComment，只是 `parentCommentId` 非空）。

### CommentThread（回复串）
一条根 `PredictionComment` + 它的直接回复。上游把根与回复放在**同一个扁平数组**里靠 `parentCommentID` 串，**分组是派生**（domain 投影，组件里不许裸算）。
- `limit` 只限根评论数 ⇒ **返回长度 ≠ limit**。
- 层级**严格一层**，没有嵌套树。

### CommentAuthor
一条 `PredictionComment` 的作者投影。**只取 `proxyWallet` 一个地址、原样不归一大小写**（同仓内既有口径：地址原样存、比较时才 `sameAddress` 小写）。
- 为什么只留一个：`proxyWallet` 是**持仓身份**（[[Holder badge（持仓徽章）]]、上游 `/positions`、赞数去重认的都是它）+ 展示名兜底的唯一原料；上游另给的 `baseAddress`（EOA）只服务于 `/comments/user_address/{addr}` 那个「看 TA 的全部评论」的面，**本轮不做** ⇒ YAGNI，并从线格式一起裁。
  ⚠️ 两者**不可互换**：`/comments/user_address/` 只认 EOA，传 `proxyWallet` 返空数组而不报错——将来真要做那个面，得回上游重取，别拿 `proxyWallet` 去试。
- 🔴 **展示名判据是 `displayUsernamePublic`，不是「`name` 非空」**：comments 实测 752 行零反例——`displayUsernamePublic=false` 的 `name` **全部**是系统占位串（`"Saucewalker22 - 10714"` 形态）。🔴 但 `true` **不等于真 handle**：holders 实测 721 行里 67/659 是 `0x<40hex>-<13位ts>` 的机器占位串，`dUP` 门挡不住（ADR-0065 A-20.3 订正 ADR-0088）。兜底链：「`displayUsernamePublic` 为真 ∧ 剥不可见字符后非空 ∧ 不是 `0x<40hex>-<ts>` 占位」的 `name` → `pseudonym`（系统可读假名，如 `"Beneficial-Act"`，**实测 5/752 缺失、不能当无条件档**）→ 截断 `proxyWallet` → `"Anon"`。占位识别只用 `^0x[0-9a-fA-F]{40}-\d+$` 一条 regex，**不做地址合法性判断**——实测一例畸形 `name` 是 41 字符伪地址，`name` 是自由文本。
- ⚠️ 官网的链跳过 `pseudonym` 直接截地址 ⇒ 同一条评论我们印 `Beneficial-Act`、官网印 `Saucewalker22 - 10714`。**是刻意的差**（按上游字段语义用，不按形态猜）。
- **链的落层**：走哪一档是**业务派生 ⇒ 归 domain**，判别式 `ProfileDisplayName = {kind:"handle"|"pseudonym"|"address"|"anon", value?}`；截几位地址（格式化）与 `Anon` 文案（Lingui）**归壳**。domain 不产出最终展示串——否则 i18n 拿不到那个词。
  🔴 判别式**住 `domain/value-objects/profileDisplayName.ts`、不住本 entity**：同一套上游 profile 语义被 comments 与 Top Holders 两个面共用，两处各留一份必然漂移（各只观测到一半占位形态）。
- 头像可缺省 ⇒ 壳侧必须兜底。无 ENS。

### Holder badge（持仓徽章）
评论作者在**当前 event** 上的持仓标签（稿里的 `2,370 Down`）。
- **不是 `PredictionComment` 自身的派生**——上游只给 `{tokenId, positionSize}`，**没有 side、没有市场名**；定侧要拿当前 event 的 markets 造 `tokenId → { label, 对手 tokenId, groupItemTitle }` 映射表 ⇒ 徽章是**外来投影**（entity × event 两个输入）。
- **份额 = `positionSize / 1e6`**（上游是 6 位小数的整数原始值，文档未成文、data-api 六组交叉验证钉死）⇒ 全程 BigNumber。
- **是净额不是持仓量**：同 market 的对手 token 要**相减**；门槛 0.1 份额，净额低于门槛不出徽章（负净额同样不出）；按净额降序**最多 8 个**。
- **side 走 [[OutcomeToken]] `label` 原样不译，绝不靠 index**（同 §isYesNo 的既有教条）；颜色走行内位次 tone，**不复刻官网的 `outcomeIndex`**。
  ⇒ 映射表与徽章各带一个 `sideIndex`（token 在**它自己那条腿内**的位次），**只服务壳的取色**：位次是 tone 的唯一合法来源（按侧名猜色在非-Yes/No 盘上必然标反），**不参与算术、不当 side 用**。
- **映射表随两个详情投影一起下发**（`EventDetailView` / `UpDownDetailView` 的 `outcomeTokenIndex`）——判据同 `commentStream`（[ADR-0088](../../docs/adr/0088-prediction-comments-read-only-mirror.md) PRD R4）：Discussion 挂在只吃投影的 body 里，不转发就只能给 body 开一个平行 prop。
- 🔴 **映射只覆盖当前 event**：`CommentStream` 挂 series 时评论跨多个窗口，别的窗的持仓查不到映射 ⇒ **静默无徽章**。官网的映射表同样是 event-scoped，**行为平价、不是我们做丢了**。
  ⚠️ **归因订正**（`findings/S1b`）：上游 `positions` **已按 parent entity 子树收窄**（netanyahu series 里 20 条带仓评论的 token 去重后全属同一 event）⇒ 上面这条限制在**数据侧不构成损失**。
  updown 面徽章实测覆盖率 **0.0%**（454 行 0 命中当前 live 窗、仅 1.1% 带任何仓），真因是**5m 窗上几乎没人边持仓边说话**，不是映射丢了。**不按面分档**（[ADR-0088](../../docs/adr/0088-prediction-comments-read-only-mirror.md) N2）。

_Avoid_: Position badge（会与 [[PredictionPosition]] 的账户持仓混）。

### Comment sort / Comment audience（排序档 / 受众档）
评论流的两个旋钮，**语义在 domain（枚举）、到线参数的映射在 infrastructure**，壳与 BFF 之间只传我们的枚举（窄白名单，同 [[Window slug codec]] 的既有 SSRF 闸口径）。
- 排序三档 `newest` / `oldest` / `most-liked` → 上游 `order` + `ascending`。⚠️ **官网只有 Newest / Most liked 两档，`oldest` 是我们自己加的**（接口支持）；上游默认序是 `reactionCount` 降序、**不是** Newest。
- 受众两档 `all` / `holders` → 上游 `holders_only`（**上游一等能力，不是壳侧过滤**；根与回复都过滤）。
- 🔴 **端点只认这两个封闭枚举，禁透传 `order` / `ascending`**：上游 `order` 吃任意真实字段名都返 200 ⇒ 透传等于把 BFF 变成上游参数的开放转发器，且缓存键爆炸。同 [[Window slug codec]] / `fetchSeriesWindows`「绝不接受调用方传数组」的既有 SSRF 闸口径。
- 分页**只有 offset、无游标**。

### 评论线格式（comment wire format）
自家 BFF 回给壳的评论 DTO 形状——与 [[浏览线格式（browse wire format）]] 同型但**是另一条线**（另一组 DTO、另一道闸）。
- **裁什么**：`reactions[]`（体积炸弹，updown Most liked 首屏实测 **145,980 B gzip 换 6 条**；6 个猜测参数全被上游静默吞、关不掉）在 BFF 去重成 `likeCount` 后整个丢掉；`reportCount` / `baseAddress` / `profileImageOptimized` 等无消费方字段一并裁。**这是读路进 BFF 的唯一理由——是体积不是 CORS**（我们的 origin 拿到 `access-control-allow-origin: *`，直连本可行）。
- 🔴 **不改结构**：线上保持上游那个**根与回复混在一起的扁平数组**，折成 [[CommentThread]] 是壳侧 domain 投影的活。同 ADR-0072 D2「不服务端预投影」；且上游保证「回复的父一定在同一页里」，壳侧折不会出孤儿。
- **端点只认封闭枚举 + 钉死页大小**：`GET /api/prediction/v1/comments?stream=event|series&id=&sort=&audience=&offset=`，**不认 `limit`**（`COMMENTS_PAGE_LIMIT = 6` 是产品常量不是调用方旋钮）。信封是 `{comments, rootCount, hasMore}` **不是裸数组**，🔴 **`hasMore` 判据是根评论条数不是数组长度**（`limit` 只限根、回复内联 ⇒ 返回长度恒 ≠ limit）。
- **配编译期闸 `CommentWireGate`**：同 `EventWireGate` / `MarketWireGate` 范式——`GammaCommentDto` 加了字段而 `shapeCommentDto` 没跟上即 tsc 报 `does not satisfy the constraint 'never'`。**漏裁方向（该带的没带）没有任何红灯**（客户端只是少画东西），本仓已为同型坑付过代价（`seriesSlug` 从线格式诞生起就漏在外面）。

### CommentTransport（评论实时通道）
`contexts/prediction` 的**第三条** WS 通道（前两条 = `PolymarketTransport` 实时价 / `CryptoPriceTransport` 标的价），
喂 [[CommentStream]] 的增量：`wss://ws-live-data.polymarket.com`，`topic:"comments"` + `filters:{parentEntityID, parentEntityType}`。**文档零记载，全部靠实测**。
- 🔴 **不并进 `PolymarketTransport`**（host 与协议全不同）；🔴 **也不与 `CryptoPriceTransport` 共 socket**——两者**同 host**，
  但 ADR-0065 A-9.3 那条「后订替换先订」是**同 topic 两 symbol** 测出来的，**跨 topic 未验**，赌错的形态是「生产静默半瘫、测试全绿」。要复用得先补跨 topic 实测。
- 吃 `comment_created` / `comment_removed`；`reaction_created` / `reaction_removed` **v1 忽略**（赞数随时在动、不影响可读性，少两条写状态的通道）。
- 长连**必须补 30s 裸 `PING`**（不发心跳实测 ~85s 被关）；WS 是**文档未成文**端点 ⇒ 恒 120s 轮询作降级、**不接 transport 健康信号**。
- 🔴 **帧不写进 React Query cache**：往 page 0 插会让后续 `offset` 整体位移，而上游**无游标** ⇒ 自制重复与漏项。改走 hook 内前置缓冲区 + 按 `id` 合并去重。
- updown 的订阅挂在 **series** parent 上 ⇒ **切窗不重订**（`parentEntityID` 不变），零连接 churn。


## Phase-1 边界

只读浏览面：Trending 网格（binary + multi 卡）+ 搜索 + event 详情（概率图 + 只读赔率面板）+ 本地收藏。**全程零身份 / 零下单 / 零签名。** 概率历史图数据 = CLOB **`POST /batch-prices-history`**（一发拿 ≤20 条腿 → `asset_id → {t,p}[]` map；单条版 `GET /prices-history` 已随多线图退役）。实时价 = `PolymarketTransport`（context 私有 WS，按 `clobTokenId` refcount fan-out）——**只喂头部大字与卡片，不喂图**（见 §`p`）。

Order / Trade / Position / Profile / Rewards / Comments 等域**留位、标 phase，Phase-1 不落码**——完整分期领域地图见 [ADR-0065 § Addendum](../../docs/adr/0065-prediction-polymarket-context-integration.md)。
（**`OrderBook` 深度已于 Phase-2 兑现**、不再是留位——见 §PredictionOrderBook + 下方 §Phase-2 边界（盘口面）。）

## Phase-2a 边界（下单票据草稿面）

详情页把只读赔率面板换成**下单票据**：真实 tick / 真实两侧价 / 真实估算 + outcome 行可选侧。**仍零身份 / 零提交 / 零签名**——`Order Intent` 即提交 seam，接 SDK 是 Phase-2b。刻意的缺席（**别当漏做**）：

| 缺席项 | 为什么 |
|---|---|
| Sell 禁用 | 卖 = 卖手里的 outcome token，需持仓（Position / My Predictions 是 Phase-2） |
| 无 Max 按钮 | Max 的唯一语义是买入力，无身份时填什么都是假数字 |
| CTA 不提交 | 签名 / SDK / 真钱是 Phase-2b（Polymarket 无活 CLOB testnet，冒烟须 mainnet 真钱） |
| 无费用行 | `fd.e` 在费公式中的位置官方未写明 + maker/taker 成交前不可知（见 §toWin / cost） |
| market 不吃 `/book` | 精确滑点须 ladder 深度（Phase-2 交易面）；当前按 midpoint 估并明标估算 |
| GTD / Expiration 下拉 | 无提交则三条时间约束无从验证 → 只渲 GTC「Never」纯文本，不给假 chevron |

## Phase-2 边界（盘口面）

详情页每个 outcome 行**可展开**（单开手风琴），露出三 tab 面板：`Order Book`（实装）/ `Graph` / `Resolution`（各自单独一票，当前是占位空壳）。**仍零身份 / 零下单 / 零签名——盘口只读**，点档位不回填票据（属票据面，Phase-2b）。

盘口数据 = **REST 首帧 + WS 增量**（**REST 首帧不是可选项**，机理与配套的竞态守卫见 [ADR-0065 Addendum 5 H-6](../../docs/adr/0065-prediction-polymarket-context-integration.md)）。

刻意的缺席（**别当漏做**）：

| 缺席项 | 为什么 |
|---|---|
| `Maker Rebate` / `Rewards` chip | Rewards 是独立域（流动性激励语义），ADR-0065 标 Phase-2 未接 |
| 粒度（step）选择器 | 官方有、设计稿无；设计稿是功能范围权威 + YAGNI |
| Recent Trades / 成交流 | 官方与设计稿在此面都没有 |
| 点档位回填限价 | 属票据面，盘口只读 |
| 冷启动的 Last | REST 的 `last_trade_price` 方向不可知，救不了场 ⇒ 首笔 WS 成交帧之前显 `—`（接受的代价） |
| mobile 壳 | ADR-0065 决策：prediction 只 web |

## Phase-2c 边界（My Predictions 只读账户面）

`/prediction/mine`：**只读持仓查看器**——Data API（`data-api.polymarket.com`）**全公开免鉴权**，只认一个 `PredictionAccount` 地址 ⇒ **本面零鉴权、零写路径、零签名**。落地 = `infrastructure/data-api`（ACL：`safeBN` 归一 + `proxyWallet→PredictionAccount` 改名）+ `PredictionPosition` / `PredictionPositionsSummary` / `PredictionActivity` 读模型 + 三个 headless hook；JSX 全在 `apps/web`。完整决策见 [ADR-0065 Addendum 6](../../docs/adr/0065-prediction-polymarket-context-integration.md)，实测凭证见 [FINDINGS](../../.scratch/prediction-my-predictions/FINDINGS-data-api-semantics.md)。

⚠️ **诚实定性**：Phase-2b 未落地 ⇒ 用户在 Polymarket 下不了单 ⇒ **本面对当前真实用户结构性恒空**。它是为 Phase-2b 铺的管道；今天的可验证性由 dev 地址覆盖（`VITE_POLYMARKET_DEBUG_ADDRESS`）提供——**这不是遗漏，是刻意接受的排期代价**。

**取数铁律（全是「拒绝静默截断」的同一条）**：`sizeThreshold=0` 必传（默认 1 会静默隐藏碎仓）· `limit=500` **续拉至不满为止**（实测恰好返 500 ⇒ 「满页」与「被截断」不可区分）· 撞 `offset` 顶（10000）**响亮报出** · History 用 `/activity` 不用 `/trades`（后者 `takerOnly` 默认 true）· 含 `redeemable` 行（那是用户真实的钱）。

刻意的缺席（**别当漏做**）：

| 缺席项 | 为什么 | 何时点亮 |
|---|---|---|
| ~~**Cash 卡**~~ ✅ **已点亮**（票 02） | 原因已被证伪：「链上 `balanceOf` = 0」是**拿 USDC 去量 pUSD 账户**所致（同一地址 pUSD = 12,689,119.11）。**链上读 pUSD 免鉴权、任意地址可查** ⇒ `/balance-allowance` 的 L2 限制绕得过去。且它就是**充值的到账信号本身** | ✅ 已实现 |
| **Portfolio 卡** | 官方无「持仓+现金」合计口径；`/value` 返回的就是持仓市值 ⇒ 照稿 = 同一个数印两遍 | 随 Cash |
| **Today's PnL 卡** | leaderboard `DAY.pnl` 语义官方未定义（含不含未实现 / 滚动 24h 还是 UTC 零点），且**全 spec 无地址维度净值时间序列** ⇒ **% 无分母** | 需自建快照账本（未规划） |
| ~~**Orders tab**~~ ✅ **已点亮**（ADR-0071） | 两条推迟理由失效其一：Phase-2b 下单已通 ⇒ 空态「Place one from any market」成真话。另一条（挂单只有 CLOB `GET /data/orders`、**L2 鉴权**、**无公开 endpoint**）是协议事实、绕不过 ⇒ **接受它打破本页零签名**：光看列表就要一次解锁签名（走连接的钱包、不吃 DEV 覆盖）；撤单/全撤走 L2 HMAC、**零额外签名**（源码坐实，非 perps 的 EIP-712）。见 §Open Order | ✅ 已实现 |
| **Deposit & Withdrawal tab** | ✅ **复验已做**（票 03）：拿三个**真的** deposit wallet 复扫**仍 0 命中**，含一个**刚收过真钱 bridge 充值**的（0 行活动）⇒ **bridge 充值根本不产生 `DEPOSIT` 活动行**，「只对 deposit-wallet 流记账」假说**被证伪**。顺带实测到未取样过的新 type **`YIELD`**（由 `shape` 兜底形态正常接住） | 无来源 ⇒ 不做 |
| ~~**Deposit 按钮**~~ ✅ **已点亮**（票 04） | 当年不做是因为「无桥；壳里现成的是 **HL 的桥**（另一条链、另一个资产）」——**现在 Polymarket 自己的桥通了**（就地弹窗 `PredictionDepositDialog`，零签名，13 链；整页路由已随 [ADR-0081](../../docs/adr/0081-prediction-deposit-dialog-not-page.md) 删除）。**不复用** funds 的 Universal Deposit Modal（per-venue funding，ADR-0066 决策 3）。**Withdraw 仍不做**（反向对称，独立一票） | ✅ 已实现 |
| **Sell / Close / Redeem 动作** | 全是写路径。且稿里 Sell/Close 本就只跳详情页、**却跳去一张 Sell 被禁用的票据**，与市场标题同址 ⇒ 同一跳转印三遍 | Phase-2b |
| **`/closed-positions`** | 字段集不同（无 `currentValue`/`cashPnl`）⇒ 硬塞同表要造两形状联合读模型。已结算痕迹在 History 的 `REDEEM` 行本就有 | 有真需求再评 |
| **handle / 头像（真实 profile）** | 源是 Gamma profiles，ADR-0065 标 defer。具体人名编不得 | defer |

**判据**：一个当前无论如何填不满的槽，渲出来就是对用户的承诺违约；渲 `—` 比不渲更坏——它承诺「将来会有」而我们说不清何时。（沿 `PredictionPage` `ActivityState` 的既有教条。）⇒ **3 个 tab**（Positions / **Orders** / History；Deposit & Withdrawal 仍砍），非稿子的 4 个；统计卡 **4 张**（Cash 已随票 02 复活；Portfolio / Today's PnL 仍不可能）。

⚠️ **Orders tab 是本页唯一的认证面**——Positions/History 的「零签名」不适用于它（挂单是私有 CLOB 数据）。别把它的签名/写路径当 bug 去「修掉」；那是协议决定的，见 §Open Order + ADR-0071。

🔴 **错地址 = 静默空**（HTTP 200 + `[]`，不报错）⇒ 接错身份的表现是「页面空着」而非「页面炸了」。
✅ **身份 seam 已接通**（票 03）：此前查的是 owner **EOA**，而真实用户的持仓在其 **deposit wallet** 里 ⇒ 对真实用户整页恒空。bug 一直没暴露，是因为**调试路径与真实路径在测两种不同种类的地址**（调试值 whale 本身是个 type-1 proxy，持仓真在它身上）。现由 `usePredictionAccount` 解析出 active 账户地址；**DEV 覆盖的语义已钉死：传入的是「账户地址」本身、不做推导**。

## Phase-2 边界（充值 / 资金面）

架构与四条硬决策见 **[ADR-0066](../../docs/adr/0066-prediction-deposit-account-model-and-per-venue-funding.md)**（账户是复数 · 地址语义进类型系统 · 不引官方 SDK · per-venue funding）。实测证据（含可复跑脚本）：[`.scratch/prediction-deposit/findings/A-account-model-and-bridge.md`](../../.scratch/prediction-deposit/findings/A-account-model-and-bridge.md)。

**充值全程零签名**（B 档 $2.2 真钱 mainnet 冒烟坐实）⇒ 落 ADR-0013 **读身份侧**，连上钱包即有，**不等 `TradingSigner` / Enable Trading**。**bridge 不部署钱包**——钱在、合约不在；部署推迟到**首次下单**（那条路本来就要签名）⇒ **属 Phase-2b，不是充值的事**。

**三条最容易踩的硬规则**：

| 规则 | 为什么 |
|---|---|
| 收款目标**只收 `PolymarketWallet` VO、禁裸 `string`**，且 **EOA 档运行时拒绝** | `POST /deposit` 对**任何**地址都返 201 且不校验语义，而 EOA 持有的 pUSD **不算 buying power** ⇒ 传错 = 钱到账、余额可见、**永远不能下单、全程零报错** |
| `credited` 唯一判据 = **链上 pUSD 余额变化**；`/status` **仅作过程展示** | `/status` 的 COMPLETED **≠ pUSD 到账**——实测它的腿终点是 **USDC.e**，Collateral Onramp 包装成 pUSD 那步**不在它里头** ⇒ 只靠它判定**会在包装步失败时误报成功** |
| 链 / 资产 / 最小额**零硬编码，实时拉 `/supported-assets`** | 文档在「可枚举的事实」上**系统性落后于实现**（15 vs **13** 条链、Ethereum 最小额 $7 vs **$5**、字段 `tvm` vs **`tron`**） |

⚠️ **`/status` 返回该 bridge 地址的\*\*全部历史\*\*转账**（不只在途那笔）⇒ 必须按 `createdTimeMs` 过滤，否则有历史的地址会被永久判成「刚充过值」。

🔎 **常量漂移探针（`pnpm polymarket:drift`）**：不引 SDK 的代价是那组推导常量从 SDK **sourcemap** 挖来、全标 `@internal`、官方改动不通知我们，而失败模式是**我们算出错地址 → 用户打钱过去 → 静默丢钱**。探针比对 npm 当前发布版 + 链上 `factory.BEACON()` + pUSD 合约 + **bridge 地址族金丝雀**（新的非-EVM 链会冒出新地址族 ⇒ 那是「链→族映射默认落 evm」这条权衡的兜底信号）。**CI 每日 schedule 跑，不进 PR 闸**（漂移不是任何 PR 引入的）；脱网优雅退出 0。**别删它**——理由见 ADR-0066 决策 2。

**刻意不做**：提现（`/withdraw` + `CollateralOfframp`，反向对称、独立一票）· type-1/2 账户下单（只**告知**，选项 C）· 账户切换器 · 把历史账户的钱搬到 active · approve/allowance（**下单**前置不是入金的一部分）· `/quote` 费率预览 · 大额引导（>$50k）· Amoy/testnet（**bridge 不认 80002**）。

## Phase-2b 边界（Enable Trading 门 + 下单提交）

架构与决策见 **[ADR-0067](../../docs/adr/0067-prediction-enable-trading-gate-and-sdk-risk-tiering.md)**（三步只有两步 · SDK 按风险分层双包 · license 是硬闸 · approve 用 SDK 全集）。术语见 §Enable Trading / §Deposit Wallet Deployment / §Trading Approvals / §L2 Credentials。

**门 = 两步（Deploy + Approve），状态显式、逐步同意**：票据 CTA 在未就绪时变 `Enable Trading`，
每一步都由用户单独确认；context 决定当前可执行步骤，壳不能越序。**不藏进「买入」按钮**——approve
缺失与余额不足在 UI 上是同一个「下单失败」，而 `/balance-allowance` 是缓存不是链上真相。

**SDK 按风险分层（双包，刻意的）**：

| 路径 | 包 | 为什么 |
|---|---|---|
| **订单（热）** | `@polymarket/clob-client-v2`（MIT / stable / 文档钦定） | POLY_1271 支持完整，**ERC-7739 外层 wrap 包内实现** ⇒ 不手搓 |
| **setup（冷，一次性）** | `@polymarket/client`（**beta**，MIT，**lazy import 单独切包**） | beta 的失败模式被关在「setup 没走完」里，**永远碰不到「签错一笔单」** |
| **relayer** | ❌ `@polymarket/builder-relayer-client` **不引** | **package.json 无 license 字段 + GitHub repo 无 LICENSE 文件 = 默认 all rights reserved**。讽刺的是它是官方唯一钦定 TS 组合的一半 |

⚠️ **`BuilderConfig` 在两个包里是两个不同的类型**（clob 里是 `{ builderCode: string }` 接口；relayer/`builder-signing-sdk` 里是收 HMAC creds 的 class）。**同名不同物。**
⚠️ **`builderCode` 是 client 构造级的**（`ClobClientOptions.builderConfig`），**不是 `createAndPostOrder` 的参数**——ADR-0065 E-3 原文写错，[ADR-0067](../../docs/adr/0067-prediction-enable-trading-gate-and-sdk-risk-tiering.md) 已订正。它落到签名 order struct 的 `builder`（bytes32）字段。

🔴 **无 testnet，且是永久的**：Amoy 上 pUSD / Exchange / Factory **都是真部署**，但 **CLOB 无 Amoy host** ⇒ 下单路径**在 testnet 上无处发单**。`CLAUDE.md`「签名活路径需 testnet QA」在此 **carve-out ⇒ mainnet 小额真钱冒烟**（先例 ADR-0064）。现成弹药：ADR-0066 遗留的 **2.2 pUSD @ `0x7f25d6b5…`**。

**门与提交同票交付、不拆**：approve 集**只能靠真下一单验证** ⇒ 只做门 = 交付一个无法证明自己正确的东西，且对用户零价值（点完 Enable Trading 还是不能买）。

**刻意不做**：type-1/2 账户下单（沿用 ADR-0066 选项 C，只**告知**历史资金）· EOA type-0 直连（ADR-0065 最坏退路；且实读事实：**EOA 档 approve 不走 relayer、逐笔串行自付 gas**，那一步会是十几笔交易而非一次签名）· 持久化 L2 creds · 自建 approve 子集 + 清单漂移探针（**ADR-0066 的 `pnpm polymarket:drift` 照旧保留，那盯的是钱包推导常量、别一起砍**）· mobile 壳。
