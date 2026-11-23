# Outcome Context — 术语表

> HIP-4 预测市场（Outcome Markets）bounded context。协议文档见 [HL HIP-4](https://hyperliquid.gitbook.io/hyperliquid-docs/hyperliquid-improvement-proposals-hips/hip-4-outcome-markets)。

## 术语

> **写路径**：本 context 的每个写按钮都折成一个 `TradingWriteAction`（成品动作）落在 `headless/actions/`；契约与折叠工厂归 account，词条见 [`contexts/account/CONTEXT.md` **TradingWriteAction（交易写动作）**](../account/CONTEXT.md)（ADR-0108）。


### OutcomeQuestion
一个可交易预测事件，对应 HL `outcomeMeta.questions[]` 中的一个条目。
- `questionId`：HL 分配的整数 ID
- `name`：人类可读赛事名，如 `"World Cup: Saudi Arabia vs Uruguay"`
- `slots`：该问题下所有未结算的 `OutcomeSlot`，按 `namedOutcomes` 顺序排列（已从 `settledNamedOutcomes` 过滤）
- `firstYesCoin`：第一个 slot 的 Yes coin（`slots[0].yesCoin`），SymbolSelector 点击跳转的默认目标
- `fallbackOutcomeId`：HL `outcomeMeta.questions[].fallbackOutcome` 原样透传——未归入任何 named outcome
  的残余腿，不可交易、不进 `slots`。持仓侧用它识别该腿产出的 `Fallback-Yes/No` 行（数值列留空、不可点、
  不可平，SIGLA-1450）

### StandaloneOutcome
`outcomeMeta.outcomes[]` 中未被任何 question 的 `namedOutcomes`、`settledNamedOutcomes` 或
`fallbackOutcome` 引用的独立市场。它以真实 `outcomeId` 为 identity，自身即卡片标题来源，且只含
一个由自身 `sideSpecs` 定义两侧的 slot；不得伪造 `questionId`。`OutcomeBrowseMarket` 是
`OutcomeQuestion | StandaloneOutcome` 的判别联合，两壳共同消费这一 browse universe。

browse universe 由两条读 join（SIGLA-1153）：慢变 **meta**（`outcomeMeta` / 模板 / perp 分类，mobile 可落盘）
与实时 **market data**（`allMids` 子集 + spot asset ctx，不落盘）。live 未到时 `volume24h` / `noVolume24h` /
`openInterest` / `yesChance` 是 `undefined`（未知，UI 画占位，不当 0）；`useOutcomeUniverse` 的 `isReady`
只管 meta，估值类消费方须等 `isMarketDataReady`。

_Avoid_: card = question、standalone 伪造 question、只查 active namedOutcomes 做 ownership

### OutcomeSlot
一个 browse market 下的可交易 outcome。question 卡中对应 `namedOutcomes[i]`；standalone 卡中对应
该 market 自身的真实 outcome identity。
- `outcomeId`：HL 整数 ID（如 `10395`）
- `name`：slot 名称，如 `"Saudi Arabia"`、`"Draw"`
- `yesCoin`：Yes 侧 HL coin（`"#" + outcomeId × 10`，如 `"#103950"`）；No 侧见 §OutcomeSide
- `yesChance` / `noChance`：按各侧 coin 从同一 universe 的 `assetCtx.markPx` 读取，用作概率展示（0~1）；缺该侧 mark 为 `undefined`，不从 mid 或另一侧补数（SIGLA-1353）
- `yesMarkPx` / `noMarkPx`：与 `yesChance`/`noChance` 同源的各侧 `assetCtx.markPx`（outcome 价=概率），供持仓
  Entry/Mark Price · Position Value · PNL 估值；缺该侧 ctx 为 `undefined`（SIGLA-1449，此前误接 `allMids`
  已纠正）
- `yesOrderMidPx` / `noOrderMidPx`：各侧 `allMids` 原值，只供持仓行内平仓市价单的 IOC 滑点参考 mid——与上面的
  估值 `markPx` 刻意解耦，Close All 的成交基准不随估值口径切换而变（SIGLA-1449）
- `venue`：该 outcome 的 **Venue**（见下）；非空字符串逐字保留，缺失或空字符串为
  `undefined`，不猜测、不翻译、不补默认值

### Venue（部署方短名）
HIP-4 deployer 的公开短名（2–4 位小写字母，如 `out` / `skew` / `txyz`），随每个 `outcomeDeploy`
action 必填（[HIP-4 deployer actions](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/hip-4-deployer-actions)）。
wire 上是 outcome 顶层 `venue`；`outcomeMeta.deployers[]` 给出全部 venue ↔ deployer 地址。
question 的 Venue 取其名下 outcome 的 Venue（同一 question 内恒一致）。协议自发的 Recurring
市场没有 Venue。Venue 是浏览页 Deployer 筛选与卡片徽标的唯一来源，与分类正交。
Deployer 下拉的选项 = 在架市场出现过的 Venue 去重后升序（`outcomeVenues`，经 universe 发布），
对齐官方 `/outcomes`（SIGLA-970 FINDINGS §4）；不取 `deployers[]` 的 wire 顺序，没有在架市场的
deployer 不进下拉。

_Avoid_: 把 Venue 当分类、用 deployer 地址做展示、给无 Venue 的市场补 `out` 之类默认值

### Template-backed presentation

HL testnet 的 `outcomeMeta` 会把部分 question、outcome 与 `sideSpecs` 名称编码为
`template:*`，并把展开参数放在 pipe-delimited `description` 中。`template:*` 是 wire
identity，不是可展示的领域名称：HL ACL 必须在 `OutcomeInfoRepository` 装配
`OutcomeQuestion` / `OutcomeSlot` 前完成归一化，web/RN 壳不得理解模板语法。

- 模板市场（question / standalone / question 名下 outcome）的展示名与两侧名，按官方客户端算法
  把 `outcomeTemplates` 的模板 `name` / `standaloneOutcome.sideNames` 代入市场自身 description 的
  keyword 取值，与官方 /outcomes 卡片逐字一致（SIGLA-975，`.scratch/outcomes-hl-parity/FINDINGS.md`
  §1.2）：`uInt` / `uDecimal` 加千分位、`dateTime` 按 viewer 本地时区渲染（其前的 `at` 改 `on`，
  紧随的 ` UTC` 删掉）、`hlPerp` 原样（**保留** `xyz:` 等 dex 前缀，官方如此）。
- outcome 的 label 只读取自身 `name` / `description`；participant、draw、policy-rate 等身份不依赖
  `namedOutcomes` 数组位置。Recurring 不走模板，标题与 price bucket 档位由 metadata 生成。
- `outcomeTemplates` 读失败或 keyword 缺值时，退回人类化的模板 id（如 `Sports Spread`），
  不抛错、不返回空字符串，也不把原始 `template:*` 交给下游。非模板 wire 两侧名
  `template:Yes` / `template:{shortNameA}` 等由 `resolveOutcomePresentation()` 展开。普通可读
  name 保持原样。

官方文档只定义 [`outcomeMeta`](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/spot)、
[HIP-4 Outcome Markets](https://hyperliquid.gitbook.io/hyperliquid-docs/hyperliquid-improvement-proposals-hips/hip-4-outcome-markets)
及 [outcome asset encoding](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/asset-ids)，
未书面定义 template 展开格式或分类表；上述具体文案规则以 testnet wire + 官方客户端 parity
证据为准，不视为协议不变量。

### OutcomeSlug
outcome 的一个 side 在 URL（`/trade/<slug>`）中的标识，与官方 `app.hyperliquid.xyz` **逐字一致**
（ADR-0162，取代 ADR-0029 的自有格式）：官方链接贴进 Sigla 能打开对应 side，Sigla 链接也能贴回官方。

```
body = {outcome 名}-{side 名}
  question 的 named outcome → {question 名}-{body}
  standalone Recurring priceBinary → {body}-{mon-dd-hhmm}
slug = venue ? {venue}:{body} : {body}   （两段各自归一：小写、删标点、空白成 -、合并 -）
```

名字取 wire 原文，不取展示名：带 Venue 的模板市场按模板代入 keyword（dateTime 恒 UTC + `UTC`，
数字不分组），Recurring 用 `{underlying} above {targetPrice}` / `{underlying} price range …`，
其余用 wire `name` 与 `sideSpecs[].name`。slug 由 ACL 生成，随 `OutcomeSlot.sideSlugs`
（下标 = binary side）发布；建不出 slug 的 side 不可经 URL 进入。

示例（2026-10-04 mainnet，官方实测原样落地）：
- Recurring 二元 → `btc-above-84888-no-oct-05-0600`
- Recurring 区间 → `btc-price-range-oct-05-0600-below-83190-yes`
- 模板 question（venue out）→ `out:federal-reserves-open-market-committee-october-2026-rate-decision-no-change-yes`
- 模板 standalone（venue txyz）→ `txyz:tennessee-titans-v-baltimore-ravens-total-465-under`

解析：输入按官方口径归一后在**全部** side 里精确匹配（多档 question 的 side 1 不折叠到 side 0），
撞名时 outcome id 大者胜（同官方）；大小写 / 标点变体命中后纠正为规范 slug；解析不到的 slug
（已下架、旧格式、question 的 fallback outcome）web 回 Outcomes 列表页、mobile 回落默认 perp。
`resolveOutcomeLocator` 是 outcome 的定位串规范化（另认 raw outcome coin `#<token>`，通知用）；同步
语法判别归 kernel `classifyTradeLocator`（ADR-0180：`:` 之后归一含 `-` 即 slug，带 `-USD` / `-USDC`
计价后缀的单段 coin 除外），归一函数 `canonicalizeOutcomeSlug` 同在 kernel。

slug 规则是对官方客户端的行为观察（`.scratch/outcomes-hl-parity/FINDINGS.md` §1），不是协议不变量。

### 活跃 Outcome Coin（Active Outcome Coin）
用户当前选中的 outcome slot，以 OutcomeSlug 为 store key（`@sigla/outcome` Zustand store）。
- `selectOutcomeCoin(slug)`：写入
- `subscribeActiveOutcomeCoin(cb)`：出向订阅
- `useActiveOutcomeCoin()`：UI 读取

Slug 是 canonical truth；raw coin（`#103951`）由 `useActiveOutcomeMarket` 在 universe 就绪后解析。

### outcomeYesCoin
纯函数 `outcomeId → "#" + outcomeId * 10`，编码 HL Yes coin 字符串。协议 VO，不包含 URL 路由逻辑。

### OutcomeTicker（交易页当前侧行情）

`useOutcomeHeaderStats` 按当前 URL 的 raw coin 与对侧 coin 读取 `activeSpotAssetCtx`：SDK
`activeSpotAssetCtx` 方法实际订阅 `activeAssetCtx`，复用 kernel transport/CoinFeed。实体在 feed
写边界归一化，data 持有与 display 合帧独立，释放后不保留旧订阅值。
Chance = 当前侧正且有限 mark × 100；Price = 当前 mid ?? mark（零/非法值占位，无订单 clamp）；
24h Change = 当前 mark 与非零 prevDay；Volume = 当前 dayNtlVlm，tooltip 取 dayBaseVlm。
header OI = 两侧 circulatingSupply 平均，缺可信任一侧占位。Recurring 的标的取结构化
`recurring.underlying`，expiry 沿 `settlesAt`，只在 header 订其 perp mark；非 recurring 不显示时间格。
这些是官方 trade header 客户端展示口径（SIGLA-1196 FINDINGS），browse 的 `yesChance`/卡量/
名义额 OI 与订单精度仍沿各自既有契约；JSON universe 缓存仍只存 DTO。

### Outcome Spread

`useOutcomeRawOrderBook` 独立保留 Yes coin 的未分组 `l2Book`，与可视 grouping 解耦。
先经 `projectOutcomeBookSide` 切到当前 Yes/No 侧，再由 `projectOutcomeSpread` 取首档：
`spread = ask − bid`，`mid = (ask + bid) / 2`，`spreadPct = spread / mid × 100`。
任一侧缺失、价格非有限或中点非正时，`mid/spread/spreadPct/spreadBps` 全部为 `null`。
`bbo` 本轮在 outcome coin 未观察到回调，不视为协议不支持；实测与选源证据见
`.scratch/sigla-1167/FINDINGS.md`，格式契约见 [WS subscriptions](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions)。

### OutcomeSide（Yes / No）
一个 `OutcomeSlot` 有**两个**可交易 token，对应 HL `outcome.sideSpecs[]`：
- **Yes** = `#{outcomeId*10+0}`，**No** = `#{outcomeId*10+1}`。
- 下单 asset id（order action `a` 字段）= `100_000_000 + (outcomeId*10 + side)`，即 `1e8 + parseInt(coin.slice(1))`；side: Yes=0 / No=1（来源 [HL asset-ids](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/asset-ids)）。

⚠️ **官方文档仍未书面钉死 `side=0 → Yes`**：asset-ids 页只定义编码
`10*outcomeId + side`（`side∈{0,1}`，称 "binary side"），HIP-4 只说 side label 来自
`outcome.sideSpecs[]`。2026-08-24 官方 testnet 客户端 DOM parity 实测补足行为证据：
`outcome-feed-card-s-14433-side-0-row` 显示 `sideSpecs[0] = Yes`，avatar coin 为 `#144330`，
同类多个市场一致。因此 ACL 按 binarySide 索引关联 `sideSpecs`；metadata 缺失、索引越界或
显式 token 与编码冲突时必须降级为未知并禁止写入，不能仅凭展示字符串猜 side。

**Yes/No 订单簿合并共享流动性**（HIP-4）：「买 Yes @ p」≡「卖 No @ (1-p)」。故 No 侧盘口/中间价可由 Yes 侧镜像派生（`px → 1-px`、bids↔asks），无需额外 WS 订阅。

### 盘口数量单位 `Shares`

outcome 盘口的 base 数量单位与成交列表数量单位恒印 `Shares`（份额），沿用 09-29 设计稿。
官方盘口以 side 名作 base 数量单位；Sigla **刻意偏离官方**，使用跨 side、跨市场一致的计量名。
side 名来自 `sideSpecs`，不恒为 `Yes` / `No`（[HIP-4 Mechanics](https://hyperliquid.gitbook.io/hyperliquid-docs/hyperliquid-improvement-proposals-hips/hip-4-outcome-markets#mechanics)），
还可由模板展开成具名选项（见 §Template-backed presentation），表达的是哪一侧，不是数量单位。

接线由 [`OutcomeOrderBookView.tsx`](../../apps/web/src/pages/trade/outcome/OutcomeOrderBookView.tsx)
的 ``baseUnitLabel: t`Shares` `` 注入
[`MarketConfig.baseUnitLabel`](../../packages/widgets/src/order-book/types.ts)；widget 复用该标签展示盘口与成交列表。

### 盘口分组（Order Book Aggregation）
HL 服务端按 `nSigFigs` 与可选 `mantissa` 描述的分组口径合并 Outcome 价格档位；用户看到的数值 step 是该口径在当前 best bid 下的展示投影，不是 Outcome 市场的价格 tick。Outcome 使用自己的候选与默认口径，不复用普通 perp/spot 的市场精度政策；Sigla 与 HL 官方客户端保持相同的服务端分组语义，而非仅复制下拉标签。

默认视图复用壳共享SDK socket上的增量 `l2`（每侧最多20档）；同coin切descriptor等旧退订ack。可识别坏链串行恢复，持续失败降到未分组full慢 `l2Book`，控件实际id同时变full且不写用户偏好；retry或重入恢复原descriptor。金融full输入仍用原 `l2Book:coin`，context保留entity解码与市场政策。见 [ADR-0098 Refinement](../../docs/adr/0098-hyperliquid-native-order-book-aggregation.md)。
_Avoid_: 把固定五位价格显示当成分组 step、复用普通 perp/spot 的默认口径、在默认精度盘口上二次本地分桶、硬编码固定候选列表

**导航 side-aware**：browse 二元行各自保留 `sideSpecs` label、binary side、coin 与 slug；点击
side 1 后 URL、active-market resolver、交易页标题与盘口都保持 side 1。下单面板仍可在两侧间切换。

### Outcome 订单运行时（OutcomeOrderTicketRuntime）
`useOutcomeOrderTicket` 装配稳定 controller、即时 received 输入与展示成品；生命周期机制继承 kernel **Order Ticket Runtime**（与 perps / spot 同一份），本 context 只注入草稿 editor、裁决 resolver 与受理语义（`resting` / `filled` 受理后若草稿未改则清空价与量、`writerNotReady` 恒不可用）。received 把 Yes / No **两侧**的可用 share 与 mid 都读进来，裁决与过渡按草稿当前 `outcomeSide` 取一侧——切侧是编辑，不等接收层重读。草稿不绑市场：市场与账户归入实例身份，换身份即接管时清空价与量（方向 / Yes/No / 订单类型保留）；路由带来的 Yes/No 侧由壳在路由键变化时经 `dispatch` 落库。票据收壳的 `demand: MarketDataDemand`（ADR-0115 / ADR-0130）；壳经 `useOutcomeOrderTicketSelection` 读快照字段，下单写动作经 `runtime.createAction` 与 perps / spot 同一条组装路径（无确认页：确认 seam 恒放行，冻结载荷只含 `vars`）。
_Avoid_: 每次 render 现算裁决、hook 内 `useState` 管提交态、硬编码 `ACTIVE_MARKET_DATA_DEMAND`

### 提交尝试（Submit Attempt）
用户对一张「可表达但不可提交」的 outcome 下单草稿点了下单。尝试是 ticket 的逐侧状态（切订单类型 / 提交成功 / `clearAfterSubmit` 重置清零），不是壳的 UI 状态；它决定空必填类问题（`missingPrice` 空限价、`missingSize` 空数量 / 金额）是否亮出，并由 `run()` 返回本次尝试该聚焦的字段：按订单类型的必填视觉顺序（limit：价格 → 数量；market：数量）取第一个空框，否则主原因所在字段。按钮只在点了也毫无意义时 `unavailable`（`missingMid` 行情未到、`writerNotReady` 写口未装配），空数量 / 空价 / 余额不足 / 低于最小名义价值一律可尝试。主原因优先级归内核（空数量 > 空价 > 非法数量 > 非法价 > 余额不足 > 最小名义价值；`unavailable` 恒压过）。口径见 ADR-0107 Addendum B。
_Avoid_: 壳按 blocker 名单排按钮文案优先级、置灰全部不可提交草稿

### 提交回执（Submission Receipt）
下单票提交、显式重查与三个平仓入口（全部 / 行内 Market / 行内 Limit）的结果都是 account 的**交易写回执**信封（ADR-0187）：`status`（`notSent` / `rejected` / `accepted` / `unknown`）+ `tone` + outcome 自己的 code（下单 `OutcomeOrderFeedbackCode`、平仓 `OutcomeCloseFeedbackCode`）+ `params` + 授权类 `effect`。离线 / 写口未就绪 / 抛错（kernel `classifyL1ActionFailure`）/ 回包分类都在内核（`classifyOutcomeOrderReceipt` / `classifyOutcomeCloseReceipt`），授权类拒单识别调 account `classifyAuthorizationReject`，签名者由 `OutcomeExchangeRepository.signerAddress()` 报出；壳只 `present`。回执不属于当前编辑会话（原 runtime 已离场 / 身份已换）或重查无可重查时，runtime 给 `withheld`，壳什么都不呈现。

下单票另持一张**提交回执 store 状态**（SIGLA-1571，不是 `run()` 的一次性返回）：`submissionId`（实例内递增，`unavailable` 无 cloid 也有）+ 提交瞬间冻结的 `side` / `outcomeSide` + 最新分类结果。对 unknown 的重查只更新**同一张**（同 `submissionId`、主语不变），并带原提交主语分类（resting / filled 文案仍有 Yes/No）。可见性归 runtime：只在与当前草稿 `side` / `outcomeSide` 一致时经 `visibleSubmission` 对外可见——切走隐藏、切回再现；回执随 runtime 实例生灭。重查只回读原 cloid、永不重发；重查确认受理后与直接受理走 kernel 同一条受理收尾（清尝试位；草稿自重查开始未改则清空），不另写一份。结果 → 文案 / 语气的映射表不在本术语范围。
_Avoid_: 壳手拼 `outcomeId:side:address` 之类 scope 串判断回执归属、重查结果脱离原提交主语、重查路径自抄受理清稿语义、壳调 `run()` 自判状态、壳为识别 builder 拒单反向依赖 perps、壳内离线预检

### 字段反馈（Field Feedback）
outcome 逐侧裁决发布的「字段（`price` / `size`）→ 问题」映射，已经过提交尝试门控；壳只把主原因 code 译成按钮文案（穷举 `Record<OutcomePlaceOrderBlocker, …>`）并给对应输入框画红框。余额不足与最小名义价值落在数量格。`writerNotReady` 不经元数据门控：裁决在草稿呈现之外把它覆写为主原因（置灰），不进反馈面。footer 发布值状态（订单价值 / 若获胜派付 / 回报率，算不出即 `unknown`），回报率按成交参考价（限价 = 所填价、市价 = mid）由内核算。暂无确认页，`confirmation` 恒为 null。
_Avoid_: 壳读 blocker 集合（`blockers.has`）、壳自算 tick 合法性或回报率参考价

### Outcome 市场性质
spot 式、全额抵押、**无杠杆 / 无清算**；价格区间 0~1（= 概率），结算 `settleFraction ∈ {0,1}`。当前**手续费为 0**（测试期），builder code 仅对**卖单**计费（[HIP-4](https://hyperliquid.gitbook.io/hyperliquid-docs/hyperliquid-improvement-proposals-hips/hip-4-outcome-markets)）。

### Outcome 卡片投影（Card Projection，read-only browse）
把 `OutcomeBrowseMarket` 投影为 Markets「Outcomes」**只读浏览**列表的卡片视图模型（纯函数 +
calculator，经 `.` headless 门导出，RN/web 共用；派生全 BigNumber，**不在 UI 裸算**）。一张卡
= 一个有 active slot 的 question，或一个 unclaimed standalone outcome；两者 identity 不互相伪造。
行映射**按市场身份分流**：

- **standalone 二元**（如「BTC above 64,500?」）→ 2 行 = 该 slot 的**两侧**，行标签取 side label（Yes / No；体育对战是队名）：side 0 概率 = `yesChance`，side 1 概率 = `noChance`，两侧分别取自己的 `assetCtx.markPx`，不套用订单簿镜像公式。`isBinary` 仅表示 standalone 身份。
- **question（含单结果）**（如 FOMC 决议 / 价格区间 / 赛事冠军）→ 每 slot 一行 = `slot.name` + 其 `yesChance`，按概率降序（同概率守 wire `namedOutcomes` 原序，缺概率沉底），**只列前 3 行**；footer `Outcomes (N)` 取活跃 slot 总数，N=1 仍显示。对齐官方 `/outcomes`：全部 question 卡都按概率排名后 `.slice(0, 3)`（`FEED_CARD_OUTCOME_LIMIT = 3`，SIGLA-970 FINDINGS §4），不以 slot 数推断二元形态（SIGLA-1355）。
- 每行发布**赔率 multiplier = 1 / chance**（隐含赔率，calculator 内）；概率缺失或为 0 → `undefined`，壳显示 `—`。卡片行 = 「标签 + 倍数 + 概率按钮」，不显示 ¢ 报价、概率条与 24h 变动（官方卡片没有）。

边界（grill-with-docs 2026-06-22 钉死）：

- **不归一化**：各行 % 是各侧 mark 独立隐含的概率，可能不和为 100%（市场未必被套利对齐）；按实显示，不强行归一（归一 = 杜撰）。
- **分类见 §OutcomeCategory**；卡片按分类分组，组标题不带计数。
- **组内默认顺序**（`rankOutcomeCardsByVolume`；官方无排序控件，客户端行为观察，SIGLA-970 FINDINGS §3）：
  按 `feedVolume24h` 降序 = 各 active slot **side 0** 24h 量之和（No 侧不计）；量相同按构造顺序——
  question 在前、standalone 在后，各自 id 升序。
- **搜索匹配面**（`OutcomeCard.searchTerms` + `outcomeCardMatchesQuery`，FINDINGS §4 / SIGLA-1356）：
  标题 + metadata 取值（`OutcomeBrowseMarket.searchKeywords`）+ standalone 两侧名 + 各结果名；
  trim + 不分大小写子串匹配。作用范围由壳限定为当前 tab × Deployer。metadata 取值口径对齐官方当前
  bundle `OutcomesPage-BUiZWfj8.js`（`tA`/`tg`，FINDINGS §4）——**只取（模板渲染后）description 里
  `metadata=` 段**的严格 pipe 解析（任一段缺 `:` 整段判空，非空值），**不是** wire keyword pipe 的
  全部取值（`perp:` / `time:` / `threshold:` 等不参与，否则年份、`-` 几乎命中全部模板卡）；模板市场
  先把模板 description 的 `{keyword}` 代入市场自身取值再找 `metadata=`，其余市场直接在自身
  description 里找。`outcomeSearchMetadataValues`（`domain/metadata/outcomeSearchMetadata.ts`）与
  `OutcomeCategory` 判类的 `parseOutcomeDescriptionMetadata`（宽松逐段解析）是两套取值面，不要混用。
- **24h quote volume 来自 Spot asset contexts**：`OutcomeInfoRepository` 同快照读取
  [`outcomeMeta`](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/spot#retrieve-outcome-metadata)
  与 [`spotMetaAndAssetCtxs`](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/spot#retrieve-spot-asset-contexts)，
  按 outcome coin identity join `assetCtx.coin → dayNtlVlm`。`OutcomeSlot.volume24h` 只取 side `0` / Yes coin；
  question 卡对全部 active named outcomes 求和，fallback、settled 与 side `1` / No coin 不计入。
  standalone outcome 复用同一 slot 契约、直接取自己的 Yes volume。`OutcomeCard.feedVolume24h` 供组内成交量排序与 Hero 选取使用；浏览卡 footer 与零成交隐藏判据同源，展示 `selectorVolume24h`（全部 active slot 两侧合计，SIGLA-2175）。`selectorVolume24h` 同时供 web/mobile 选择器与 mobile 详情使用（SIGLA-1354），不留含糊的 `volume24h` / `feedRankVolume24h` 卡片别名。完整快照中 identity 缺失或金融值无效时归
  `BigNumber(0)`；卡片仍显示 `$0 24h Volume`（浏览页默认按 [[Outcome Browse]] 的零成交判据隐藏，可在筛选里打开），不编 quote-token 后缀。
- 该侧概率缺失（同快照 asset contexts 无该侧 mark）→ 该行概率显 `—`，不杜撰；mark 为 0 保留 `0%`，倍数显 `—`（SIGLA-1353 本轮用户裁决）。概率格式化全程 BigNumber，以 HALF_UP 取整数百分比，`0.575` 显示 `58%`。
- `slots.length === 0`（全部已结算）的 question **不进列表**。

> 范围注：browse 卡片行点击进入 `/trade/{OutcomeSlug}`（对齐官方 `/outcomes` → `/trade/<outcome-slug>` 行为）；下单仍由独立的 [Outcome 下单面板](../../.scratch/outcome-order-panel/PRD.md) 承担（signing 路径，testnet QA 门）。

### OutcomeCategory（浏览分类）
浏览页一级导航的分类，固定五值：**Crypto · Economics · Tradfi · Sports · Other**。HL 文档没有分类定义，
`outcomeMeta` 的 outcome / question 上也没有分类字段；本分类逐条照搬官方客户端 `/outcomes` 的判据
（SIGLA-970 FINDINGS §4，[ADR-0161](../../docs/adr/0161-outcome-browse-category-derived-client-side.md)），
由 Outcome context 判定（`resolveOutcomeCategory`），只吃 wire 原始 `name` / `description`，不吃人类化后的名字：

1. 声明类别：模板市场（`template:<id>`）取 [`outcomeTemplates`](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/hip-4-deployer-actions)
   里该模板 description 的 `metadata=category:`；非模板市场取自身 description 的 `metadata=category:`。
2. `price` → 看 `perp` keyword：主 dex perp（如 `BTC`）→ **Crypto**；HIP-3 perp（如 `xyz:CL`）查
   [`perpCategories`](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals#retrieve-perp-categories)：
   `crypto` → **Crypto**，`stocks / indices / commodities / fx / preipo` → **Tradfi**，其余 → **Other**。
3. `economics` → **Economics**（policy-rate、公司 IPO 模板都声明为 economics）；`sports` → **Sports**。
4. 展示标题命中 `\b(cpi|fed)\b` → **Economics**（官方唯一的名字兜底）。
5. Recurring（`class` + `underlying`）→ **Crypto**。周期（`period` 1d / 15m）是市场属性，不再分类。
6. 其余（含 `culture` / `technology`）→ **Other**。官方无 Other tab：Other 只在 All 下成组出现。

导航 = `All` + 前四类，顺序固定、不带计数；All 下分组 crypto → economics → tradfi → sports → other。
Venue 与分类正交，可叠加筛选。分类 key 由 domain 发布，文案归壳 i18n。

_Avoid_: 自造名字正则或 keyword 启发式、按 dex 前缀直接判 Tradfi、把 period 拆成 `Crypto (15m)` / `Crypto (1d)`、在壳里判分类、把 Other 吞掉不显示

### Outcome Browse（浏览页）
交易页「结果」tab 的根页面：发现型入口，由搜索、分类 chips、筛选与 [[Outcome 卡片投影（Card Projection，read-only browse)]] 列表组成。**空分类隐藏；零成交市场默认隐藏。** mobile 顶层 = 分类胶囊 + 持仓摘要（有持仓 / 挂单才出现）+ Hero（即将到期 / 成交量最高）+ 即将到期横滑 + All 按分类分段（段头 See all）；单分类视图是排序后的全量列表。原双栏交易面（盘口 + 下单 + 持仓面板）降为独立路由 `/outcome-pro`（详情页「Pro trading view」入口）。两壳浏览卡都显示 `settlesAt` 倒计时（同 [[到期]] 的口径）；卡片 footer 的成交量展示 `selectorVolume24h`（与零成交隐藏判据同源）；Hero 选取与成交量排序仍用 `feedVolume24h`（SIGLA-2175）。web Markets 的 Outcome 网格同样默认隐藏零成交（可开关）、支持成交量 / 即将到期排序、空分类不显示（SIGLA-2169）。

_Avoid_: 把浏览页做成交易面（盘口 / 下单入口）、在浏览页记住上次市场、对没有 `settlesAt` 的市场画倒计时

### Outcome 浏览投影（Browse Projection）
把 `OutcomeCard` 列表 + 浏览条件（搜索 / 分类 / deployer / 零成交开关 / 排序）投影为浏览页视图的纯函数（`projectOutcomeBrowse`，SIGLA-2165，设计规格 §3 / §7）。All 视图输出 `{ cards, hero, endingSoon, sections[] }`：`cards` 是当前条件下的全量有序列表（不截断，供 web 这类平铺网格直接消费）；Hero = 成交量最高的市场；`endingSoon` 只含有 `settlesAt` 且未过期的市场、按结算时间升序；`sections` 按 [[OutcomeCategory]] 顺序分段、每段截前 N 张并标 `hasMore`。单分类视图输出该分类全量有序列表。两视图都带可见分类与 deployer 选项：**各自忽略自己的筛选轴**（选分类不让分类 chips 塌缩、选 deployer 不让下拉塌缩），但尊重其他条件与零成交开关。零成交 = `selectorVolume24h`（全部结果两侧合计）为 0；成交未知（实时数据未到）不当 0 用。排序复用既有口径：成交量 = `feedVolume24h` 降序；即将到期 = 未来 `settlesAt` 升序，无 `settlesAt` / 已过期排末尾；概率 = 领先项降序。

_Avoid_: 在壳里重复过滤 / 排序 / 分组、用 `feedVolume24h` 判零成交、把已过期市场排进「即将到期」

### 概率条（Chance Bar）
二元卡片上按两侧概率分宽的横向条，两端分别是 Yes / No 的点选区域。

### Outcome Selector Entry（选择器 outcome 条目）
outcome 对 `@sigla/market-selector` Selector Entry 端口的实现（ADR-0179）：`{ facets, ticker, card, primarySlug }`。由 `OutcomeCard` 投影：facets 带浏览分类、各结果名搜索词、排序指标；`ticker` 带领先项概率、概率摘要、选择器口径 24h 成交额与 OI；`primarySlug` 是选择器的导航目标。**卡片没有主行 ⇒ 不出行**（两壳同口径）。`useOutcomeSelectorEntries(demand)` 吞 universe + 收藏，按 `market` 身份增量、失焦冻结。
_Avoid_: 在壳里给 outcome facets 赋值、把无主行的卡片放进选择器

### 选择器概率摘要（Chance Summary）
Outcome 行在交易对选择器里的概率事实（spec §6，ADR-0142 §1），派生归 `domain/calculators/outcomeChanceSummary`，随 `OutcomeCard.chanceSummary` 发布：

- 概率统一继承逐侧 `assetCtx.markPx`：question 使用各 slot 的 `yesChance`，具名 standalone 各取 `yesChance` / `noChance`，不归一化、不镜像。
- **标准 Yes / No standalone 二元**（`isYesNoBinary`）→ `{ kind: "yesNo", yesChance }`。`isYesNoBinary` 由它派生，两处同一判据。
- **其余**（具名对抗 standalone 的两侧、question 的全部结果含单结果）→ `{ kind: "ranked", top, remainingCount }`：按概率降序取前 2 项，`remainingCount` 为 `+N` 的 N；缺概率沉底，同概率守 wire 原序（与卡片行排名同一比较器）。壳格式化为 `SF 78% · ARI 22% +N`。question 按 `slots` 全量计，缺 side metadata 的 slot 虽不可导航也计入。
- **领先项概率**（混排视图 Last Price 格）= `outcomeLeadingChance(summary)`：标准 Yes / No 二元取 Yes，其余（含具名对抗二元）取概率第一名；无从派生 → `undefined`，显示 `—`。随 [[Outcome Selector Entry]] 的 `ticker.leadingChance` 发布（无从派生为 `null`）。
- 单 slot 缺 side metadata 时降级为以 slot 名命名的单一选项，不猜两侧名。

**到期**：结构化字段 `OutcomeBrowseMarket.settlesAt`（epoch ms）**只取 recurring outcome 的 `expiry`**——官方定义为「合约结算的确切时刻」（[contract-specifications#recurring-outcomes](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/contract-specifications#recurring-outcomes)）。sports / economics 的 `resolutionDeadline` / `decisionDeadline`、price 模板的 `time` 文档未定义语义，**不折进来**。选择器 Outcome 视图因覆盖面不全仍**省略 Expiry 列**（spec §6 的条件分支，SIGLA-850 核对）；web browse 卡片（Markets Outcomes 列表）同样显示结算倒计时并提供「即将到期」排序（SIGLA-2169，与 mobile 同口径；对官方卡片的**有意偏离**）。`settlesAt` 与 `recurring`（结构化标的）自 SIGLA-1408 起经卡片投影透传进 `OutcomeCard`（仅 recurring 市场有值，非 recurring 缺省），供两壳浏览卡与 mobile 首页 Outcomes 横排渲染结算倒计时消费。

_Avoid_: 在壳里对 `card.rows` 自己排序挑领先项、把多选项概率归一化、标准 Yes / No 二元把 No 侧也列进摘要
