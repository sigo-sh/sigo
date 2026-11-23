# Perps Trading

永续交易 context(`@sigla/perps`)：下单 / 持仓 / 杠杆 / 保证金 / **资金费(Funding 折入此处)**。cross-margin 健康度归此。见 [CONTEXT-MAP](../../CONTEXT-MAP.md)。战术模型(VO / 读投影 Entity / 纯 Calculator / Command intent / 唯一聚合 OrderSession)见 [ADR-0009](../../docs/adr/0009-downstream-client-tactical-ddd.md)。

> **⚠️ 出口形态（ADR-0049，2026-07-01 迁完）**：`@sigla/perps` 已收敛为**纯 headless 内核**——单一 `.` 门、零 JSX、无 `ui/`、无 `web.ts`。分层 = `domain/application/infrastructure`（React-free）+ `headless/`（平台中立 react hook/store/provider）。**web JSX View + toast 绑定 + chart 已全部回 `apps/web/src/app/trade/{positions,openOrders,history,orderForm,chart,marketData}/`**，消费 `.` 门。下文若仍出现 `ui/services/*`/`ui/hooks/*`/`ui/` 等旧路径，语义如下映射：**决策核/纯函数/绑定 seam → `application/{order,position}/`**（如 `tpslBinding`→`application/order/`、`positionActions`/`positionTpslLegView`→`application/position/`）；**JSX 编排/toast 绑定 → `apps/web`**。域概念不变，仅物理落点变。

## 目录

`src/domain/` 按 ADR-0102 的战术类型分为 `entities/`、`value-objects/`、`calculators/`：`OrderSession` 与读投影在 entities，订单草稿/意图值在 value-objects，校验、阶梯、trigger、TWAP 等纯派生在 calculators。`application/`、`infrastructure/` 按业务/API 面切片，`headless/` 固定为 hooks/stores/providers。测试替身（实体构造、`createTestPerpsRuntime` fake runtime）只从单文件门 `src/testing.ts` 发布，包出口 `@sigla/perps/testing` 不变。包根 `.` 只出类型 / `use*` / `*Provider` / `create*Runtime`·`*RuntimeSlot`·`bind*`（ADR-0323 §5），渲染期派生走 `headless/read-models/` 的读模型 hook；壳的非渲染代码（事件回调里的纯函数、storage key）走 `/shell`（ADR-0341），Worker 与其它 context 的非 React 代码走 `/server`。

## Language

> **写路径**：本 context 的每个写按钮都折成一个 `TradingWriteAction`（成品动作）落在 `headless/actions/`；契约与折叠工厂归 account，词条见 [`contexts/account/CONTEXT.md` **TradingWriteAction（交易写动作）**](../account/CONTEXT.md)（ADR-0108）。

**永续订单运行时（PerpsOrderTicketRuntime，ADR-0115 / SIGLA-573）**：
`application/order/ticket/` 持有唯一草稿、编辑归约和全部订单分支的确认/执行编排；生命周期机制继承 kernel **Order Ticket Runtime**，本 context 只注入草稿 editor、裁决 resolver 与受理语义（受理后保留草稿）。`useOrderTicket` 只装配稳定接收源、订阅与展示适配；行情/容量从 CoinFeed 的即时 `receivedFor` 读取，账户/费用/账户模式从接收回调写入的 QueryClient 读取，交易模式与 Chase 会话直接读其所有者。命令不消费 React 返回值或旧 rAF 合帧后的展示 store。输入按源引用、裁决按输入与草稿引用缓存。

确认绑定草稿修订、方向和运行时身份；普通输入更新只重验同一意图。账户接收层的 TradingIdentity 代次使 A→B→A 不可恢复旧动作，新代次不共享 draft/pending；已发请求仍用原 OrderSession 的 cloid/unknown/reconcile 语义落地。内部 pending 在首个 await 前取得并覆盖确认等待，公开 `isSubmitting` 仅表示实际提交/恢复，防止确认按钮被占用锁禁用。票据收壳的 `demand: MarketDataDemand`：`data` 管输入订阅、`display` 管展示发布——sheet 盖满（`display` 假、`data` 真；半高 sheet 不算，ADR-0148）只冻结被动成品通知，输入订阅与已收到的数据原样保留，失焦 / 后台（`data` 假）才释放；恢复时发布最新草稿与行情。`(user, coin)` 的 `activeAssetData` 另由壳经 `useTradeCapacityLease` 按更长生命周期常驻（mobile：当前交易对 + 持仓币，App 前台期间），调整杠杆 / 保证金模式入口零等待。账户同步、在途动作与 Perps Chase 分别持有自己的业务租约，恢复时只读取最新完整输入。两壳仅提供确认与反馈宿主；限价、市价、trigger、Scale、TWAP、Trailing Stop、Chase 共用该运行时。


**PerpMarket**:
本前端永续合约市场实体(读投影 Entity)。一个 PerpMarket 对应 HL `meta.universe[i]` 的一项，承载 `coin`、`szDecimals`、`maxLeverage`、`onlyIsolated`、`isDelisted` 等协议字段与本前端派生的格式化方法（`formatPrice` / `formatSize` / `formatOrderBookQuoteValue` 等）。⚠️ quote **金额**展示不在实体上——它零领域不变量，归 `@sigla/shared-kernel` 的四门（ADR-0132）。所有 Use Case / hook / repository 引用永续市场实体时必须用 `PerpMarket` 命名。
_Avoid_: `Symbol`、`Contract`、`Instrument`、`Market`（无前缀，易与 spot 市场混淆）、`SymbolEntity`、保留旧的 `contractId` 字段

**coin（字符串主键）**:
PerpMarket 实体的稳定主键，类型 `string`，取值为 HL `universe[i].name`（如 `"ETH"`、`"BTC"`、`"HYPE"`）。跨 HL 升级稳定，跨 metadata refresh 不变，是路由 / 缓存 / favorites / localStorage 的唯一 key。Perp 收藏以完整 `coin` 定位市场；本机收藏与用户收藏的归属分别按仓库级词汇表定义（ADR-0195）。HL `assetIndex` 是协议层的 numeric handle，订单 action 必须传，但**仅作为 PerpMarket 实体上的 runtime 字段**，不允许作为主键、不允许出现在 URL / 持久化层。
_Avoid_: `contractId`、`assetIndex` 作为主键、URL 里出现数字 ID、按 `assetIndex` 排序持久化

**Perp Dex（HIP-3 builder-deployed DEX）**:
HL 上由第三方 builder 部署的永续市场集合，与 HL 主 DEX 并列。本 context 的市场全集覆盖**全部** perp dex（ADR-0107），`PerpMarket.perpDex` 标注归属：`null` = 主 DEX，否则是 dex 名（如 `"xyz"`）。HIP-3 市场的 `coin` 恒为 `{dex}:{coin}` 形式（`"xyz:NVDA"`），**前缀是 HL 的一等标识不可剥离**——下单、WS 订阅、favorites key 全链路用它。市场数据面板的展示单位用 `baseSymbol`（如 `"NVDA"`），协议身份仍用完整 `coin`。取数是一次 `allPerpMetas`（单次返回全部 dex 的 universe）；asset ctx 走 WS `allDexsAssetCtxs` 单订阅覆盖全部 dex，按 dex 名 + 下标与该 universe join（ADR-0152）。
_Avoid_: `subDex`、`builderDex`、把 `xyz:NVDA` 拆成 `dex + coin` 两个字段传递、为拿 ctx 遍历全部 dex

**DEX 名单完整性（dexRosterComplete）**:
「本次 `perpDexs` 是否把全部 perp dex 的**名字**都给齐了」——两条与关系：`perpDexs` 调用成功（没走 fail-soft 兜底）、且每个 `index > 0` 且 meta 非 null 的项都解析到了 dex 名（同序未断裂）。它与「市场全集」是两件事：名单不全时**市场列表照发**（至少发主 DEX，限流不该把交易页打空），但**风险聚合不可发布**——`usePerpsAccountRisk` 拿逐 DEX collateral map 的 keys 判「全部 DEX 的风险帧都到齐了」，残缺的 map 会让它在主 DEX 帧一到就判完整，把部分聚合当全量发出去（portfolio 少算全部 HIP-3 DEX）。因此 collateral 投影 fail-closed：名单不完整 ⇒ `data` 为 `undefined` 且 `isError` 为 true（不是 `isLoading`——429 在 web 壳不重试，那会变永久转圈）。载体是内核内部读模型 `PerpDexMultiverse`（ADR-0107 Addendum），一次取数派生市场与 collateral 两个投影。
_Avoid_: 拿「collateral map 非空」当名单完整的判据、把名单不完整映射成 loading、让两个投影共用同一套完整性策略、把 `PerpDexMultiverse` 从 `.` 门导出

**全 DEX 持仓（PerpsDexPositions）**:
用户在全部 perp dex（主 DEX + HIP-3）上的持仓，按 DEX 分片：每片带该 DEX 的账户切片（`AccountSummary`，perp 口径、不 join spot）与抵押币 token index，只含有持仓的 DEX。来源是 WS `allDexsClearinghouseState`，与风险切片（`usePerpsAccountRisk`）**同一条共享订阅**；REST `clearinghouseState` 不带 `dex` 只回主 DEX，`useAccountSummary` 因此看不到 HIP-3 持仓（SIGLA-910）。与风险聚合不同，它**不**等 DEX 名单齐才发布——持仓行逐 DEX 独立，名单只供抵押币符号，缺了就不显示单位。HIP-3 持仓的保证金视图（uPnL / ROE）必须对着所属 DEX 的切片算。
_Avoid_: 用主 DEX `useAccountSummary` 的账户算 HIP-3 持仓、逐 DEX 开 `clearinghouseState({dex})` 订阅、为全 DEX 持仓另开一条 WS、Value 单位硬写 `USDC`

**assetIndex（wire asset id）**:
`PerpMarket.assetIndex` 是 HL 订单 action 的 `a` 字段值，**不是** universe 数组下标。主 DEX 二者恰好相等；HIP-3 走官方公式 `100000 + perpDexIndex * 10000 + indexInDexMeta`（见 https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/asset-ids ）。因此下游直接拿它填 `a` 恒正确，不需要知道市场属于哪个 dex。
_Avoid_: 拿 `assetIndex` 去索引 `ctxs[]` / `universe[]` 数组、在壳层自行推算 HIP-3 的 asset id

**Pre-launch Market（预上线市场）**:
尚未正式上线、只能逐仓交易的永续市场。判据镜像 HL 官方前端（ADR-0107）：属于主 DEX、`marginMode === "strictIsolated"`、且 coin 不是官方硬编码排除的 `CASHCAT`。判据是 domain 谓词 `isPreLaunchMarket`，壳层不得自行拼这三条。
_Avoid_: 用 `onlyIsolated` 当 pre-launch 判据、在选择器里内联判定、漏掉 CASHCAT 排除

**Strict 可见永续市场（Strict-visible Perp Market）**:
HL 官方选择器 [**Strict 模式**](../../packages/market-selector/CONTEXT.md)下仍显示的永续市场（Strict 模式的 perp 一半；spot 一半见 [spot 的 **Strict Market**](../spot/CONTEXT.md)）。判据镜像官方前端：主 DEX 市场恒可见；HIP-3 市场仅在 mainnet 且未下架时可见——testnet 上 Strict 隐藏全部 HIP-3，这是官方硬编码的网络差异，不是数据差异。全来自线上 meta（`universe[i].isDelisted`），无硬编码名单。判据是 domain 谓词，经 `.` 门发布，壳与选择器包不得自行拼（[ADR-0143](../../docs/adr/0143-strict-mode-mirrors-hl-official-curation.md)）。
_Avoid_: 按 dex 整体判定、给 testnet 另造「放宽」规则、与 **Pre-launch Market** 或 `marginMode` 的 `strictIsolated` 混为一谈

**可交易永续市场（Tradable Perp Market）**:
未下架（`!isDelisted`）的永续市场，读 `PerpMarket.isTradable`。HL 下架即结算全部仓位、撤销全部挂单，之后不再接受任何新订单（[Delisting](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/delisting)），故下架市场**完全不可交易**、不存在 reduce-only 场景。主 DEX 下架市场仍留在 universe（历史 / 活动行按 coin 格式化要用它），URL 直达时交易页停在原币、显示下架横幅、关闭全部下单入口；HIP-3 下架市场在 repository 层已丢弃。
_Avoid_: 壳内自拼 `isDelisted`、在 repository 丢弃主 DEX 下架市场、把下架市场回落到默认币

**marginMode**:
HL `universe[i].marginMode` 原值（`"strictIsolated"` / `"noCross"` 等），meta 未带时为 `null`。它是**协议给的字段**，与本仓库的「逐仓/全仓」交易模式选择（`perp-trading-mode`）不是一回事，后者是用户在下单面选的本地状态。
_Avoid_: 与 `onlyIsolated` 混用、与用户选择的 cross/isolated 模式混为一谈

**HL 永续价格格式规则**:
HL 协议对永续价格精度的硬性规则：`min(5 significant figures, MAX_PERP_DECIMALS - szDecimals decimal places)`，其中 `MAX_PERP_DECIMALS = 6`。**没有**每市场独立的 `pricePrecision` 字段。本规则封装在 `HyperliquidPriceFormat`(VO) + `PerpMarket.formatPrice` 内，是核心不变量。任何 UI 代码不允许绕开 `PerpMarket.format*` 自行裁剪价格。spot 是另一套(`MAX_SPOT_DECIMALS = 8`,见 spot context),不复用。
_Avoid_: 旧风格 `pricePrecision` 字段、UI 层手算小数位、`toFixed(n)` 硬编码、为 spot 复用 perps 的精度规则

**输入期闸（Input Admission）**:
「这次**键入**接不接纳」的裁决，发生在字符进 draft 之前——不接纳则该字符不进 draft、不上屏，用户**打不出**非法值。载体是 `application/order/ticket/OrderInputPolicy.ts` 的 `accepts*Input` 族（内核，两壳共享）与 web 表现层的 `rejectEdit`（`@sigla/uikit/lib/number-input`）。与提交期裁决是两个生命周期：闸罩的是「正在打字」，提交期罩的是「已经点了下单」。拒绝**静默**，不产生任何可见反馈（ADR-0140）。
_Avoid_: 把闸叫成「校验 / validation」（那是提交期的词）、用 maxLength 或固定小数位计数实现价格闸（位数随价量级浮动）、让闸产生可见错误文案

**精度轴 vs 范围轴**:
输入期闸的适用边界。**精度 / 格式轴**（小数位、有效数字、整数性）恒可入闸——不存在合法中间态，多一位就是多一位。**范围轴**按有无下界分：上界 / 枚举（百分比 0–100）可入闸；**下界**（TWAP 时长下限、最小下单量）与**跨字段约束**（Scale `start < end`、TP-SL 方向）不得入闸，因为合法终值必须穿过非法中间态（打 `15` 必经 `1`）。后两类留给提交期裁决。
_Avoid_: 给下界约束加输入期闸（框会变成打不进去）、把「精度不合法」与「超出范围」混进同一个接纳判据

**回填路径（Backfill）**:
值不由用户键入、而由系统写进框的路径：`Best` 键、mid 预填、百分比滑杆反推的 size、持仓平仓预填。**闸罩不到它**（闸只裁键入），故回填值仍可能非 tick / 非 lot ⇒ **失焦量化**（`roundToValidTick`，ADR-0136 决策 5）在闸补齐后依然必要，它兜的对象从「手打的值」换成「回填的值」。
_Avoid_: 因为「输入已经有闸了」就删失焦量化、让回填路径复用键入的接纳判据（回填该被规整，不该被丢弃）

**Quote 键入期闸（size 输入框切 quote 计价档）**:
Size 输入框的单位可切 base token 档 / quote(USDC) 档，两档都要过键入期闸，但精度源不同——base 档精度权威是**协议规则** `szDecimals`（[HL Tick and lot size](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/tick-and-lot-size)：`"Sizes are rounded to the szDecimals of that asset"`）；quote 档打的是 notional 美元数，协议**没有**对应的 quote-size 精度规则——`szDecimals` 只管 base token，quote 输入最终按 price 换算回 base size 才受它约束。quote 档固定 2 位小数是 Sigla **仿 HL 官方前端 UI 行为**的一致性选择，精度源复用 `@sigla/shared-kernel` quote 展示门已有的固定 2dp（同 `formatInputQuote` 的位数，见本文件「Money / BigNumber」链接的 [`shared-kernel/CONTEXT.md`](../../packages/shared-kernel/CONTEXT.md)），不是新协议常量。两档共用同一套键入期闸机制（`accepts*Input` 族 / mobile `useSizeInputGate`），只是精度来源按当前档位切换。**闸只罩键入，不罩 switchSizeBasis 单位切换本身**：切换不再做口径换算，新档输入一律清空为 `""`（用户重新输入自然过闸），此前「round-trip 搜索找能精确换算回原始 size 的位数」的换算填充功能已整体移除。
_Avoid_: 把 quote 档 2dp 当成协议 `szDecimals` 的变体去查协议文档（协议没有这条）、quote 档复用 base 档的 `szDecimals` 做精度源、以为单位切换会保留或换算旧值（它一律清空）

**盘口分组（Order Book Aggregation）**:
HL 服务端按 `nSigFigs` 与可选 `mantissa` 描述的分组口径合并价格档位；用户看到的数值 step 是该口径在当前市场价格量级下的展示投影，不是市场的价格 tick。Sigla 的盘口分组与 HL 官方客户端保持完整语义一致：相同选项代表相同服务端分组口径与价格梯度，而非仅让下拉标签相同。
默认视图复用壳共享SDK socket上的增量 `l2`（每侧最多20档）；同coin切descriptor等旧退订ack。可识别坏链串行恢复，持续失败降到未分组full慢 `l2Book`，控件实际id同时变full且不写用户偏好；retry或重入恢复原descriptor。金融full输入仍用原 `l2Book:coin`，context保留entity解码与市场政策。见 [ADR-0098 Refinement](../../docs/adr/0098-hyperliquid-native-order-book-aggregation.md)。
_Avoid_: 把静态小数位上限叫 tick、把数值 step 当分组口径的稳定身份、在默认精度盘口上二次本地分桶后声称与 HL 一致、硬编码固定六档

**三个价：Mid / Last Trade / Mark**:
盘口语言里三个价互不替代。**Mid** = 权威 BBO 的 `(best bid + best ask) / 2`，是「离盘口多远」类派生（档位 distanceFromMid、价差）的唯一分母，任一侧未就绪时为空、**不得回退到分组可视档**。**Last Trade** = 成交流里最新一笔的成交价，带 tick 方向（相对上一笔涨/跌/平），是用户读「现在成交在哪」的那个数。**Mark** = HL 给的标记价，是 24h Change 的 current 与保证金/清算的基准。**价差（Spread）** 的领域口径是比率 `spread / mid`，比率的两种展示单位（百分比 / 基点 bps，1 bps = 0.01%）都由读模型给出，消费方不得自行换算。
_Avoid_: 拿 Mid 当最新成交价展示、拿 Last Trade 当 24h Change 的 current、拿 Mark 当 Mid 算价差、在 UI 里把 pct 乘 100 换算 bps、BBO 缺侧时用分组档伪造 Mid

**市场显示规范**:
永续市场名展示均为 `{COIN}-USDC` 格式（如 `ETH-USDC`、`BTC-USDC`、`HYPE-USDC`），明确告知 quote 为 USDC（HL 永续 100% USDC quoted）；URL 路由 / 收藏夹 key / 历史订单展示同步采用 `{COIN}-USDC` 形态。对标 based.one 等主流 HL builder 习惯；不采用 HL 官方前端的裸 `{COIN}` 简称。
_Avoid_: 裸 `ETH` / `BTC` 显示、`ETHUSDC` 无分隔符显示、`ETH_USDC` 下划线变体、混用多种分隔符

**Perp 资产类别（Perp Asset Class）**:
perp 市场的资产类别 facet：`crypto` / `tradfi` / 无类别，外加子类（Crypto：AI / DeFi / Gaming / L1 / L2 / Meme；TradFi：Stocks / Indices / Commodities / FX / Pre-IPO）。validator 主 dex 的 perp 恒为 `crypto`，子类查照抄官方的名单。HIP-3 perp 由 HL annotation 的 category 推导：trim + lowercase → 别名表（`stock`→`stocks`）→ 五类白名单进 TradFi；`crypto` 归 Crypto；其余无类别。category 由 deployer 自填，没有枚举也没有审核，所以只按白名单投影，不按原值展示。它是市场属性，不是选择器规则；选择器的 tab / 排序 / 搜索归 `@sigla/market-selector`（ADR-0142）。推导结果只经 [[Perp Selector Entry]] 出门，壳不直接调推导函数（ADR-0179）。
_Avoid_: 手抄 TradFi 名单、按 deployer 原始 category 字符串分组、在壳或选择器包里判定资产类别、人工纠正 deployer 的类别标注

**可发现 Perp Dex（Discoverable Perp Dex）**:
进入市场发现的 perp dex 集合：validator 主 dex，加上至少有 1 个 live 资产归入 Crypto 或 TradFi 的 HIP-3 dex。这个集合由数据推导（ADR-0142，取代 ADR-0107 的手抄 DEX 名单）；它只框定展示集合，不再框定 ctx 取数——全部 dex 的 ctx 由一个 WS 订阅给出（ADR-0152）。不变量：可发现 dex 的全部 live 资产都进选择器，非可发现 dex 一个都不进，选择器里没有无行情的行（例外：某 dex 的 ctx 帧与 universe 缓存下标错位时，该 dex 本帧 ctx 被丢弃，直到 multiverse 重取对齐，ADR-0152）。
_Avoid_: 手抄 DEX 名单、按 mainnet / testnet 区别对待 HIP-3、对全部 dex 逐个拉 ctx

**Perp Selector Entry（选择器 perp 条目）**:
perps 对 `@sigla/market-selector` Selector Entry 端口的实现（ADR-0179）：`{ facets, ticker, market, label, quote }`。选择器上 perp 行的业务判定全在这里——[[可发现 Perp Dex]] 过滤、[[Perp 资产类别]]、[[Strict 可见永续市场]]（按 runtime 网络判）、Pre-launch、排序指标；`ticker` 是选择器要读的窄行情值（markPx / 日变化 / 8h funding / 24h 成交额 / OI 名义额，BigNumber，缺失为 `null`）；`quote` = 该 dex 抵押币符号（SIGLA-595），由壳注入的 spot token 符号表解析，查不到为 `undefined`。纯函数 `toPerpSelectorEntry` / `perpSelectorCacheEntries` 在 application，`usePerpSelectorEntries(demand, { tokenSymbolByIndex })` 在 headless（按行增量 + 失焦冻结）。增量缓存的比较输入 = entry 暴露字段读到的 wire 原值。
_Avoid_: 在壳里给 facets 字段赋值或调资产类别 / Strict 判据、把 HIP-3 计价写死 `USDC`、为解析抵押币符号让 perps 依赖 spot、entry 多读一个 ctx 字段却不进比较输入

**行情读投影（Ticker）**:
单个 perp 市场实时行情的读模型 entity（`domain/entities/Ticker.ts`，归一化投影，模板同 `Position`）。来源 `AssetCtx` DTO（HL `allDexsAssetCtxs` / `activeAssetCtx`；`metaAndAssetCtxs` 只剩诊断脚本），在读边界把 string 字段归一化为 BigNumber，并收编行情派生：`funding8h`（HL 1h funding 小数比率 ×8，百分比转换留 UI）、`oiUsd`（OI 名义价值 = openInterest×markPx，排序键与展示共用一份公式）、`dailyChange`（markPx vs prevDayPx 的绝对差 + 比率，行情头与市场发现共用的唯一日变化口径）。`midDailyChange` 独立以 midPx vs prevDayPx 计算绝对差与比率，专供收藏条价格及百分比；mid 缺失、非有限或 ≤ 0，或 prevDayPx 非有限或 ≤ 0 时保持 `null`，不依赖 Mark 是否有效。Mark / prevDayPx 原始值无效或 prevDayPx ≤ 0 时 `dailyChange` 保持 `null`，不让 `safeBN` 归一化后的 0 伪装成真实行情。`isDayNtlVlmAvailable` / `isOiUsdAvailable` 在归一化前保留统计字段是否为有效有限值，让 UI 区分缺失与真实 0；数值本身仍直接消费 `dayNtlVlm` / `oiUsd`。UI（SymbolSelector cells / MarketHeaderView）只对 Ticker 做格式化（百分比串/缩写/着色），禁止从 `AssetCtx` 裸算派生。与 `PerpMarket`（静态规格：精度/杠杆）互补，不互相吞并。补建于 2026-06-12 架构审查 Wave 3——entity 缺口路线图原 Tier-2「太薄延后」项，触发条件（view 长出派生 + parseFloat 违例）成立后转正。
_Avoid_: 在 hook/component 里对 `AssetCtx` parseFloat / 裸 BigNumber 派生、oiUsd / dailyChange 公式多处拷贝、把 Last Trade 当成 24h Change 的 current、把静态规格塞进 Ticker

**Funding Comparison（资金费率对比，SIGLA-1368）**:
`FundingComparisonRow` 读模型实体（`domain/entities/FundingComparisonRow.ts`）：HL `/info predictedFundings` 单次快照（只覆盖主 perp dex，HIP-3 不在内）投影出的逐 coin 行，字段是三个 venue（`HlPerp`/`BinPerp`/`BybitPerp`，按 wire 表映射成 `hl`/`binance`/`bybit`）各自的**每小时**费率（`FundingComparisonCalculator.hourlyFundingRate` 把 wire `fundingRate` 除以该 venue 自己的 `fundingIntervalHours`，不是恒除以 8——Binance 同币种在 4h/8h 都见过）。**Time Horizon**（展示周期 `hour`/`8hour`/`day`/`week`/`year`）与**三色阈值**都是纯展示态，由 calculator 的 `periodFundingRate`/`fundingComparisonTone` 现算，不缓存进实体；色阶**恒按 8h 口径**判定，与用户选中的展示周期无关（官方色例图标弹层原文）。**Funding Arb** = 对方展示周期费率 − HL 同周期费率（`fundingArb`），任一方缺失即 `undefined`，不臆造 0；`fundingArbDirection` 给出 hover 提示三态。过滤规则：已下架（`PerpMarket.isDelisted`）与 Binance/Bybit 都无数据的币不进页面（`projectFundingComparisonRows`，application 层编排）。

⚠️ **OI 名义价值在本页是 oraclePx 口径，不是 `Ticker.oiUsd` 的 markPx 口径**——`fundingComparisonOiUsd(openInterest, oraclePx)` 是与 `Ticker.oiUsd` 并存的第二份公式，专供 Funding Comparison 页对齐官方页面实测口径；两者刻意分开，禁止互相代用或合并成一份「通用 OI」。
_Avoid_: 把 `fundingIntervalHours` 缺失的 venue 当 8h 填 0、三色阈值随展示周期变化判定、复用 `Ticker.oiUsd`（markPx 口径）当作本页 OI、在 `domain/entities` 里算 Funding 公式（公式归 `domain/calculators/FundingComparisonCalculator`）

**交易模式（Trading Mode）**:
某个账户在某个 PerpMarket 上的交易配置，由保证金模式（Margin Mode）与杠杆（Leverage）两个维度组成；`activeAssetData.leverage` 是当前 `(user, coin)` 的权威源，Position / 本地选择只在该帧未就绪时提供只读占位。HL `updateLeverage` 会同时写两个维度，因此 UI 只编辑其中一个维度时，写路径必须用 `activeAssetData` 补齐另一维；权威帧未就绪则不发（`notSent`）。两个入口（`useUpdateLeverageAction` / `useMarginModeAction`）的 `run()` 落 **Trading Mode 回执** `PerpsTradingModeReceipt`（ADR-0311：`submitTradingModeForReceipt` 经 account `runTrackedWrite`，分类器 `classifyTradingModeReceipt` 唯一，`application/margin/tradingModeReceipt.ts`；code：`tradingMode.leverageUpdated` / `tradingMode.marginModeUpdated`/ `tradingMode.rejected` / `tradingMode.unconfirmed`（unknown）+ 共用 `submission.*` / `builder.unapproved` / `agent.invalid`；params `coin` / `setting` / `leverage` / `marginMode` / 拒单 `error`；受理 ⇒ `filled`；受理后同步乐观回写、账户回读放后台，回执不等它）。改杠杆与切模式的在飞去重只认同一命令，另一维度在飞时回 `notSent`。回执 unknown 后按 `(user, coin)` 权威投影 reconcile、期间 `awaitingConfirmation` 锁两个入口（SIGLA-498 原样保留，不接 UnresolvedWriteAttempts）。
_Avoid_: 把杠杆当成脱离保证金模式的独立偏好、用全局单一杠杆覆盖所有永续市场、用本地缓存或旧 Position 补齐 `updateLeverage` 的未编辑维度

**调整杠杆（Adjust Leverage）**:
只改变 Trading Mode 中 Leverage、同时保留 `activeAssetData` 权威 Margin Mode 的命令；HL 原子接收这两个维度，不存在只提交杠杆的独立协议动作。
_Avoid_: 调杠杆时省略或重置 Margin Mode、把两个维度拆成互不相关的协议写入

**保证金编排服务（MarginService）**:
application 层的保证金编排单一入口，把"按 margin mode 派生求解器口径的账户净值（`liveAccountValue`）+ 串联 IM→MMR→tier→liquidation→PnL"的组装知识收进一个 deep service。`domain/calculators/` 只保留纯公式（IMCalculator / MMRCalculator / LiquidationCalculator / PnLCalculator，各自 worked-example TDD），MarginService 负责编排：cross 取账户抵押并把现有仓 mm 加回、isolated 从 `rawUsd` 现金腿推演，再喂给 `solveLiquidationPrice`。对外两入口——`estimateForOrder`（下单前 / 调整预览，HL 无现成 `liquidationPx` 时自算；⚠️ 它算的是**下单后净持仓**不是「一笔新仓」，见 [[预估强平价]]）与 `viewForPosition`（已有仓位，liq **直接采信 HL 权威 `liquidationPx`**，其余 view 派生）。UI 层任何 margin / liq / PnL 估算**必须**调本服务，禁止在 hook / component 里裸算 BigNumber。
_Avoid_: 在 UI service / component 里手算保证金（旧 `OrderMarginCalculator` 反模式）、把 `liveAccountValue` 派生散落到各 caller、绕过本服务直接拼 calculator 算 liq

**下单面板订单类型（Order Panel Order Types）**:
下单面板九个 tab 排面（限价 / 市价 / 止损限价 / 止损市价 / 止盈限价 / 止盈市价 / 分批单 / TWAP / Trailing Stop）：限价→HL `limit`、市价→HL `market`（IOC limit + slippage）、4 个条件单（止损/止盈 × 限价/市价）→HL `order` 的 `trigger` 子类型（`tpsl` × `isMarket` 两轴，见「条件单（Conditional Order）」词条）、**TWAP→HL `twapOrder`（已接写路径，见「TWAP 子单调度」词条）**、**分批单（scale）→HL `order`（一次签名发 N 个 limit 子单，见「Scale 阶梯调度」词条）**、**Trailing Stop→HL 原生 `trailingStop` action（见「Trailing Stop（追踪止损）」词条）**。**全 9 tab 均已接写路径**（条件单与持仓 TP/SL 批量提交 `OrderSubmitter.submitBatch` 分立）。菜单顺序对齐官方 `Pro` 八项：`Chase / Scale / Stop Limit / Stop Market / Take Limit / Take Market / Trailing Stop / TWAP`；**现货侧无 Trailing Stop**（官方三次确认现货 `Pro` 只有 `Chase / Scale / TWAP`）。**⚠️ TWAP 单无 builder fee**——HL `twapOrder` action 协议层无 builder 字段（不同于 `order`），赚不到 builder fee，是协议限制非实现遗漏；**scale / 条件单 走 `order` action，照常带 builder fee**。**⚠️ TWAP 单无 builder fee**——HL `twapOrder` action 协议层无 builder 字段（不同于 `order`），赚不到 builder fee，是协议限制非实现遗漏；**scale 走 `order` action，照常带 builder fee**。
_Avoid_: 试图给 TWAP 塞 builder（协议无此字段）、把止损单单独建模（它就是 trigger）、为 FOK 建模（见 TIF 词条）、把 scale 当原生 action（HL 无 `scaleOrder`，它就是 bulk `order`）、把 Trailing Stop 塞进 `order` 的 `trigger`（它是自己一支 action）、把 Trailing Stop 推到现货面（官方现货没有）

**条件单（Conditional Order）**:
下单面板的**独立触发单**——4 个类型：止损限价 / 止损市价 / 止盈限价 / 止盈市价（HL `Stop Limit / Stop Market / Take Profit Limit / Take Profit Market`），均映射 HL `order` action 的 `trigger` 子类型，`tpsl`(stop=`sl`/take=`tp`) × `isMarket`(market=true) 两轴笛卡尔积。**与持仓 TP/SL、下单区 attached TP/SL 是分开的第三条路径**（2026-06-20 testnet 实测 + 大佬拍板）：条件单 **grouping=`na`**、**reduceOnly 由用户勾选（默认关）**、**可独立开新仓**（实测 0 持仓下 4 类型 ×双向 8 单全 `Reduce Only: No` 成功 resting）——而 TP/SL 路径 `grouping=normalTpsl/positionTpsl` 且 `r:true` 强制、依附入场单/持仓。**触发基准 = mark price**（协议无可选基准，沿用[[触发价基准]]）。**触发方向按 side+tpsl 实测钉死**（与 stop/take 相反）：止损 long→`触发价 > 现价`（突破追涨买）、止损 short→`触发价 < 现价`（杀跌卖）；止盈 long→`触发价 < 现价`（回调抄底买）、止盈 short→`触发价 > 现价`（逢高卖）。**触发价与限价相互独立**（实测 Take Profit Limit long 可触发 below 1600 而限价 1711.9）。**限价类（Stop/Take Limit）无 TIF**——HL `trigger` 结构体无 tif 字段（实测 `frontendOpenOrders` 全 `tif:null`、HL 表单无 GTC/IOC/ALO），触发后即 GTC limit；表单不渲染 TIF（mockup order-form.jsx 给 needsLimitPrice 画了 TIF 段是画多了）。**市价类（Stop/Take Market）保护限价 `p = triggerPx × (1 ± 10%)`**（基准是**触发价**非 mark/mid，buy 加 sell 减；固定 ×1.10/×0.90，最终仍经 side-aware `PerpMarket.roundToValidTick`）。官方客户端 wire 对拍（SIGLA-1098，2026-10-07 testnet SOL）：四种单型恒为 ×1.10/×0.90，官方 Max slippage 设 3% 与 8% 两档系数不变 ⇒ 常量、不吃用户设置；supersede SIGLA-384（2026-08-26 测得 ×0.92）。**方向校验 = 双按钮 per-side 硬拦**（最佳实践，比 HL 更安全——实测 HL 不在按钮层拦错方向、靠服务端兜，但错方向触发价已越现价会**立即触发**成意外成交）：按 `触发价 vs mark + side + tpsl` 分别算 Buy/Sell 两按钮合法性，正常输入下恰好一个 enabled、另一个 disabled（止损 trigger>mark→只 Buy 亮；止盈 trigger<mark→只 Buy 亮；反向同理），表单自导航；**不共用单一 `submitDisabled`**（那会用 draft.side 误禁另一侧合法按钮）。**签名写路径 testnet QA 后上生产**。
_Avoid_: 把条件单复用持仓 TP/SL 批量提交（那条写死 `r:true`+normalTpsl/positionTpsl grouping，语义不符）、把条件单当 reduceOnly-only 出场单（它是入场能力）、把止损/止盈触发方向写反（stop 追势、take 逆势）、给触发价类型选择器接非 mark 基准、把限价当触发价用、给条件单渲染 TIF 选择器（协议无此轴）、把市价保护限价基准取 mark/mid（实测基准是触发价）

**TWAP 子单调度（TWAP Sub-order Schedule）**:
HL 当前会按总量与总时长动态调整 TWAP 子单间隔，最短约 30s；**实际 interval / 子单数 / 每子单数量由服务端决定、无协议保证**，wire 也只提交总量与分钟数，不提交调度参数。运行时长解析、**5m–7d** 边界与子单调度估算都是 HL 协议事实，归 shared-kernel「TWAP Running Time」词条（`computeTwapSchedule`，[ADR-0154](../../docs/adr/0154-twap-running-time-is-kernel-protocol-fact-and-shared-l1-action-outlet.md) 决策 1），本 context 不再自持计算器：票据 / assessment / 写路径都消费 kernel 的 `{ totalMinutes, valid, numberOfOrders, sizePerSuborder }`。摘要的 Size per Suborder 是官方同式的**客户端 estimate**（`min(总量, max(均分量, 10 ÷ mid))`，带 `~` 前缀），不是协议值。Fees 行 = taker 费率 × 名义价值（`useUserFees` × 数量×标记价，全程 BigNumber）。运行时长 / Randomize 是 OrderDraft 的 TWAP 子态（`twapRunningDays/Hours/Minutes/twapRandomize`，纯 UI 草稿；三格相加、不夹取；焦点离开整个三格组时由 `carryTwapRunningTime` intent 经 kernel `carryTwapRunningTimeDraft` 进位成规范形（`99m`→`1h 39m`，0 格为空串，对齐官方 onBlur），组内切焦原样保留，前后总分钟数与合法性不变；footer Runtime 始终按总分钟数实时显示、与进位无关）。**Advanced Settings（Trigger / Max·Min，SIGLA-1134）**：勾选态是持久化偏好（官方 LS `hyperliquid.twap_advanced_settings_checked`；走 `perpsOrderTicketPreferencesPort` 的 `twapAdvancedEnabled`，同 `attachedTpslEnabled`），取消勾选 / 切出 TWAP tab / 提交后 / 切 market 都保留；三个价格值属于 market 草稿，取消勾选与切 tab 保留（对齐官方），提交后与切 market 清空。未勾选或不在 TWAP tab 时隐藏值绝不进提交 vars / blockers / 必填字段——隔离由 `resolveTwapAdvanced` 的 enabled 门控保证，不靠清空。Trigger 标签随与 mark 的关系显示 `(Above)` / `(Below)`，关系由 `resolveTwapTriggerRelation` 派生为 ticket `fields.twapTriggerRelation`（空 / 非法 / mark 不可靠 / 恰等于 mark 为 null），壳只翻译不比价。**⚠️ 刻意偏离官方**：dead-on-arrival 价格边界（Buy `Max < mark`、`Max ≤ Trigger`；Sell `Min > mark`、`Min ≥ Trigger`）仍拦截提交（官方客户端不预校验、交后端处理），但 `invalidTwapPriceBound` 改为 `revealedOnAttempt`——边界跟随实时 mark，输入中间态不亮红字，点 Place Order 后才亮。依据官方文档 *"The TWAP order will be terminated when the mark price reaches the stop price set"*（[Order types](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/order-types)）：激活时 mark 已 reach 上限则零成交即终止，拦下对用户有利，故等号（`Max = Trigger`）也判非法。**Randomize 随机化的是「子单大小」，不是「子单时间」**——官方原文 *"If enabled, the size of each sub-order will be adjusted randomly up to ±20% of the original trade size"*（[Order types](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/order-types)）；两壳文案一律按 size 口径写（mobile 曾误写成 sub-order timing，SIGLA-813 修正）。**写路径**：`assessOrderDraft` 把 twap 草稿坍缩成 `PlaceOrderVars{kind:"twap"}`（`minutes`=totalMinutes、`size`=resolveOrderSize、`randomize`），`invalidTwapDuration` blocker 守 5m–7d；`PerpsOrderSubmissionWriter` 自建 `{type:"twapOrder",twap:{a,b,s,r,m,t}}`，经 kernel 共享直发出口 `createL1ActionDispatcher`（`signL1Action` 签名后直接 POST `/exchange`，与 `trailingStop`、spot TWAP 共用，[ADR-0154](../../docs/adr/0154-twap-running-time-is-kernel-protocol-fact-and-shared-l1-action-outlet.md)）发出，不经过 SDK `client.twapOrder` 的过期 1440 分钟 schema。协议不接受 builder 字段，因此该 action **无 cloid（不走 OrderSession）、无 builder、无 price（市价滑点）**，结果是 `twapId`（`PlaceTwapResult`）。
_Avoid_: 把子单估算当协议值展示（无 `~` / 声称是实际切片）、在本 context 再写一份时长或调度计算器、把调度派生散进组件裸算、Randomize/运行时长搬进 domain 实体、给 twap 走 OrderSession cloid 或 builder（协议不支持）

**Scale 阶梯调度（Scale Ladder Schedule）**:
分批单把「总量在 [Start, End] 价格区间铺 N 个 limit 子单」翻成阶梯的纯函数派生（`domain/calculators/scaleLadder.ts`，React-free，mirror kernel `computeTwapSchedule`）。**HL 无原生 scale action**——它是前端糖：N 个带 cloid 的真 limit 子单，**一次签名**走 `client.order({orders:[...N], grouping:"na", builder})`（与单 limit 同 action，复用持仓 TP/SL 已验证的 bulk 模式；照常赚 builder fee）。表单字段（对齐官方 testnet，设计稿残缺只画了 Start/End）：**Size（总量）/ Start / End / Total Orders（子单数 N）/ Size Skew（默认 1.0）/ TIF（Gtc/Alo）/ Reduce Only**。派生：价格步长 = `(End − Start)/(N − 1)`，第 i 单价 = `Start + step·i`（i=0..N−1，端点含 Start 与 End）；**Start=End 合法**，此时 step=0，N 个子单使用同一个格式化价格，数量仍按 Size Skew 分布。**Size Skew = 末单/首单的大小比，中间线性插值**（skew=1 全等分；skew=s 时首单 = `2·总量 / (N·(1+s))`、第 i 单 = `首单·(1 + (s−1)·i/(N−1))`）——⚠️**HL 官方文档未正式定义 skew 公式，此为主流实现（含 insilico），写实现前须 testnet spike 实测核对**（[[scale-skew-formula-spike]]）。约束：N ≥ 2（N=1 退化成 limit）、Start/End 均为正且满足 tick precision、每子单过 `roundHlPriceTo`（5 sig figs / tick，side-aware）+ `formatHlSize`（lot）。**逐腿舍入方向 = side-aware（buy → floor / sell → ceil），首末腿直接锚回 Start / End**——腿价会真挂上链，归 [ADR-0134](../../docs/adr/0134-price-intent-gates-side-aware-write-path-no-optional-rounding.md) 的「协议量化」门（`side` 是 `ScaleLadderInput` 的必填字段），判据是规整本身不得损害用户：买不比意图贵、卖不比意图便宜。⚠️ **已知与官方前端有差**：官方走就近舍入（HL testnet 实测 2026-09-17，Start 2500 / End 2501 / N 5 / 总量 0.5 ⇒ 官方订单价值 1,250.26；我们 buy 侧算 1,250.24、sell 侧 1,250.26），差额方向恒对用户有利——写路径方向不以官方前端为判官（ADR-0134「被否决的方案」：官方的规整方向是它的产品裁量，不是协议约束）。端点锚定另修一个缺陷：拿 `Start + step·(N−1)` 推末腿会吃 BigNumber 20 位小数的除法残差（`100/3 × 3 = 99.999…99`），末腿掉一跳（2500→2600 铺 4 单时变 2599.9）。摘要行集也对齐官方：**只出 首腿 / 末腿 / 订单价值 / 所需保证金 / 费率**，不出子单数与价格步长（前者是输入框回显，后者官方没有）；字段名用官方口径 `Total Orders`（总订单）/ `Size Skew`（数量偏差）。**每个实际发送（size > 0）的子单在 tick/lot 对齐后 notional 必须 ≥ $10**；`computeScaleLadder.belowMinNotional` 是唯一事实源，`assessOrderDraft` 以 `belowScaleMinNotional` 前置阻断，两壳只翻译/展示 issue，边界恰好 $10 放行。依据：[HL Error responses](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/error-responses) 的 `MinTradeNtl`。**写路径**：`assessOrderDraft` 坍缩成 `PlaceOrderVars{kind:"scale"}`（totalSize/numOrders/startPrice/endPrice/sizeSkew/tif/reduceOnly）；`PerpsExchangeRepository.submitScale` 循环 `session.register` 拿 N 个 cloid、构 orders 数组、单次 `client.order`，返回 `ReadonlyArray<PlaceLimitResult>`（**走 OrderSession 乐观态，与 TWAP 不同**）。反馈 code `scale.placed`（params 含子单数）；HL 拒绝仍保留可见 error 反馈。**签名路径 testnet QA 后上生产**。
_Avoid_: 把 scale 当原生 action 找 `scaleOrder`（不存在）、给 scale 走 `twapOrder`、N 个子单各发各签（必须一次 bulk 签名）、skew 公式凭印象写不 spike、拿总订单价值/简单平均值判断 min-notional、子单数/价格步长进组件裸算（归 `scaleLadder` calculator，BigNumber）、scale 子单绕开 OrderSession cloid（它是真 limit 单，要乐观态）

**Trailing Stop（追踪止损）**:
HL 的**原生 exchange action** `type: "trailingStop"`，与 `order` action 并列的独立一支；**服务端持有并服务端追踪水位线**（SIGLA-540 实测：关掉全部浏览器标签页 2.5 分钟后 `best` / `triggerPx` 仍在服务端更新）。⚠️ **HL 官方文档到 2026-09-05 仍未发布该 action**（[Order types](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/order-types) 无 trailing、[Exchange endpoint](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#place-an-order) 的 order schema 仍只有 `limit` / `trigger` 两支）——**唯一判官是 `.scratch/hl-trailing-stop/FINDINGS.md`**（SIGLA-540，commit `978a54e70`），任何字段改动必须回到该文件或重做 testnet 实测，不得凭 CEX 经验或旧 edgeX/StarkEx 实现推断。

**建单 wire**：`{ type, asset, isBuy, sz, reduceOnly, retracement, activationPx }`。🔴 **这个键序本身是签名的一部分**——L1 action hash 按对象 insertion order msgpack 编码，顺序错了服务端恢复出的是另一个地址，恒报 `User or API Wallet 0x… does not exist`（请求体看起来完全正确却永远进不去，SIGLA-373 现场踩到并已 testnet 复核）。键序真值取自官方 testnet bundle `assets/config-Bf0A5Ifp.js` 的构造器；⚠️ **FINDINGS §2 那份 JSON 是抓包探针排过序的**（同一份文件里 cancel 记成 `{cancels, type}`，而真实 wire 是 `{type, cancels}`），**不能拿它当键序真值**。`activationPx` 是 `string | null`（未勾 Activation Price 时为 `null`）。🔴 `retracement` 是 **tagged union**：`{ pct: "20.0000%" }`（百分比，字符串**带 `%` 后缀、恰 4 位小数**，不是 `0.2` 也不是 `"20"`）或 `{ px: "300" }`（USDC 绝对价差裸串）——领域侧建模为 `TrailingRetracement`（`percent` / `absolute` 两支，`domain/value-objects/trailingStop.ts`），wire 串只在 `trailingRetracementWire`（`domain/calculators/trailingStop.ts`）这一个边界成型。协议**无 builder 字段**（同 `twapOrder`），故该 action **无 cloid（不走 OrderSession）、无 builder、无 price**；结果直接回 `oid`。**撤单没有专用 action**，走标准 `cancel`（`{a, o}`），既有撤单路径零改动。

**表单形态**（对齐官方 perps 下单面）：Retracement 数字输入 + 单位下拉 `%` / `USDC`（`%` 档右侧才有 5% / 10% 快捷值，切到 `USDC` 档消失）、Size（basis + 滑杆）、Activation Price 是 **checkbox**（勾了才出输入框）、Reduce Only。footer 与条件单同组（Order Value / Margin Required，锚点取服务端 mark）。**校验**：回撤空 / NaN / 非正 / `%` 档超 4 位小数、勾了激活价却空或超 tick 精度、超该方向服务端可下量，全部明确阻断并给出原因（`missingTrailingRetracement` / `invalidTrailingRetracement` / `missingTrailingActivationPrice` / `invalidTrailingActivationPrice` / `insufficientMargin`）——**官方对空回撤不拦（Place Order 仍 enabled）、对越界输入整框清空，两条都不照抄**。

**读回**：🔴 普通 `openOrders` **不返回** trailing（实测恒 `[]`），只有 `frontendOpenOrders` 有（我方读侧本来就走后者）。`orderType` 字面量 = **`"Trailing Stop Market"`**（官方表格 Type 列显示的 `Trailing Stop` 是展示串，两者别混用；只有 Market 一种，**没有 Trailing Stop Limit**）。`triggerPx` 是服务端算好的当前触发价（`best × (1 ± retracement)`），未激活时 `"0.0"`——**未激活的 trailing 在图表上没有位置，不得画挂单线**（照画就是钉在纵轴 0 的一条线），图表标签也不得把它冒充成 `SL`；`limitPx` = 触发价 × (1 ± 10%) 滑点上限；`triggerCondition` 是服务端拼的人类串（唯一带水位线 `best` 的字段），**不得当结构化数据解析**。`isPositionTpsl` 在持仓入口下也是 `false`，不能靠它区分入口；读模型据 `orderType` 把 trailing 排除在持仓 TP/SL 摘要之外（`Order.isPositionTpslOrder`）。**改单（modify）SIGLA-540 未实测，保守起见继续阻断**（`prepareOpenOrderModify` 回 `unsupportedOrderType`）。

**两个入口一条 wire**：下单面入口与 Positions 行内 `Trailing` 入口发的是同一个 action，只差 `reduceOnly` 与方向派生 ⇒ 内核只建这一个能力，两个壳入口复用，**不得另起一套 wire 映射**。Positions 行内那半已落地（SIGLA-541）：行内动作顺序对齐官方 `Limit / Market / Trailing / Reverse`，弹窗 `Set Trailing Stop` 是只读头（Market / Position / Entry / Mark / Liq）+ Retracement + Size（预填满仓）+ 可选 Activation Price，**没有 Reduce Only 勾选框**——reduce-only 由入口隐含（wire 恒 `true`）、方向由持仓派生（多仓 → 卖出平 / 空仓 → 买入平），两条都收在 `buildTrailingStopCloseVars`，裁决在 `resolveTrailingStopCloseVerdict`（blocker 词汇复用下单面的 `OrderDraftBlocker`，不新造）。读回时 `isPositionTpsl` 在持仓入口下**也是 `false`**，区分两个入口只能看 `reduceOnly`。**签名写路径 testnet QA 后上生产。**
_Avoid_: 按可读性重排 action 键序（键序即签名）、拿 FINDINGS 那份排过序的 JSON 当键序真值、把 `retracement.pct` 写成 `0.2` / `"20"`（必须带 `%` 后缀且 4 位小数）、拿 `formatPrice` 去规整 USDC 档价差（价差步长可小于 tick，会 RangeError）、给 trailing 塞 builder / cloid / 限价、按 `"Trailing Stop"` 匹配读回（实测字面量是 `"Trailing Stop Market"`）、解析 `triggerCondition` 当结构化数据、凭推测放开 trailing 改单、为它写新 ADR（服务端持有已由 540 证实，不需要）

**追价单（Chase Order）**（[ADR-0103](../../docs/adr/0103-chase-order-client-resident-trading-process.md)）:
下单面板第九个 tab —— **HL 无 `chase` action**（`/exchange` 30 个 action、SDK 60 个方法均无），它是**纯客户端常驻循环**：反复用既有 `order`（`tif:"Alo"`）+ `cancel` 两个 action，把一张 Post-Only 限价单始终挂在盘口最优价的前一跳，直到成交或终止。与 scale「前端糖」同类（HL 无原生 action），但**多一层生命周期**——scale 是一次签名发完就结束，chase 要跑到成交为止。官方文档决定性一句：*"Chase orders run in the browser tab where they are created, and up to 5 can be active at once"*（[Order types](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/order-types)）。通用 runner / 定价 / cloid 机制已按 ADR-0103 下沉 shared-kernel，perps 只持本 context 的实例与 adapter；五单上限与 spot 全局合计。
- **追价会话**（一次 chase）：`chaseId` / coin / 方向 / 总量 / 剩余量 / 已成交名义额 / `reduceOnly` / [[追价上限价]] / 当前挂单价·oid·cloid / 创建时间。**不是一个 HL 订单**，是「一串前后相继的 Post-Only 限价单」的会话身份。
- **追价腿（Chase Leg）**：会话在某一时刻真实挂在盘口上的那张 limit 单。**带 cloid、进 OrderSession 乐观态**（与 scale 同类，与 TWAP 不同类），提交走统一 seam `OrderSubmitter.submit`（见 [[提交结果未知（Ambiguous Submission Outcome）]]）。
- **历史重建**：每条腿的 128-bit cloid 以 24-bit Chase magic 编入自 2026 epoch 起的启动时刻、会话 nonce、总量（40-bit 精确 lot）、`reduceOnly` 与 19-bit 腿序号；**v2（当前 encode 恒产出）**= 29-bit 秒级启动时刻（约 17 年）+ 15-bit nonce；**v1（legacy magic，仅解码兼容）**= 23-bit 5 分钟桶启动时刻（覆盖约 80 年）+ 21-bit nonce，旧会话按桶精度展示、不丢行。通用随机 cloid 使用独立 `0x00` namespace，解码再以 `startedAt <= fill.timestamp` 校验外部 cloid。刷新后从用户 fills 按 `chaseId` 聚合已结束会话，结合市场 `szDecimals` 使用 BigNumber 重建总量、剩余量、VWAP、启动/末次成交时间与 completed/stopped，运行时投影按同一 `chaseId` 覆盖历史投影以避免双计（`chaseId` 的时间粒度随 cloid 版本走，v1/v2 不混算）。**这只恢复历史展示，不恢复 active 循环**；fills 不含终止事件，因此 stopped 会话只能展示 Last Fill Time，零成交且已停止的会话没有服务端 fill 证据、无法跨刷新重建。
- **定价决策**（纯 calculator，mirror kernel `computeTwapSchedule` / `scaleLadder`，全程 BigNumber）：挂单价已不差于最优价 → noop；否则朝价差方向挪一跳，若这一跳会碰到对手价则退回停在最优价本身；再被 [[追价上限价]] 夹取（买 min、卖 max）。**撞到上限不终止，是夹在上限价继续挂着**。
- **下单面板估算锚点**：footer Order Value / Margin Required 与确认框 Order Value 同源 = **mid** × size（与市价单同口径；官方实测不跟随首腿价，SIGLA-1123）；mid 未到整体不可估算，不回落 mark。「当前追价价」由 ticket 在内核按 BBO + 边界算出（`fields.chasePrice`），壳只格式化，不再自调定价决策。
- **重定价 = 撤单 + 重新下单**（镜像官方，**不是 `modify`**）：testnet 实测 `modify` 虽只计 1 个 action（撤单重下计 2 个），但 ALO 新价 cross 时会先撤掉 resting oid，再因 Post-only 拒绝新单，最终盘口无单；证据见 [SIGLA-139 FINDINGS](../../.scratch/chase-alo-modify/FINDINGS.md)。撤单后等订单入终态再下新单，避免两条腿同时在盘口。
- **tick = 每 1 秒轮询**（镜像官方），不是 WS 事件驱动——事件驱动会在盘口抖动时把撤单/下单打成风暴。
- **拒单三分诊**：Post-Only 会立刻成交而被拒（错误串以 `Post only order would have` 开头）/ 429 / 请求未发出 → **下一 tick 重试**；其他明确拒单 → **停止**；结果未知 → **不盲重**（按 [[提交结果未知（Ambiguous Submission Outcome）]] 等 reconcile）。
- **终止语义（最易误解处）**：只有用户点终止才撤掉残留腿；**关标签页 / 切账号 / 断连 / 明确拒单，循环停止、但那张腿仍真实挂在盘口上**（`beforeunload` 里发不出可靠异步签名，技术上无解）。它是一张普通限价单，在 [[挂单读投影（Open Order）]] 里可见可撤——**不是孤儿态，但必须由文案讲清**。**不做刷新恢复**（官方也没做；恢复会与残留腿重复下单，跨设备根本不可能）。
- **守卫三道**（全部走 `assessOrderDraft`，不在壳里裸写）：活跃会话 ≥ **5** 上限、同 **(coin, side)** 已有活跃会话、追价距离 > 参考价 **5%**。**跳过下单确认弹窗**。
- **市场门**：chase 只存在于 perps / spot 两个 context（outcome 无），web 与 mobile 两壳均开——**官方 spot 也有 chase**（「只在 perp」是上线公告旧话，当前 bundle 已非如此）；spot 见 spot `CONTEXT.md`「Spot 追价单」；mobile 已接线，被动停机（RN 进后台冻结等）由原生壳的生命周期 adapter 承担。
- **带 builder fee**（这是对官方的**刻意偏离**，官方自己 `builder: undefined`）：chase 腿走 `order` action，协议层支持 builder，与 TWAP 的协议限制不同。
- **窄屏仍提供 Chase**（这也是对官方的**刻意偏离**，SIGLA-1321）：官方 web ≤1000px（底栏 Markets/Trade/Account 布局，1000 与 740 两档实测）的类型选择器与底部表格页签均不含 `Chase`（非 Chase 持久化态下选择器仍有 `Limit/Scale` 等其它类型，唯独缺 Chase；此现象与当前已选类型无关，是布局级裁剪）；我方 web 窄屏与原生 mobile 均保留 Chase 入口。理由：原生壳已有 `MobileChaseLifecycle`（AppState 进后台即 stopAll）承担会话生命周期，web 窄屏（手机浏览器）tab 冻结风险与桌面后台 tab 同类——已由下单入口的 `ChaseLifecycleDescription`、`ChaseRiskBanner` 与 Open Orders 可撤兜底，不需要为窄屏单独加 visibilitychange 停机；对齐官方裁掉入口反而要多处理「持久化为 Chase 后窄屏切不回」这条官方自身不一致的回落分支。
_Avoid_: 去 HL 文档/SDK 找 `chaseOrder` action（不存在）、照抄 TWAP 列表的订阅/HTTP 结构（chase 列表是**本地运行时状态**，无服务端源）、给 chase 腿绕开 OrderSession cloid、用 `modify` 重定价而不先 spike、定价用 JS number/`Math.*`（金融算术硬规则）、把「撞上限」实现成终止、在 `beforeunload` 里发撤单、做刷新恢复运行中的 chase、把三道守卫写进组件、为对齐官方窄屏去掉 Chase 入口 / 页签

**追价上限价（Chase Boundary Price）**:
用户填的「最多追多远（Max chase distance）」在**启动时刻**按当时参考价（买取 bid / 卖取 ask）一次性折算出的**绝对价格**，此后固定不变、不随盘口漂移。表单形态 = 开关 + 数值 + `USDC` / `%` 单位切换；**开关与单位选择按 surface 各自持久化到本机 storage，数值不持久化**：perps 下单面默认 `USDC`，perps Chase Close 默认 `%`，两者互不覆盖。距离合法性属于下单草稿本身，不依赖钱包 write capability。硬闸：折算前的距离 > 参考价 **5%** 即拒绝启动。为空 = 不设上限、无限追。折出的绝对价格**朝收紧方向取合法 tick**（买向下、卖向上），保证不越过用户给的距离；展示值（`Max Bid` / `Min Ask`）= runner 夹取值。这是对官方的**刻意偏离**：官方显示层四舍五入（SIGLA-1124 实测 40+40 样本），提交层未测；raw `116.7266` → 我方 `116.72` / 官方 `116.73`，差一个 tick（P3）。spot 「Spot 追价单」复用本词条。
_Avoid_: 为对齐官方改成 HALF_UP / 只改显示层取整（展示与实际夹价会对不上）、把它做成随盘口滚动的 trailing 边界（官方是启动时钉死）、跨 surface 共用距离偏好、持久化数值本身、让距离校验依赖钱包就绪、把 5% 闸放到壳里、撞到边界就终止会话（应是夹住继续挂）

**策略（Strategy）**:
账户下**运行中**的算法单，当前 = 活跃 TWAP + 活跃 [[追价单（Chase Order）]]（perps 与 spot 合计）。**账户级**，不按市场类型拆面；已结束（完成 / 终止）的不算策略。它**不是 resting open order**——TWAP 母单生命周期归 HL `twapStates`，Chase 会话归客户端 runner，两者只在「此刻仍在执行」这一点上同类。
_Avoid_: 把 Chase 腿当策略重复计数（腿是普通挂单，归 [[挂单读投影（Open Order）]]）、按 perps / spot 各算各的策略数、把已结束会话留在策略里

**TWAP 列表读模型（TWAP Order List）**:
底部账户活动面板 TWAP tab 三子表，还原官方 Active / History / Fill History（设计稿 `pc/positions-panel.jsx` PCTwapView）。数据契约（@nktkas/hyperliquid）：
- **Active** = `twapStates` 订阅（**仅 WS**，全量推送 `[twapId, TwapState][]`；唯一 HTTP 源 webData2 已被 ADR-0015 否）→ 按地址账户 feed `runtime.account.twapStates`（`defineAccountFeed`，无 HTTP 兜底，SIG-64；供 tab count chip + 低基数便宜）。
- **History** = `twapHistory`（HTTP 快照 `{time, state, status, twapId}[]`，status=finished/activated/terminated/error+desc，另有官方文档未列、testnet 实测存在的 `waitingForTrigger` / `stopped` 与 `state.trigger{px,above}` / `state.stopPx`，越界状态收敛为 `unknown`——见 [`hl-twap-trigger/FINDINGS.md`](../../docs/spikes/hl-twap-trigger/FINDINGS.md)）+ WS `userTwapHistory` 增量；**惰性**（按子表门控用单 channel 的 `useTwapHistoryStream` / `useTwapSliceFillsStream`，停在哪张子表才订哪条）。
- **Fill History** = `userTwapSliceFills`（HTTP `{fill: UserFill, twapId}[]`）+ WS 同名增量；惰性；**复用 `Fill` 读模型**（列与 Trade History 同构）。
- 读模型 `domain/entities/TwapOrder.ts`：归一化 `TwapState`（Active/History 共形），**`averagePrice = executedNtl ÷ executedSz`（BigNumber 派生，HL 无此字段；executedSz=0 → 「—」）**、`side B/A → isBuy/directionLabel`、`size/executedSize` BigNumber、`totalMinutes`、`randomize/reduceOnly`、可选 `status`（Active 恒 activated）/`twapId`/`createdTime`。**elapsed（已跑时长）留 UI 每秒 tick**（时间派生非确定性，不进 entity）。
- **Terminate** = `PerpsExchangeRepository.terminateTwap` 调 `client.twapCancel({a:assetIndex, t:twapId})`（签名路径，**testnet QA 后上生产**）；直接签 + submitToast，**不乐观移除**（靠 twapStates WS 下帧自然移除），pending 行按钮置灰。
- 三子表均吃共享头 onlyCurrent（`coin===currentCoin`）；History/Fill 渲染上限 100 行（镜像兄弟历史 view，无 View All）；count chip = 未过滤活跃总数。
_Avoid_: 给 Active 拉 webData2（重 payload，用细 channel twapStates）、avgPrice 在组件裸算（归 TwapOrder entity，BigNumber）、把 elapsed 写进 entity、Terminate 乐观移除、为 Fill History 另造 entity（复用 `Fill`）

**限价单 TIF（Time in Force）**:
下单面板只保留一个 TIF 事实源，三个取值直接映射 HL wire：`GTC` → `Gtc`、`IOC` → `Ioc`、`ALO` → `Alo`。不再以独立 Post Only 状态或控件表达 ALO；HL Exchange endpoint 的限价单 `tif` 契约就是 [`Alo | Ioc | Gtc`](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint)，其中 ALO 即 add-liquidity-only / post-only。**FOK 不进草稿**（HL 无 FOK）。ALO 只允许作为 resting order（[HL Order types](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/order-types)）：普通 Limit 下单若买价 `≥ best ask` 或卖价 `≤ best bid`，`assessOrderDraft` 用实时 BBO 在确认/签名前阻断；对应 HL 服务端兜底仍是 [`BadAloPx`](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/error-responses)。盘口未就绪时不臆造 BBO，继续交给 HL 兜底。此规则只覆盖下单面板普通 Limit，不扩到 Scale 或图表拖线改单。
_Avoid_: 把 Post-Only 当独立于 TIF 的第二轴建模、保留 FOK 选项、把 FOK 偷偷映射成 Ioc（全成交语义不等）、把最小名义额等其它 HL reject 顺手泛化成本地预判、把下单面板校验扩到图表拖线改单

**下单草稿（Order Draft）**:
下单面板的**可编辑输入值对象**，状态由 headless Zustand store 持有。承载 human/editable 状态：`orderBasis`（size·value·margin 三态）、按 basis 的手填串、raw price 串、`conditionType`、`tif`、`reduceOnly`、`tpsl` 草稿，以及 stub tab 的惰性 twap/segment 子态。允许 partial / 串型 / NaN。它**不是**带 identity 的 domain entity——`orderBasis` 是输入便利概念，HL 协议无此物；但 application 的提交评估以它作为跨壳输入契约，因此类型归 `domain/value-objects/orderDraftTypes.ts`。派生布尔（isMarket/isLimit/isConditional/isBuy）是 draft 上的纯 selector，不做成 domain class。

🔴 **数量只有一个真值 = 当前 basis 的手填量；百分比滑块是派生 selector，不是字段**（ADR-0103，镜像官方 `sz` 唯一真值 + `toPct` 反算）。滑杆读 `size / maxSize × 100`（夹 `[0,100]`，`maxSize` 口径见 [[逐方向可用额度]]），拖动时反算 base size 写回手填框（`ROUND_FLOOR` 到 `szDecimals`，同 `PerpMarket.formatSize`）。**别把 `sizeRatio` 加回 draft**：它与手填量并存就造出「两个数量来源同时非空」的第三态，而提交路径必须在两者间定优先级——SIGLA-75 之前正是靠「ratio 覆盖手填」兜着，盘口回填一写就发错单量。`maxSize` 缺失（未连钱包 / capacity 未到）时滑杆取 0，不臆造成 100。
**跨字段不变量归下单票 reducer 的 `exclusiveInvariants`**（`perpsOrderTicketReducer.ts`；全仓唯一一处——偏好持久化与两壳都只消费它裁决后的结果，SIGLA-968）。目前唯一一条：**`reduceOnly` 与 `tpsl.enabled` 互斥**——镜像 HL 官方下单区实测行为（两个勾选框恒可见、从不互相隐藏，勾一个静默取消另一个；app.hyperliquid.xyz 2026-07-25 双向实测，文档未成文）；只翻 `enabled`，已填触发价 / gain-loss 保留。语义依据：随单 TP/SL 是 OCO 子单（size 固定=父单、反向平掉父单成交的仓，[HL 文档 TP/SL 页](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/take-profit-and-stop-loss-orders-tp-sl)），只减仓父单本身在平仓，再挂反向子单等于反手加仓。

**下单偏好**（订单类型 / TIF / reduce-only / 数量单位 base·quote / 附带 TP/SL 开关与 gain-loss 单位）进出草稿只有一条通道：`perpsOrderTicketPreferencesPort.connect(adapter)`（壳经包根装配名 `bindPerpsOrderTicketPreferences(adapter)` 接入）（SIGLA-968，ADR 0107-order-ticket-controller-as-trading-context-order-interface 决策 1 / ADR 0103-order-size-single-source-and-book-level-fill 附录 A）。恢复经 `restorePreferences` intent 进 reducer，换算不了的部分（`margin` 档不吃单位、无行情上下文换算不了已填腿的金额单位）保持草稿原样且**不回写**；ticket 先原子换算、再把已裁决后变化的字段写给 adapter。`margin` 档只活在草稿里。附带 TP/SL 编辑走 `editTpslLeg` / `setTpslUnit` / `toggleAttachedTpsl`，price⇄gain 绑定与入场参考价（限价类取已填限价、市价类取盘口 mid，缺失即未就绪、不回退标记价；SIGLA-1144 官方实测口径，显示绑定 / assess / submit 共用 `attachedTpslEntryPrice` 单一出口；触发判定仍按 mark（协议），mid 仅是 gain⇄price 换算的客户端估算 entry）归 ticket；壳只发 intent。adapter 三份：web / mobile（背后各自的 `@sigla/trade-settings` 持久化）+ 测试用 `createMemoryOrderTicketPreferencesAdapter`（`@sigla/shared-kernel/testing`）。
**basis 切换只走 `orderDraftPatchForBasis` 原子 transition**：先按 `resolveOrderSize` 同源规则解析 canonical base size，再一次 patch 清理隐藏输入并写入目标表示；Limit 用用户限价，市价类用 mark/mid，Scale Value/Margin 复用 ladder 加权预算。空输入可直接切；非空输入缺价格或 leverage 时返回 `null`，两壳保持原 basis/输入，不暴露中间空态。
_Avoid_: 把 OrderDraft 做成带 identity 的 entity、为 draft 建 getter class、让 draft 与 `PlaceOrderRequest` 并列成第二种订单入参类型、把互斥这类跨字段不变量写进 JSX 或为它另开第二条写 store 通道（专用 action）、把百分比滑块恢复成 draft 字段（或为它另存一份与手填量并列的数量来源）

**盘口档位回填（Book Level Fill）**:
点盘口某一档写回下单草稿的语义，**按列分**（ADR-0103，逐条镜像官方 bundle `main.fb3f17b1` / testnet `main.804cf997` 的盘口行组件，两网字节级相同）：**Price 列只回价格**；**Size / Total 列回价格 + 该档累计量**。官方留 Price 列不动量，是「只想改价、不想动量」的逃生口，不是遗漏。普通单回填量夹当前下单 side 的**原始服务端 `activeAssetData.maxTradeSzs`**；Reduce Only 夹当前方向可减仓量。base ⇒ `min(level.total, maxSize)` 进 `sizeInput`；quote ⇒ `min(level.totalQuote, maxSize × level.px)` 进 `valueInput`（乘数取**被点档位的价**，非累计均价），`margin` basis 无对应物、退回 `size`。**不翻转买卖侧**，Max 的方向来自下单 tab 而非被点的行。tab 只在 `market → limit` / `stopMarket → stopLimit` 时切，其余 tab 不动。计算是 perps application 层纯函数，widget 只回报「哪一档 / 点了哪列 / 什么单位」（`onLevelClick(level, { side, fill, unit })`），两壳共用。**只在下单表单与盘口同屏时启用**：web compact 布局（表单在抽屉 / 另一页签）盘口只读，壳不注入 `onLevelClick`，对齐官方窄屏满版 Order Book 页签不回填（ADR-0103 决策 9，SIGLA-1114）。

🔴 **盘口普通单 cap 与 footer / 滑杆 / 提交门控的 Max 刻意分立**：盘口直接读原始服务端 `maxTradeSzs[side]`，不读取点击前 Price，也不按被点档位价格做限价换算；后三者继续走 `resolveMaxOrderSize`（见 [[逐方向可用额度]]）。因此不把“回填量在所有方向都不超过点击后 footer Max”当普遍不变量——卖单限价高于 mark 时，两种官方口径本来就可能不同。另：官方「按点击瞬间重算累计量」并不存在——它闭包捕获的就是该次 render 的 props，与渲染快照同一个东西；观察到的数字差只是两次 render 之间盘口动了。
_Avoid_: 让 widget 知道 Max / reduce-only / basis、整行点击一律回填数量（吃掉 Price 列的逃生口）、按被点的行推断意图翻转 side、为回填另开一条绕过 `setDraft` 的写通道、把 quote 侧乘数换成累计均价、把盘口普通单 cap 接回 `resolveMaxOrderSize` 或旧 `draft.price`
**下单区 TP/SL 绑定（Order TP/SL Binding）**:
下单面板 TpslSection 的「触发价 ⇄ gain/loss」双向绑定 seam（`ui/services/tpslBinding.ts`，纯函数）。换算公式归 `TpslCalculator`（«%»=ROE、«$»=绝对 PnL）；本绑定只管「编辑一端 → 派生并回填对端、切单位重算」的接线，吃 `(被编辑字段, 新值, 当前 tpsl 草稿, 绑定输入{side/entry/leverage/sizeAsset})` 吐 OrderDraft.tpsl 的 patch。组件 onPrice/onAmount/onUnit 退化为 `patchTpsl(resolve*(...))`，绑定不变量纯测（不渲染组件）。**与持仓区 TP/SL（PositionTpslLegEditor）刻意不合并**：后者是另一套绑定——单存 `triggerPrice`、ROE 派生只读、仅 % 单位、ctx 取自 position，强并会造成 leaky abstraction（2026-06-16 架构审查结论，已是好设计）。持仓区 headless 核 = `application/position/positionTpslLegView.ts`：`buildPositionTpslLegView`（喂触发价+持仓+市场→吐 slider/amount/估算视图模型，`TpslConvContext` 组装全藏进 seam）+ 两回填器 `positionTpslTriggerPriceFrom{Roe,Amount}`，UI 不再自己配对换算；测面归接口（`positionTpslLegView.test.ts`）。
_Avoid_: 把 trigger⇄amount 的 ctx 重建 + patch 三元式写回组件 handler、为「统一两套 TP/SL 绑定」造跨 storage-model/单位/ctx 的共享 reducer、把下单区双单位（%/$）绑定与持仓区单 ROE 绑定混为一谈

**下单请求映射器（PlaceOrderRequest Mapper）**:
Order Draft → `PlaceOrderRequest`(Command intent) 的**单一防腐边界**，纯函数 service。所有「UI 词汇 → HL 语义」的坍缩只在此发生：basis→`size` 解析（数量真值只有手填量一个来源，滑块是派生、不参与坍缩，见 [[下单草稿]]）、`tif`→`Gtc|Ioc|Alo`、conditionType→`trigger{isMarket}`、tpsl 草稿→`attachedTpsl`。同一映射结果喂给 `MarginService.estimateForOrder` 供 footer。提交前权威校验仍是 `PreSubmitValidator`（作用于映射后的 `PlaceOrderRequest`）；inline 实时校验复用 `PerpMarket.isValidPriceTick/isValidSizeLot`。
_Avoid_: 在 component / hook 里散落 draft→request 拼装、在 domain 里复刻旧的 `FieldValidationError` 引擎、绕过 mapper 直接拿 draft 字段下单

**提交尝试（Submit Attempt）**:
用户对一张「可表达但不可提交」的草稿点了下单。尝试是 ticket 的逐侧状态（切 tab / 提交成功 / 重置清零），不是壳的 UI 状态；它决定空必填类问题是否亮出，并由 `run()` 返回本次尝试该聚焦的字段（视觉顺序第一个空必填框，否则主原因所在字段）。口径见 ADR-0107 Addendum B。
_Avoid_: 壳自持 `showAttemptErrors`、壳自建必填 walk / blocker→焦点表、按 blocker 名单在壳里决定按钮置灰

**字段反馈（Field Feedback）**:
逐侧裁决发布的「字段 → 问题」映射，已经过提交尝试门控；壳只把问题 code 译成文案并挂到对应输入框。主原因（`reason`）与可直达补救（`remedy`，如超仓位上限 → 调杠杆）随问题一起发布，壳不按 code 推断。
_Avoid_: 壳读 blocker 集合（`hasBlocker`）、壳自定 blocker 优先级

**下单 footer 估算（Order Footer Estimate）**:
下单面板底部按提交入口投影的方向摘要（强平价 / 保证金估算 / Max / 手续费率）：单按钮模式只展示当前所选方向，双按钮模式同屏按固定 Buy / Sell 顺序展示 `x / y`；数值区不重复方向前缀。底层始终对 long/short 各估算一次，不因展示模式丢失逐方向真值。强平价 ← `estimateForOrder().liquidationPrice`（口径见 [[预估强平价]]）、保证金估算 ← `.initialMargin`，两者经 `MarginService`；**Max ← 服务端逐方向值**（口径见 [[逐方向可用额度]]），不再客户端反算。footer 统一展示 `Order Value` 与 `Margin Required`；两者分别为订单名义价值与初始保证金估算，不互相改名顶替。立即市价单的 `Order Value = |本单 size| × mid`，对齐官方下单面。`Margin Required = |本单 size| × 估值价格 ÷ leverage`：按本单全额名义价值计算，不抵扣已有持仓且恒非负；立即市价单以 mid 估值，条件限价单以限价估值，条件市价单以触发价估值。reduce-only 时该保证金字段不适用；单按钮模式当前方向展示 `N/A`，双按钮模式两槽均展示 `N/A`。**手续费率**读 HL 真实费率（info `userFees` 查询 + hook，取用户 perp taker/maker 量级费率）叠加本 builder 的 builder fee bps，**不硬编码静态费率**。**每格发布值状态** `value | notApplicable | unknown`（ADR-0107 Addendum B4，规则唯一实现 `perpsOrderFooter.ts`）：数量为空且有仓 ⇒ 强平价取当前仓强平价（官方行为）；净仓归零 / 无解 / 无盘口 ⇒ 强平价 `notApplicable`；reduce-only ⇒ `Margin Required` `notApplicable`；未连接（只影响强平价）/ 不可预览 ⇒ `unknown`；预估滑点只对普通市价单适用、其余 tab `notApplicable`。壳只按 `kind` 分支格式化（`notApplicable` 印 `N/A`、`unknown` 印 `--`；`Order Value` 两种空态同印 `--`），不再自判 reduce-only / 空数量 / 连接态。
成交后净仓（SIGLA-600）独立消费同一估算的 `OrderMarginEstimate.netSignedSize`，由 domain 投影绝对量和 long/short/flat；只在账户严格 `loaded`、有效正提交量与 `canPreview`/估算均已知时发布 value，错误缓存不视为已知仓位。单按钮当前侧，双按钮明确 Buy/Sell 各自结果，方向和颜色按净仓而非订单侧；条件单注明触发后，TWAP/Scale 注明全部成交后。Scale 复用逐腿 lot 量化后的合计，Reduce Only 沿既有钳量，不另算净仓。两壳在全类型共用装配处显示，Native 原保证金/强平价摘要门控不变。
🔴 **上面这张词汇表是封闭的**（强平价 / 保证金估算 / Max / 手续费率 / `Order Value` / `Margin Required` / 成交后净仓）：footer 不得引入表外的第二个价格锚点。`Order Value` / `Margin Required` / 强平价三者同锚 order ticket 发布的 `referencePrice`，再摆一格「成交参考价」进去，那一格要么与三者同源（冗余）、要么另取吃档均价（同卡两种口径，对不上账）。SIGLA-774 修的就是 mobile 永续 footer 曾多一格 `Entry Price`、同时缺 `Margin Required`。**现货 footer 是另一张表**（无杠杆 ⇒ 无 `Margin Required`、不会清算 ⇒ 无强平价，缺席不是留空，ADR-0117），其保留的成交参考价不受本条约束——它在那张表里没有同源的替代锚点。
_Avoid_: port 旧的 `OrderMarginService` 到 UI 层手算 liq/cost、footer 里裸 BigNumber、硬编码 taker/maker 常量冒充真实费率、拿账户级可用保证金反算 Max、往永续 footer 加词汇表外的价格格（尤其是 `Entry Price` 这类与 `referencePrice` 同源的冗余锚点）、把「手续费率」那一格改印费用**金额**（金额归下单确认页，footer 那格的领域语义是费率）

**下单区当前仓位（Current Position）**:
Order Ticket 以 `PerpsPositionReadState` 原子发布当前 `PerpMarket` 与该 market 的 `Position`：`loaded` 内的 `position` 缺席才表示已加载且空仓；`loading` / `error` / `unavailable` 均不得伪装成零仓。壳展示的是 [[净仓位]] 的「**绝对量 + 方向**」：数量取 `Position.absSize` 按 market 精度补零，方向取 `Position.direction` 译成 Direction 词汇（`Long` / `Short`；flat 不印方向词），按 long / short / flat 语义着色。**不印带符号的 `szi`**——负号是 HL wire 约定，全站其他持仓展示（持仓表 / Funding Position Side / Reverse 弹窗）均为绝对量 + 方向，下单区不做孤例；行标签维持官方的 `Current Position`。切 market 时 coin、精度、position 必须随同一快照更新。**两壳下单区都常驻这一行、同口径**（web 在 `Available` 下方；web 稿 curPos 的负号与本条冲突，以本条为准，SIGLA-1094）；web footer 的 [[预估强平价]] 另以它为「成交前净仓位」。
_Avoid_: 壳从 DTO 查仓、壳自己判 `signedSize` 符号重算方向（方向与绝对量只从 `Position` 已发布的 getter 取）、把带符号数印给用户、把未认证/请求失败/首帧未到显示成零仓、空仓印 `--`（与未加载态混淆）、分别从 active market 与旧 position 拼显示

**净仓位（Net Position）**:
同一 coin 在 HL 上永远只有一个仓位（`clearinghouseState.assetPositions[*].type = "oneWay"`，无对冲模式），其带符号量 `szi` 就是该 coin 的净仓位。反向成交不会「另开一笔」：先抵消同量现仓，超出部分成为新方向的仓位——减仓 / 加仓 / 反向翻转只是净仓位的三种变化方式。用户口中的「我那笔 0.2 空单」在协议上没有独立指称对象，有的只是成交前后两个净仓位。[[预估强平价]] 的主语正是「成交后的净仓位」。
_Avoid_: 把一笔反向单当成可独立展示 / 独立算强平价的仓位、把 `szi` 的负号读成「亏损」或「减少」、在 UI 里暗示同 coin 多空可并存

**逐方向可用额度（Per-Side Trade Capacity）**:
下单区 **Available / Max / 滑杆分母**的口径：**直接采信 HL 服务端按买卖两侧各算一份的值**——`activeAssetData`（WS 订阅 + `/info` 同形）的 `availableToTrade: [buy, sell]` 与 `maxTradeSzs: [buy, sell]`，读模型 = `TradeCapacity`（订阅 hook `useTradeCapacity(addr, coin)`，feed entry key 是 `(user, coin)` 复合键）。客户端只做官方前端也做的那一步换算：**限价挂在被动侧时** `maxTradeSz × markPx / limitPx`（买单限价低于 mark / 卖单高于 mark 才换，挂主动侧仍按 mark 保守取值）。

展示不改变这份双值领域事实：单按钮模式的 Available / footer 只投影当前所选方向，切换方向即切换展示值；双按钮模式才按固定 Buy / Sell 顺序展示 `x / y`。数值区不重复方向前缀。禁止把“单按钮只显示一个值”实现为把 `TradeCapacity` 退化成账户级标量。

🔴 **买卖两侧本来就不等，且客户端凑不出来**：差额来自「减掉现有仓能释放的额度」。SIGLA-70 实测（testnet，逐仓空 0.3 ETH @ mark 1899.5）买 584.97 / 卖 534.20，差 50.77 = 逐仓净值 22.29 + 名义/杠杆 28.49；卖侧恰等于 `spotClearinghouseState.tokenToAvailableAfterMaintenance[USDC]`——那正是修复前两侧都印的数，于是买方向少约 3%。借贷 / portfolio margin / Unified 抵押折价同样已经算在服务端值里，**「要不要支持 Unified」与本口径无关**（SIGLA-70 票面那条猜测已被实测证伪）。判官是官方前端 bundle 的 `Er()`（perps 分支就两行：`maxTradeSzs[side]` / `availableToTrade[side]`），与 [[预估强平价]] 同一条原则——ADR-0101 决策 8「客户端推不出来的一律采信 HL」。

🔴 **服务端 `maxTradeSzs` 含 margin tier 封顶；滑杆 / Max 仍用它，是有意偏离官方**（SIGLA-724，大佬 2026-09-16 裁决）。testnet ETH marginTable 53 = `0→25x / 20000→10x / 50000→5x`，20x 下名义额封在 $20,000：实测 avail 1204.784133、mark 2392.6 ⇒ 服务端 `8.3591`（= 20000 ÷ mark），而 `可用额 × 杠杆 ÷ mark ≈ 10.0709`；同账户 BTC / SOL / HYPE / DOGE 未触档位边界，两值相等（SIGLA-70 取证时也未触，故当时看不出分叉）。官方 bundle `Z8` 算两个数：`nonLeverageCapMaxTradeSz = floor(avail ÷ mark × lev)`（服务端值不小于它 1% 以上时取服务端）作滑杆分母与 `not.enough.margin`，服务端 `maxTradeSz` 只在点击时拦 `order.placed.exceeds.max.position.error` + 开杠杆弹窗——**官方 100% 在触档时下不出去**。我方保留服务端口径（100% 恒可下），只借 `TradeCapacity.leverageCapSizeFor`（官方 `nonLeverageCapMaxTradeSz` 同式、同被动侧换算）**区分超量原因**：数量 > Max 且 > 杠杆上限 ⇒ `insufficientMargin`；> Max 但 ≤ 杠杆上限 ⇒ `exceedsMaxPosition`（两壳印独立文案 + 直达调杠杆）。parity audit 再看到「100% 两站数量不同」不是 bug。

拿不到 capacity（未连钱包 / 首帧未到）时：Available 印 `--`、Max 与滑杆解析归 **0**，镜像官方 `?? 0`。
_Avoid_: 用 `AccountSummary.availableToTrade`（账户级标量）当下单区可用额、拿一个数同时喂买卖两侧、用 `可用保证金 × 杠杆 ÷ 价` 反算 Max 或滑杆分母（它只用来判超量原因）、capacity 缺席时回退账户级标量顶替（会把已修好的偏差悄悄放回来）、数量超服务端 Max 时一律报保证金不足（触 tier 封顶时保证金是够的）

**预估强平价（Estimated Liquidation Price）**:
下单**成交后**该 coin 的强平价预估。它的主语是「**下单后的 [[净仓位]]**」——`netSigned = position.signedSize + sideSign × effectiveSize`——**不是「这一笔单」**。同一个 coin 上永远只有一个仓位，所以"给这笔单单独算一个强平价"这个说法本身就没有指称对象；有已存持仓时，减仓 / 加仓 / 反向翻转都只是净仓的三种变化方式，不是三种不同的东西。净仓为 0 时它**不存在**（不是 0），展示为 `N/A`——与「未连钱包 / 无估算」的 `--` 是两种空态，不许混。

口径判官是**官方前端 bundle 的估算器实现**，不是 gitbook（gitbook 只给裸公式，未定义 `price` 语义、未定义合并语义）、也不是官方屏幕数字（只是样本，可被多种算法解释）。四条反直觉的钉子：① **锚点价恒为 `markPx`**，不是 entry、不是加权均价，只有限价挂在**被动侧**时才用限价顶替；② 求解器里有一道**初始保证金地板** `max(liveAccountValue, totalNtlPos / min(leverage, tier.maxLeverage))`，地板 binding 时强平价**对 size 免疫**（SIGLA-66 里"加仓侧看起来是对的"就是被它掩盖的假绿）；③ cross 要把现有仓的维持保证金**加回**可用保证金（`crossMaintenanceMarginUsed` 是账户级、已含这一份，不加回会算两遍）；④ isolated 反向腿按 `(rawUsd + markPx × szi) × (重叠量 / |szi|)` **按比例释放且含未实现盈亏**。完整算法与取舍见 [ADR-0101](../../docs/adr/0101-estimated-liquidation-price-mirrors-official-net-position-solver.md)。

名义价值口径：`totalNtlPos = clearingPx × |净仓|`，`clearingPx` 是**盘口 walk 吃到的最后一档价**（不是 mid、不是限价、也不是加权均价），边界 = 限价单取用户限价 / 市价单取滑点保护价，越界即停、吃不满时剩余量按边界计价（`walkClearingPrice`，SIGLA-97）。⚠️ **没有盘口就没有强平价**——`book` 缺席（首帧未到 / WS 断线）时整条估算返回 `null` 印 `N/A`，镜像官方；拿参考价顶替会印出一个看着像真的的错数。锚点价（`markPx`）与名义价值价（`clearingPx`）是**两个价**，别合并。

✅ **数值 parity 已达成**（SIGLA-97 + SIGLA-98 两条一起）：2026-08-17 现场对拍 app.hyperliquid-testnet.xyz，testnet BTC isolated 17x 市价多——0.9 张官方 57,885 / 我方 57,885.3，0.3 张官方 60,361 / 我方 60,362.5。🔴 **这两条是耦合的**：`clearingPx` 把名义价值推高会换 margin 档，进而改变 `max(liveAccountValue, ntl / min(leverage, tier.maxLeverage))` 这道地板——**只落一条中等仓位反而更偏**（实测 0.3 张：只接 tier 时差 201，两条齐活差 1.5）。改任一条都要两条一起对账。
_Avoid_: 把它当"这笔单的强平价"来命名 / 建模、拿 entry price 或加权均价当锚点、拿 mid/限价当 `totalNtlPos` 的价、无盘口时用参考价顶替、把初始保证金地板当可省略的数值修饰、净仓为 0 时返回 `0` 而非 `null`、cross 忘了把现有仓 mm 加回去、isolated 减仓时不释放保证金（或释放时漏掉未实现盈亏）、拿官方屏幕上的一组数字当"对上了"的证据、只改 clearingPx 或只改 tier 就宣布对上了

**Margin tiers（保证金分档）**:
每个 coin 的维持保证金按**名义价值分档**：`mm = notional × 1/(2×maxLev(档)) − maintenance_deduction(档)`，deduction 沿档递推（`deduction(n) = deduction(n−1) + lowerBound(n) × (rate(n) − rate(n−1))`）保证 mm 在档界左右连续。分档从 HL `meta` 同一响应解析：`universe[i].marginTableId` + 顶层 `marginTables`（`[id, table]` 元组列表），**`marginTableId ≤ 50` 时 id 本身就是 maxLeverage 的退化单档、不查表**；> 50 才查表（官方写法是 `marginTables[id − 50]`，我们按 id 匹配，现网两法等价）。解析出的升序档列表挂在 `PerpMarket.marginTiers` 上（恒非空；meta 未带时退化单档），`MarginService` 四个入口默认取它——caller 不传 `tiers` 也是真实分档（SIGLA-98）。档区间的 `upperBound` = 下一档 `lowerBound`、`maintenanceDeduction` 由列表递推得出，**都不存字段**。
_Avoid_: 拿 `maxLeverage` 当唯一档硬算 mm（高杠杆大仓会低估 ~2×）、把 `marginTableId` 当 `marginTables` 的**下标**用（差 50 偏移）、给 ≤50 的 id 去查表、把 upperBound / deduction 存成实体字段（多一份会漂移的真相）

**交易账户摘要（Trading Account Summary）**:
交易页围绕当前 Master Wallet 展示的 perps 账户资金读投影，口径来自 `AccountSummary`：账户净值、可下单余额、已用保证金、未实现 PnL、保证金使用率。它只描述资金/保证金状态，不拥有钱包授权、Agent Wallet、Builder Fee 或 Enable Trading 语义；资金出入动作只作为 Deposit/Withdraw 入口跳转到 Funds Movement。
它不是对齐 HL 官方右栏的 [[账户模式摘要]]：后者包含跨产品 Portfolio Value，必须由 Portfolio context 顺着 Published Language 组合 Spot 余额与本 context 的 cross 风险读数，壳层只负责渲染。
_Avoid_: Account Mode Summary、Account & Authorization 状态面、账户切换器、把 Deposit/Withdraw 流程实现在 perps context、用 TradingSigner 作为只读账户数据前置条件

**Vault 可转入 USDC（Vault Transferable USDC）**:
`AccountSummary.maxTransferableToVaultForMode(isUnified)` 发布账户可转入 Vault 的原始 BigNumber 容量：unified / portfolioMargin = max(0, spot USDC total − 实际 spot hold)，其他模式 = perp withdrawable。mapper 的实际占用量优先取 `spotHold ?? hold`（0 有效），同时修正 unified 提现；缺 total / 两种 hold 时 Vault 容量返回 null。mode 由 Account context 发布，未知时由壳保留占位并禁用 MAX / 提交。账户交易可用额 `availableToTrade` 语义不变。模式事实见 [HL 官方文档](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/account-abstraction-modes)；Vault 专用分支与 spotHold 优先口径镜像 2026-10 官方客户端（SIGLA-1336 triage）。
_Avoid_: 拿 availableToTrade 冒充可转入额、用分离提现的 perp+spot 总额给 Vault 入金、缺 hold 时假定 0 或猜账户模式

**触发价基准（Trigger Price Basis）**:
HL TP/SL 与 trigger 单**只按标记价（mark price）触发**，协议层无可选基准——`TriggerOrderType` / `AttachedTpsl` 仅含 `{triggerPx, isMarket}`，无 price-basis 字段。下单面板**不提供触发价类型选择器**（官方 app 亦无，2026-09-17 实测）；该口径经「触发价」label 的 tooltip 说明。
_Avoid_: 给触发价类型选择器接真实切换、为非标记价基准建模、把基准字段塞进 `TriggerOrderType` / `AttachedTpsl`、渲染永久置灰的基准选择器

**持仓 TP/SL（Position TP/SL）**:
从持仓行 / position form 发起、用于关闭已有持仓的 TP/SL。整仓模式默认覆盖整笔持仓并随持仓大小变化，重复设置表达替换当前整组整仓 TP/SL 目标（未启用的腿也代表撤掉旧腿）；固定数量模式覆盖指定数量且下发后不随持仓大小变化，可作为多笔并存的退出计划；读侧展示对齐 Hyper：`frontendOpenOrders` 里的 `isPositionTpsl` 不是可靠展示边界（fixed-size TP/SL 会返回 false），持仓区 TP/SL 摘要展示当前 coin 的 reduce-only TP/SL trigger，`size=0` 判定整仓、`size>0` 判定固定数量；整仓模式提交是替换整组整仓 TP/SL，清空某条腿并确认即表达撤掉旧腿；固定数量模式提交是追加退出计划，不替换旧 fixed，也不影响整仓 TP/SL；Market / Limit 是每条 TP 或 SL 腿自己的执行方式，不改变整仓 / 固定数量的 size 语义，Limit 腿必须同时表达触发价与触发后挂出的委托价；TP 与 SL 是两条可独立启用的腿，允许只提交其中一条；触发基准沿用 HL 协议的 mark price，不使用 last price 文案；持仓行内展示是扫表摘要，只表达整仓 TP/SL 触发价与固定数量 TP/SL 的存在；只有一组固定数量 TP/SL 时可展示触发价，多组固定数量 TP/SL 行内主显示 count，不承载每笔 size / limit price / 执行方式明细；已有固定数量 TP/SL 时，持仓行单独管理按钮打开 Fixed TP/SL 管理弹窗：展示每笔 size / trigger price / limit price / 执行方式，支持追加、单笔撤单、全部撤单；不支持改单，修改 trigger / limit / size 仍通过新增替代或 Open Orders / 图表线改单能力；Trailing 不是 HL `trigger` order 的协议字段——它是**自己一支原生 action** `trailingStop`（2026-09-05 SIGLA-540 实测推翻本条旧结论「只能作为 disabled / unsupported 概念出现」），已接写路径，语义与形态见 [[Trailing Stop（追踪止损）]] 词条；本持仓 TP/SL 词条不覆盖它，持仓行内 Trailing 入口是独立的第四个平仓动作（SIGLA-541），与 TP/SL 摘要无关。HL 权威语义见 https://hyperliquid.gitbook.io/hyperliquid-docs/trading/take-profit-and-stop-loss-orders-tp-sl 与 https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint 。
_Avoid_: 把持仓 TP/SL 与下单面板 `attachedTpsl` 混用、把 Limit TP/SL 的触发价冒充委托价、把固定数量 TP/SL 说成会自动随仓位缩放、把 Fixed TP/SL 管理弹窗做成改单器、给 Trailing 强行塞进 HL trigger order shape（它是独立的 `trailingStop` action，见 [[Trailing Stop（追踪止损）]]）

**持仓行数值口径（Position Row Value Provenance）**:
持仓列表每行数值的「重算 vs 采信 HL 快照」分配规则。**mark price 可推导的**（Position Value / 未实现 PnL / ROE）经 `MarginService.viewForPosition` 用实时 mark price 重算，逐 tick 平滑（HL 快照 PnL 轮询间陈旧）；**客户端推不出来的**（`liquidationPx` tier 递推、`marginUsed` 遭 isolated 加减保证金、`cumFunding` 历史累计）一律采信 HL `clearinghouseState.assetPositions[*].position` 权威快照。后两类需扩 `AccountPosition` DTO 承载。
_Avoid_: 把 HL 权威 `marginUsed`/`cumFunding`/`liquidationPx` 也在 UI 重算、把 mark-live 的 PnL 改读 HL 陈旧快照、在 component 里裸 BigNumber 算 PnL/notional

**最大滑点（Max Slippage）**:
HL 无原生市价单 ⇒ 市价 = 参考价叠加**滑点上限**后的 IOC/trigger protection limit。官方客户端 wire 实测显示应按路径拆分：① **下单区普通市价单**（含图表快捷下单与现货市价）＝**用户可调、默认 8%**；② **独立 Stop/Take Market 条件单**＝固定 10%（SIGLA-1098，2026-10-07 实测）；③ **平仓 / 反手 / Close All**＝固定 8%；④ **随父单挂载的 market TP/SL**（`normalTpsl`）＝固定 10%（SIGLA-1143，2026-10-08 实测，supersede SIGLA-321）；⑤ **已有持仓的 market TP/SL**（`positionTpsl`）＝固定 10%。policy 单一源在 `@sigla/trading-kernel`（`DEFAULT_MAX_SLIPPAGE_BPS` / `TRIGGER_MARKET_MAX_SLIPPAGE_BPS` / `CLOSE_POSITION_MAX_SLIPPAGE_BPS` / `ATTACHED_TPSL_MAX_SLIPPAGE_BPS` / `POSITION_TPSL_MAX_SLIPPAGE_BPS`，perps 与 spot 共用）；可调值住 `@sigla/trade-settings` 的 `maxSlippageBps`（bps 整数，localStorage 持久化——官方存 `hyperliquid.max_slippage` 比率，语义同源）。`AssessOrderContext.maxSlippageBps` **必填**：壳显式喂设置值，只控制普通即时 Market。footer 信息集由独立 parity 票维护，本 policy 不决定 footer 是否展示。
_Avoid_: 让平仓/TP-SL 去读用户设置（官方明说不影响）、在组件里裸算 est 滑点、给 `AssessOrderContext` 补一个"默认值"把必填变可选（那就是新的分叉常量）

**市价平仓（Market Close）**:
持仓行「Market」动作的语义——把一笔持仓**反方向**以市价部分/全部平掉。HL 协议无原生 market-close action：它 = 反方向（long→sell / short→buy）的 **`reduceOnly` IOC limit**，价格 = mid×(1±slippage)（复用 `computeMarketLimitPrice`），`reduceOnly` 保证只减仓不反向开仓。默认全平（100%，对齐 HL SDK `market_close(sz=None)`），可经 size 输入 / %滑块下调做**部分平仓**（size = `position.absSize × pct/100` 经 `formatSize` 规整，全程 BigNumber）。平仓滑点**固定 8%**（`CLOSE_POSITION_MAX_SLIPPAGE_BPS`，见 [[最大滑点（Max Slippage）]]）——**不吃用户的下单区滑点设置**，反手 / Close All 同此口径。确认交互可经「Don't show this again」**独立持久化开关**关闭（与下单的 `confirmBeforeOrder` 解耦）：关闭后点 Market 直接全平、不弹窗。
_Avoid_: 给平仓单漏掉 `reduceOnly`（会反向超开）、把平仓滑点接到用户设置上（官方明说只影响下单区市价单）、把「免确认」开关与 `confirmBeforeOrder` 耦合、partial size 用 Number 乘除绕过 BigNumber、把平仓也建成 OrderDraft（它无 draft，参数直接由 position 派生）

**平仓票（Position Close Ticket）**：单仓平仓的弹窗/sheet（web Market Close、Limit/Chase Close、Trailing Stop Close；mobile 统一平仓 sheet）只消费一张票 `usePositionCloseAction({position, market, mode, …, submission})` → `{fields, dispatch, action}`（`headless/actions/`）。`mode`（market / limit / chase / trailing）是打开面的 UI 选择，草稿（数量串 + 百分比 buffer + 限价串）跨模式保留。pct↔size 双向绑定、lot 对齐可平量、按模式成交价估的 Est. PnL、部分平仓 min-notional、限价合法性（>0 且在 HL tick 上）、写命令与**唯一的可提交裁决**在纯核 `application/order/close/positionClose.ts`；壳只渲染 `fields`、按钮读 `action`、落地判定用 `isPositionCloseLanded`。市价参考价口径由壳给（web mid、mobile mark）；Chase 边界 / 回撤 / 激活价这类 UI 输入归壳，作为票的定价输入传入。免弹窗一键平仓与反手无草稿，仍走固定命令的 `useMarketCloseActions` / `useReverseActions`。取代旧 `useCloseDraft` + `useLimitCloseAction` + `useTrailingStopCloseActions` 与壳各自拼 plan/command（web 传 lot 对齐串、mobile 传原始串；限价合法性 web 判 tick、mobile 只判 >0）。
_Avoid_: 壳另判限价合法性或自拼平仓 command、把 Chase 会话计数 / 边界投影留在壳里算

**逐仓保证金调整（Isolated Margin Adjustment）**:
持仓行 Margin 单元格铅笔触发的「加/减逐仓保证金」动作，映射 HL `updateIsolatedMargin({asset, isBuy, ntli})`。`ntli` = **有符号整数微 USDC**（`BigNumber(amount).times(1e6)` 经 `ROUND_FLOOR` 向零取整，加为正/减为负），`isBuy` 传真实仓位方向（HL hedge-mode 上线前无效，备将来）。**仅对 isolated 仓位开放**——cross 保证金账户级共享、无单仓加减语义，cross 行不渲染铅笔。**Max Addable** = `AccountSummary.availableToTrade`（HL 文档无加保证金数量上限，仅受可用余额约束）。**Max Reducible** = `marginUsed − max(maintenanceMargin, 10% notional)`——**HL testnet UI 实测对账钉死**（ETH 仓 marginUsed 103.45 / notional 51.14 → HL「available to remove」98.33 = `103.45 − 10%×51.14`）：减保证金真实地板 = `max(维持保证金, 10% notional)`，**高杠杆 coin 10%notional binds**（mm=notional/(2×maxLev)<10%）、**低杠杆 coin（mm>10%）维持保证金 binds**。⚠️ spike 06 广播探测曾误得「仅维持保证金」并据此删掉 10% 项——系被该探测仓**高 unrealized PnL** 误导（HL 减保证金按 equity=margin+uPnL ≥10%notional 卡，高 uPnL 仓减光 rawUsd 仍满足）；**以实时 UI + 真实拒绝为准**，10% 项必须保留。`maintenanceMargin` 走 MarginService（含 tier 递推），HL 兜底仍保留（`await + onError→toast`）。**Live 预览**（新 margin / 新 liq）纯前端经 `MarginService.previewIsolatedMarginAdjustment` 算：新 margin = `marginUsed + Δ`；新 liq **锚定 HL 权威 `liquidationPx` 起点 + 公式算位移量**（避免 MarginService 单 tier 近似与表格 liq 在 Δ=0 对不上）；⚠️ HL `liquidationPx` 为 `null`（极端超额保证金、HL 视作不可清算的仓）时**回退纯公式绝对 liq**（无锚可锚）。mark 取**打开弹窗时快照、不实时订**（编辑时预览不跳）。成功后**仅 invalidate account 快照**，不乐观回写、不建 per-coin 缓存（区别于 [[updateLeverage]] 写路径——保证金调整只发生在已有仓位、HL `marginUsed`/`liquidationPx` 即权威真值）。弹窗本身即确认，**无「免确认」开关**。
**两壳同源（mobile addendum）**：写路径收成**平台中立** `useUpdateIsolatedMargin()`——提交并分类成**逐仓保证金回执**（ADR-0311：`submitMarginAdjustForReceipt` 经 account `runTrackedWrite`，分类器 `classifyMarginAdjustReceipt` 唯一，`application/margin/marginAdjustReceipt.ts`），受理后后台回读 account 快照、不拖住反馈；**toast/反馈不进 hook**，两壳只做 code → 文案（web `useMarginAdjustReceiptPresenter` 落 toast；mobile sheet 面 `useWriteReceiptPresenter`：受理关 sheet 后 toast，被拒 / 未发出 / 结果不明留 sheet 内结果行）。mobile 承载 = 原生 formSheet route `position-margin-adjust`（coin 参数定位持仓，镜像 `position-close`/`margin-mode`，因 gorhom 在本 build 全局失效）；sheet 复用 `Segmented`(加/减)/`PercentSlider`/`Row`/`Button`，预览/上限走同一份 `MarginService.maxReducibleMargin`+`previewIsolatedMarginAdjustment`（含 mark 打开快照语义），mock 价 mark 由 route 在 sheet mount 时快照冻结。入口门控同 web：仅 `position.isIsolated` 行渲染「调保证金」动作。
**逐仓保证金票（Margin Adjust Ticket）**：两壳的弹窗/sheet 只消费一张票 `useAdjustMarginAction({target, markPrice, maxAddable})` → `{fields, dispatch, action}`（`headless/actions/`）。草稿（tab + 金额串）、clamp / 百分比反填、上限、预览与**唯一的可提交裁决**在纯核 `application/margin/marginAdjustTicket.ts`；裁决 = 有 mark ∧ 金额 >0 ∧ 未越界 ∧ 6dp 提交串非零，直接折进 0108 成品写动作——壳按钮只看 `action.disabled`/`isPending`、点击只调 `action.run()`，`run()` 落 `PerpsMarginAdjustReceipt`（code：`marginAdjust.added` / `marginAdjust.removed` / `marginAdjust.rejected` + 共用 `submission.*` / `builder.unapproved` / `agent.invalid`；params `coin` / `deltaUsdc` 绝对值串 / 拒单 `error`；受理 ⇒ `filled`）。signer 未就绪 ⇒ `notSent`（不再误归 rejected）。回执 `unknown`（可能已生效）后票锁成 `awaitingConfirmation`，同一 delta 不发第二遍，锁随票生命周期、关面重开即解。取代旧 `useMarginAdjustDraft`（草稿 `canSubmit`）+ `useAdjustMarginActions`（壳另传字符串比较的 `amountValid`）两个 owner。
_Avoid_: 对 cross 仓位给加减保证金入口、壳自拼 `canSubmit && !isPending` 或另判金额合法性、`ntli` 用 Number 乘除绕 BigNumber、`ntli` 四舍五入致减保证金超额、在组件/hook 里裸算新 liq/新 margin、新 liq 纯公式重算导致 Δ=0 与表格 HL liq 对不上、把 reducible 地板当成仅维持保证金漏掉 `10% notional`（HL 实测地板 = `max(mm, 10%notional)`，漏 10% 会超额被 HL 拒）、给 reducible 再叠杠杆-cap deduction（`notional/setLev`、`notional/maxLev` 实测均非地板）、为调保证金建「免确认」开关

**持仓行动作编排（Position Row Actions）**:
持仓表每行五类动作（市价平仓 / 限价平仓 / 反向 / 调逐仓保证金 / 设 TP·SL）的 UI 编排 seam，归 `ui/` 层（非 domain）。决策核是纯函数 `resolvePositionAction(kind, target, policy)`（`ui/services/positionActions.ts`）：吃动作类型 + 目标（`{position, market}`）+ 策略（两个「免确认」开关 + `resolveMark` 快照取数），吐判别联合 effect——`market`/`reverse` 勾了对应免确认开关即 `fire*`（mid 取点击时刻 mark 快照），否则与 `limit`/`adjust`/`tpsl` 一样 `open` 对应弹窗（`adjust` 开窗即锚一次 mark 快照）。副作用执行 + 单一 `ActiveDialog` 判别联合状态（同时至多一个弹窗，非法并存态类型层不可表达）+ 五个 mutation hook 接线收在 `usePositionActions(signer, orders)`（`ui/hooks/`）。PositionsView 退化为取数 + 行 VM（瘦委托 `actions.dispatch`）+ 表格 + 按 `active.kind` 驱动的弹窗宿主。决策核纯测，不再靠渲染整个组件验证「点 Market 是否弹窗」。
_Avoid_: 把 skip→fire vs open 的分支写回组件 render 闭包、用多个并存 `useState` 表达「哪个弹窗开着」、在组件里命令式散读 `perpsRuntime` mark 快照、把动作编排下沉进 domain/application（它是 UI seam，依赖 PositionRowVM 与 mark 快照）

**挂单读投影（Open Order）**:
当前未成交挂单的读投影 Entity，来源 HL `frontendOpenOrders` 富 shape（含 `orderType` / `triggerCondition` / `reduceOnly` 等展示语义字段，比精简 `openOrders` 多）。承载协议字段（oid / coin / side / limitPrice / size / originalSize / timestamp）+ 前端派生：
- **Direction（方向语义）**：买卖叠加 reduceOnly 坍缩成 `Long` / `Short` / `Close Long` / `Close Short`（buy=Long、sell=Short；reduceOnly 时 buy=Close Short、sell=Close Long）；颜色按 buy/sell（buy 绿 / sell 红）。区别于裸 `side` 的 buy/sell。
- **整仓 TP/SL 哨兵**：`reduceOnly + TP/SL trigger + size=0 + originalSize=0` 表示触发时平掉整个仓位，读模型投影为 `closesEntirePosition=true`；`isPositionTpsl` 原始标记只保真，不作为识别边界。
- **Order Value（挂单价值）**：普通定量单为 `limitPrice × size`（全程 BigNumber），USDC 计价；整仓 TP/SL 没有固定数量，故为不可计算，不得投影成 `0.00 USDC`。
挂单列表「全部撤单」不在表格内，而是面板**共享头随 tab 上下文切换**的 bulk action：Open Orders tab → Cancel All（单签名 `cancel{cancels:[…]}` 批量撤，受 Current market 筛选约束）；Positions tab → Close All。表格内 Size/Price 铅笔改单与 TP/SL 价展示仍非本词条范围（占位 stub / “—”）；图表拖线改单 / 点线撤单是 Open Order 的另一条交互入口，见「图表订单线交互」。
**Close All 命令自包含**（`useCloseAllPositionsAction`）：装配层只传 `CloseAllItem[]`（position + market），**mid 由 hook 内部从 allMids 全币种快照解析**（`buildClosePlans`，纯函数可测）——平仓需 mid 派生激进限价是 perps 领域知识，不外泄；用 allMids 而非 per-coin assetCtx，因后者只对活跃币 retain、跨币种全平会缺价。perps **不再 publish `getPerpsRuntime`**（曾是壳取 mid 的逃逸口，现已收口；runtime accessor 仅 perps 内部用）。

**Close All 回执**（ADR-0311）：`run()` 落地 `PerpsCloseAllReceipt`（account 信封 + `CloseAllFeedbackCode` 闭合集），分类器 `classifyCloseAllReceipt` 唯一。多腿聚合优先级：任一腿结果不明 ⇒ `unknown`/`closeAll.unconfirmed`；否则有腿受理 ⇒ `accepted`（有腿被拒为 `closeAll.partial`），终局恒 `working`；否则有腿被拒 ⇒ `rejected`/`closeAll.rejected`（整批级拒单同此，不再抛）；否则 ⇒ `notSent`/`closeAll.notReady`。整批签名 / 本地校验失败归 `notSent`/`submission.notSent`。壳只做 code → 文案。
_Avoid_: 用裸 `openOrders` 精简 shape 喂富展示列、在组件里裸算 Order Value、把 Direction 简化成只 Long/Short 漏掉 Close 变体、在挂单表里再放一个 in-table Cancel All（与共享头重复）、让装配层经 `getPerpsRuntime` 命令式穿透 perps runtime 取实时态（mid/mark 等→ 经发布的命令/读 hook）

**挂单改单（Edit Order / Open Order modify）**:
对一笔 Open Order 的 limit price 与 size 的**一次**修改，可同时改两格，落为一个 HL `modify`（整单 body，撤旧挂新、换新 oid）。没改的格沿用原值；两格规整后都等于原值即为 no-op，不发 modify。可改性按格判定：触发**市价**单的价格是协议滑点保护价、不可改；整仓 TP/SL 的 size 是哨兵、不可改——一格都不可改的单没有改单入口。触发价不在本动作内（归图表拖线）。显示名「Edit Order」，领域名「改单（modify）」。HL 语义见 https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#modify-an-order 。
_Avoid_: 把同时改价改量拆成两次 modify（第二次拿的是已作废的旧 oid）、把没改的格当空值提交、在改单里顺带改触发价 / reduceOnly / TIF

**订单历史读投影（Historical Order）**:
订单**状态事件**的读投影 Entity，来源 HL info `historicalOrders`（WS `userHistoricalOrders` event 同形）。语义是状态事件流而非订单集合——同一 oid 每经历一次状态变迁（open→filled/canceled/…）就有一条 entry，每条携带**该时点**的订单快照（mainnet 实测：open 条 `sz`=原始量、filled 条 `sz=0`），HL 官方前端的双行展示即源于此。在 Open Order 全字段（复用 Direction / Order Value / filledSize 派生）之上叠加 `status`（~30 个细粒度协议值，含 `marginCanceled` / `badAloPxRejected` 等变体）+ `statusTimestamp`；状态展示（主文案 + 细分原因，对齐官方前端 `hse`）归 `@sigla/portfolio` 的 `presentHistoricalOrderStatus`，三个来源共用。响应上限 2000 条 entry（按事件计）且**混含 spot 订单**，perps 面板按「coin 查不到 PerpMarket 即丢弃」过滤。
_Avoid_: 当「每单一条」的订单集合去 dedupe、与 Open Order 共用 entity 加 optional status、把细粒度拒单/撤单原因抹平成统一 Rejected/Canceled、在组件里裸算 filled size、用 oid 单独做 React row key（会撞）

**最近市场成交读投影（Recent Trade）**:
公开市场成交的只读 Entity，来源 HL `recentTrades` REST seed + `trades` WS 增量；两条边界必须经同一 mapper，统一为 identity / price / size / side / hash / timestamp。identity 按 HL 全局身份组合 `time + coin + tid`；价格与数量进入 Entity 后全程为 BigNumber。Explorer 可链性由 Entity 的 `hasExplorerLink` 表达：空 hash、`0x0` 与任意长度 `0x` 后全零均不可链，两壳不得自行复制判断；激活时才由当前 `NetworkConfig.getExplorerTxUrl` 生成 URL。协议字段依据：[HL Websocket subscriptions · Trades](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions)。
`useRecentTrades` 发布 `loading | failed | empty | ready` 四态与具名 `retry`。Retry 仅在当前 coin 的 failed attempt 生效：同步回 loading、取消旧 REST seed 与 WS subscription 后重建；重复调用不并行，旧 attempt 的迟到 seed/error/trade 不得写入新代际。无显式 Retry 时，failed attempt 的既有 WS/seed 后续成功仍可自动恢复 ready。

_Avoid_: REST/WS 各自投影不同 shape、在壳内从 raw `px`/`sz` 算业务值、在 UI 重写 hash 守卫、预生成或硬编码 mainnet/testnet Explorer 域名、把公开 Recent Trade 与账户 Fill 混成同一实体

**成交历史读投影（Fill）**:
单笔成交的读投影 Entity，来源 HL `userFills`（REST 快照 + WS `userFills` channel 增量，同一 mapper 归一）。承载协议字段（oid / coin / side / px / sz / time / dir / fee / builderFee / closedPnl / hash）+ 前端派生：
- **Direction（方向语义）**：直接采信 HL `dir` 字段原文（`Open Long` / `Close Short` / …），不自行推导；颜色按 buy/sell（buy 绿 / sell 红）。
- **Trade Value（成交价值）**：`px × sz`（全程 BigNumber），USDC 计价。
- **Fee（显示费用）**：直接采信 HL `fee`——它是用户实付总费用，已包含可选 `builderFee`；`builderFee` 只作 breakdown，不再累加。
- **Closed PNL（显示口径）**：`closedPnl − fee` 净额——HL 原始 `closedPnl` 不含手续费，展示口径扣费（开仓 fill 显示 `-fee`，平仓 fill 显示扣费后净盈亏）。
- **Explorer 跳转**：以 `hash` 链到 HL explorer tx 页（按 NetworkConfig 区分 mainnet/testnet）；TWAP 子单 fill 的 hash 是全 0 占位符，全 0 即不渲染链接。
- **展示舍位（与官方逐位对账）**：Trade Value / Fee / Closed PNL 是与官方 UI 对账的只读列，走 kernel 的 `formatOfficialQuote`（HALF_UP，SIGLA-726 / ADR-0132）。FLOOR 三门（`formatCapacityQuote` / `formatWireQuote` / `formatInputQuote`）只属**会被用户提交回去**的值（可用额度 / 下单金额 / 输入回填，要的是不超过真值），拿它们渲只读列会让半位恒比官方小一分。⚠️ `fee` / `closedPnl` 在 info API 里是**全精度**（不像 `positionValue` 预舍到 2dp），舍位方向由我们决定，实测见 [`hl-display-rounding/FINDINGS.md`](../../docs/spikes/hl-display-rounding/FINDINGS.md)。
`userFills` 响应混含 spot 成交，perps 面板按「coin 查不到 PerpMarket 即丢弃」过滤（与 Historical Order 同口径）。
_Avoid_: 展示 raw `closedPnl` 冒充净盈亏、在 Fee 上重复累加 builderFee、在组件里裸算 Trade Value / 净 PNL、自行从 side+reduceOnly 推导 dir（fill 有权威 `dir` 字段）、给全 0 hash 渲染 explorer 链接、只读列走 FLOOR 三门之一（与官方差一分）

**资金费历史（Funding Event）**:
单笔已结算资金费的读投影 Entity，来源 HL info `userFunding`（WS `userFundings` channel 条目同形：`time / coin / usdc / szi / fundingRate`）。每小时每个有持仓的 coin 结算一条，无 oid——行身份 = `time + coin`。前端派生：**Position Side**（`szi` 符号 → Long/Short）；**Payment 收付语义**（`usdc` 符号：负 = 用户支付、正 = 用户收取，HL 文档示例自证 long+正 rate→usdc 为负；⚠️ 与 `cumFunding`「正值=已付」符号约定**相反**，两者不可互推）；**Rate 展示**（`fundingRate` 是小数比率，展示层 ×100 成百分比）。
_Avoid_: 在组件里裸判 `szi`/`usdc` 符号、把 `usdc` 与 `cumFunding` 符号约定混用、把 funding 记录当成交/订单建模（它无 oid/side 协议字段）、用数组下标做 row key

**图表叠加层（Chart Overlay）**:
永续交易页 TradingView K 线上叠加的账户态视觉层，五类：**持仓线**（开仓价 + 实时 PnL + 数量）、**强平线**、**挂单线**（每条 Open Order 一线）、**TP/SL 线**（reduceOnly trigger 挂单，专属标签区分）、**B/S 成交标记**（**按 `oid` 聚合 sub-fill**——一笔订单一个圆形 mark，size 求和、价 VWAP）。语义 = **Fill / Open Order / Position 三个读投影 → 图表展示投影 + 订单线交互入口**：映射与金融派生（PnL / Order Value / 格式化，全程 BigNumber）归本 context（`PerpsKlineWidget` composite），绘制归 `@sigla/widgets`（接中立 props / callback、零 HL 业务语义）。持仓线与强平线只读；挂单线 / TP-SL 线对齐官方 HL，支持拖动改单与点击撤单，但 mutation 回流必须经 perps 的 modify/cancel command，widgets 不提交交易。默认全显示、无显示开关。三类叠加层均先按当前 PerpMarket `coin` 过滤再投影。绘制机制分治（线 imperative / 标记 datafeed marks）、中立 props 契约与交互边界见 [ADR-0017](../../docs/adr/0017-perps-chart-overlays-readonly-projection.md) + [ADR-0039](../../docs/adr/0039-interactive-chart-order-lines.md)。
_Avoid_: 在 widget 内塞 HL 字段 / 订单构造语义或让 widget 自取 fills、在组件里裸算 PnL / Order Value 绕过 BigNumber、把 B/S 标记做成 execution shape 箭头（达不到 HL 圆形可点同款）、让持仓线 / 强平线可拖动、绕过 perps command 直接从 widget 改单 / 撤单、给叠加层加显示/隐藏开关（YAGNI）

**图表订单线交互（Interactive Chart Order Line）**:
挂单线 / TP-SL 线的交易回流能力：用户拖动线改变该订单的有效价格（普通单为 limit price，触发单为 trigger price），TradingView adapter 只上报 `lineId` + raw canvas price `number`，perps 回调第一步转 BigNumber；释放鼠标后先按 `PerpMarket` / `HyperliquidPriceFormat` 规整成 HL 合法价格，规整后等于原有效价格则 no-op，不发 modify；普通 Limit 拖线不判断是否会立刻吃单，marketable limit 与 ALO/post-only 拒绝交给 HL / 原 TIF 语义处理，通过校验后立即提交；TP/SL 触发单先弹独立确认框，确认后才提交 modify，取消则回滚权威订单价，且不复用下单「免确认」偏好；触发单还必须使用释放鼠标那一刻的 perps runtime 最新 mark price 快照做 trigger-vs-mark 校验，若新 trigger price 已经会立即触发则前端拦截、回滚原线价并 toast，不发 modify；拖动过程中不实时报错。点击 Close 时，TP/SL 线先弹确认、确认后提交 cancel，普通 Limit 线保持直接撤单；cancel callback 只上报 `lineId`。触发单拖线只改 trigger price；Stop Limit / Take Profit Limit 的 limit price、size、reduceOnly、grouping、TIF 等其它字段保持原值；Position TP/SL 整仓订单的图上 qty 可展示当前仓位 size，但 modify 写回必须保留 HL 原订单 `size=0`，不能把展示回填量写成固定数量。pending modify/cancel 时该线不可再次编辑或取消，modify 失败必须回滚到 HL 读投影的原价并 toast，cancel 失败 toast；回滚主路径是 perps 下一轮 `orderLines` props 仍传原价，widgets 重新 `setPrice(original)`，widgets 不保存旧价作交易状态，imperative reset 只能作视觉兜底。`editable` / `cancellable` 由 perps 根据 `isModifyInflight(oid)`、pending cancel、TradingSigner gate 等状态派生后传给 widgets，widgets 只同步到 TradingView adapter，不拥有 pending 状态机。它属于 Open Order 的交互入口，不是新的订单类型；价格格式化、trigger/limit 语义、TradingSigner gate 与 modify/cancel mutation 全归 perps。
_Avoid_: 把拖动后的 canvas price 当最终 HL 价格直接提交、让 widgets 传格式化价格字符串或知道 szDecimals、在 widgets 内维护 modify/cancel pending 状态、在 widgets 内保存旧价作为权威回滚源、跳过 `PerpMarket` 价格规整、规整后原价仍发 modify、普通 Limit 拖线时自行按盘口/mid 拦截 aggressiveness、普通 Limit 拖线也弹确认、TP/SL 拖线绕过确认直接提交、把整仓 TP/SL 的展示 qty 写回成固定 size、用拖动开始时的旧 mark 校验、拖动过程中实时弹错误、触发价已会立即触发仍送签名/发 exchange、让 widgets 理解 Stop/TP/SL 规则、拖 TP/SL 线时顺手改 limit price / size / reduceOnly / grouping、把持仓 PnL 线/强平线纳入可拖动范围、点击取消后再弹确认、复用下单确认开关、改单/撤单 pending 时允许重复操作、失败后停留在本地假价格

**OrderSession（唯一聚合）**:
本 context 唯一的真聚合——「用户提交下单」到「HL 经 WS 确认」之间的乐观本地状态一致性边界：cloid 索引 + nonce 单调 + in-flight 订单 / pending cancel 乐观态 + 断线 reconcile(openOrders 快照 diff 本地 cloid index)。这是前端**真正拥有不变量**的唯一地方。`Cloid` VO / `CloidGenerator` 端口 / `createCryptoCloidGenerator` / reconcile **接线** `wireOpenOrdersReconcile` 均自 `@sigla/shared-kernel` 引入（context-neutral 机制下沉 kernel，ADR-0031）；OrderSession 只拥有 reconcile **不变量逻辑**（`session.reconcile(Set<Cloid>)`）。
_Avoid_: 把 Position / PerpMarket 也当聚合根、cloid/nonce 一致性散落到各 hook、reconcile **不变量逻辑**写进 transport 或 kernel(那是连接级 / 机制级;reconcile 不变量是领域级,只接线 `wireOpenOrdersReconcile` 是机制)、在 OrderSession 内重定义 `Cloid`/`CloidGenerator`(已下沉 kernel)

**提交受理（Submit Ack）vs 成交（Fill）**:
两个**不同时刻、不同传输**的事件,下单反馈语言必须分清。**提交受理** = `/exchange` HTTP 响应回的单笔 status（`filled` / `resting` / `error` / `waitingFor*`）——「HL 撮合引擎是否接受了这笔订单」的权威即时 ack,**下单 loading toast 反映的就是它**（提交起转、ack 落地,见 [ADR-0032](../../docs/adr/0032-order-submit-feedback-toast-http-bound.md)）。**成交** = WS `userFills` 推送的实际撮合（[[成交历史读投影（Fill）]]），是限价 / TWAP 受理之后才陆续发生的事,**与 toast 无关**,由各 stream 独立驱动持仓/挂单刷新。关键陷阱:`resting`（限价单已挂出）是「受理成功」**不是**「已成交」;市价 IOC 零成交回的是 `error`（典型「could not immediately match」)**不是** `filled` totalSz=0。OrderSession 守的「提交→WS 确认」乐观态一致性是第三件事（断线 reconcile 用),与这条术语区分的 ack/fill 都不是同一层。
_Avoid_: 让 loading toast 等 WS 成交才结束、把 `resting` 当「已成交」文案、把 IOC 零成当 `filled` 处理、把「提交受理」与「成交通知」混成一条 toast、在 application 分类器里写文案字符串（应出 `{tone,code,params}` 描述符,串留 UI `messageFor`）、给 toast copy 上「带插值的 Lingui tagged template」（React Compiler 会 bail,见 ADR-0032;toast 面统一裸中文,描述符已 i18n-ready）

**下单提交反馈（Order Submission Feedback）**:
一次下单类写提交的结果 = account 发布的[[交易写回执]]信封 `TradingWriteReceipt<OrderFeedbackCode>`（`PerpsOrderReceipt`：`status` 四态 · `tone` · `code` · `params` · `effect?`），由**内核**跑完提交并分类、壳只 `present(receipt)`（ADR-0187）。编排在 `application/order/submit/orderReceipt.ts`：离线预检（runtime 注入 `isOnline`，离线不调 writer → `notSent`）→ 写口未就绪 → `notSent` → 提交路径抛错经 `classifyL1ActionFailure` 归类（preDispatch → `notSent` / rejected → `rejected` / ambiguous → `unknown`）→ 回包交唯一分类器 `classifyOrderReceipt`（`orderFeedback.ts`：chase 已启动 → 提交终态 open/close/reverse × filled/partial/resting、twap/scale/trigger、partial/unknown → HL 拒单）。授权类拒单识别归 account `classifyAuthorizationReject`（builder 撤销 → `builder.unapproved` + `refreshAuthorization`；本次签名 agent 失效 → `agent.invalid` + `invalidateAgent`），签名者地址由 writer `signerAddress()` 随提交结果报出、壳不传。票据 `submit()`、固定命令（平仓 / 反手 / 快捷单）与单仓平仓票（含 Chase 启动）全部返回这张回执，壳注入的提交执行适配器已删（ADR-0311）；壳的 loading 读 `submissionPhase`，文案 `Record<code, …>` 穷尽（漏一项编译错误），effect 经 account `useTradingWriteEffectRunner` 执行。壳测试要截获命令 vars 走 `@sigla/perps/testing` 的 `PerpsOrderSubmissionStubContext`。
_Avoid_: 壳调 `run()` 后自判 accepted / rejected / unknown、壳内重拼 blocked/chase/reduceOnly→intent 分支、壳内再判「拒单是否当前 agent 失效」或 `classifyReject(...).kind === "builderFeeNotApproved"`、壳传入签名 agent 地址、壳回读 `PlaceOrderVars` 推导文案（条件单类型已在 `params.tpsl/execution`）、把「未发出」与「被拒」混成一态

**提交结果未知（Ambiguous Submission Outcome）**:
下单请求已发出、但客户端因网络异常或超时没有收到 `/exchange` ack 的状态。它既不等于「提交受理」，也不等于 HL 明确返回的 `error`：订单可能已被接受，只是响应在传输途中丢失。新的手动提交会使用新的 cloid，不能把它当成原请求的幂等重试；在按原 cloid 查询订单状态或从权威读模型完成 reconcile 前，客户端不得引导用户盲目重试。
统一 application seam 是 `OrderSubmitter.submit(PlaceOrderVars)`：写前准备全部稳定身份、调用 writer 最多一次、按注入的有界 policy 调度恢复，最终只发布 `accepted`（含 partial）、`rejected` 或 `unknown`。壳不分辨 direct ack 与 recovered authority，也不拥有 cloid、轮询或重试策略。本词条 supersede 上文 TWAP/Scale 词条里直接调用 `PerpsExchangeRepository.submit*` 的旧写路径描述；当前基础设施 adapter 是 `PerpsOrderSubmissionWriter`。
_Avoid_: 把 transport error 直接标成 HL 拒单、网络超时后立即生成新 cloid 重下、用「未收到响应」推断「订单未提交」、把结果未知与可安全重试的明确拒单合并成同一种反馈

**分享卡（Position Share Card）**:
用户把某个持仓的战绩发到站外（推特等）的**发布物**。对标 HL 持仓表 PnL 单元格那个入口弹出的卡片。它**不是应用 UI 的一块**，而是一件离开本站后独立存在的图片：受众是站外读者、不是当前用户，故**恒定深色、恒定英文**——不吃主题切换、不吃 locale（见 [ADR-0099](../../docs/adr/0099-position-share-card-as-outbound-artifact.md)）。字段面刻意窄：币种 / 方向 × 杠杆 / ROE% / 入场价 / 标记价 / 品牌位，**不含 size、不含 $PnL、不含账户权益**——那些是资金体量，分享物不承载。围绕它的弹窗控件（按钮、输入框、提示）是普通应用 UI，照常吃主题与 i18n；**只有卡面本身是发布物**。
_Avoid_: 把卡面当成「持仓表的另一种渲染」（那会让它跟着主题/locale 变）、往卡面加 size / 名义价值 / 权益 / 保证金、给卡面接 referral 语义（本仓无 referral 系统，我们赚的是 builder fee）、给卡面做 overlay 贴纸格（无素材，空格子比没有更糟）

**卡面快照（Position Share Snapshot）**:
分享卡渲染所依据的**一次性冻结投影**——打开分享弹窗那一刻，从 `Position` + `PerpMarket` + `MarginService.viewForPosition` 的实时 view 上坍缩出的展示数据（方向判别式、杠杆、已格式化的 ROE / 入场价 / 标记价）。**冻结是它的定义性质**：弹窗开着期间 mark price 继续推送，但卡面数字不再跟随——用户存下来的图必须等于他看过的图，且「分享的是某一刻的战绩」本身就是快照语义。它**没有身份、不是 Entity**，是与 `pnlCellDisplay` 同构的纯展示选择器；ROE 一律取 `PositionMarginView.returnOnEquity`，**不新建计算**。
_Avoid_: 让卡面订阅实时 mark（用户改文案时数字乱跳）、为它新建 entity 或 calculator、在卡面组件里对 `Position` 裸算 ROE / 方向 / 名义价值、把冻结时刻当作可省略的实现细节

## 调试：数字不对类 bug 的现成反馈 loop

`diagnose` skill 的 Phase 1 是「先造一个快速、确定性、agent 可跑的 pass/fail 信号」。本 context 最高频的 bug 类——**「数字不对」= 我方解码 / calculator 对 HL 真值漂移**（szDecimals 截断、signed PnL 符号、mark/oracle 解码等）——这个 loop **已现成，不要从零再造**：

```bash
pnpm agent:inspect <COIN> [--user 0xADDR] [--mainnet|--testnet] [--pretty]
```

只读拉 HL `/info` 真值，喂进**真实的** `PerpsInfoRepository` + `domain/calculators/*`，把「我方算的 vs HL 自报的」并排 diff 成 JSON。判 bug 看 `.position.assertions`（已用 HL 自报 `positionValue` 反推 implied mark 隔离两次快照间价漂移）；`.informational` 的 `@liveMark` 项受价漂移放大、**仅供参考不可当 bug 信号**。`allMatch:false` = 真·解码/公式漂移，深查。

盘口 / 实时 ctx 解码（HTTP 够不到的 WS 路径）用流式姊妹篇：

```bash
pnpm agent:watch <COIN> [--secs N] [--mainnet|--testnet] [--pretty]
```

订阅 `activeAssetCtx` + HL 服务端 grouped `l2`，经**真实的** `PerpsSubscriptionRepository` / `HlBookSource` + `OrderBookProjection` 读模型出 `bestBid/spread/depth`，并做 markPx 的「WS 解码 vs HTTP 解码」交叉核对。**注意只测解码 ACL 层**，hook 级「切 coin 重置 state」类 bug 够不到（那是组件状态，需浏览器/CDP 版）。

落点 `scripts/{inspect,watch}.ts`，背景与生产化路径见 [`docs/spikes/agent-inspect/FINDINGS.md`](../../docs/spikes/agent-inspect/FINDINGS.md)。与「持仓行数值口径」词条互为印证：该词条定「哪些值重算 vs 采信 HL」，本工具机器化核对这条边界没破。
_Avoid_: 调数字不对 bug 时从 diagnose 的 10 个通用 loop 从零搭一个等价物、把 `@liveMark` 的快照漂移噪声当成解码 bug 去改 calculator
