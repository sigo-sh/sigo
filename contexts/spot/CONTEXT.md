# Spot Trading

现货交易 context(`@sigla/spot`)。与 [Perps](../perps/CONTEXT.md) 并列,自带独立市场实体,精度规则不复用 perps。见 [CONTEXT-MAP](../../CONTEXT-MAP.md)。

## 出口形态（`. ` 门发布形状，ADR-0129 决策 4 / ADR-0131）

`@sigla/spot` 的 `.` 门只发**细粒度 selector**（`useSpotBalanceList` / `useSpotAccountMargin` /
`useSpotLendingSupplies` / `useSpotTokenDirectory` / `useSpotUsdcValuation` / `useSpotMarkPx` 等），
**不发巨型对象**——「一个字段变整屏重渲」必须结构上不可能。余额/估值/行情按切片发，实体投影收在
`select` / feed store 派生层（`SpotAccountState` 一帧一次解码、`decodeOnce` 按快照身份缓存），
消费方拿到的是成品读模型，render 期零构造（`headless-render-derivation/*` ESLint 闸罩面）。

> glossary 待 grill/落地时扩充。以下为本次架构会话已确立的种子术语。

## Language

> **写路径**：本 context 的每个写按钮都折成一个 `TradingWriteAction`（成品动作）落在 `headless/actions/`；契约与折叠工厂归 account，词条见 [`contexts/account/CONTEXT.md` **TradingWriteAction（交易写动作）**](../account/CONTEXT.md)（ADR-0108）。


**SpotTokenMetadata（Core↔HyperEVM Supplier）**:
`spotMetaAndAssetCtxs.meta.tokens` 的 token-indexed published descriptor，发布 `name / index / tokenId / weiDecimals / evmContract.address / evm_extra_wei_decimals`，并把「HYPE + 零合约地址」明确投影为 HyperEVM native linked 特例。Funds Movement 消费这份 metadata 构造双侧 transfer asset；Spot 不执行资金移动，web 壳不自行推导 system address、EVM decimals 或 linked 状态。
_Avoid_: 只从 pair-level `SpotMarket` 猜 token metadata、把 HYPE 零地址当 unlinked、让 Funds/UI 重解码 HL spot meta wire

**SpotMarket**:
现货市场读投影 Entity,与 perps 的 `PerpMarket` 并列、**不复用**。承载 spot meta、token pair、`MAX_SPOT_DECIMALS = 8` 的精度规则。
字段：`name`（base token **L1 名**，**非唯一**——同一 token 可配多种 quote）、`baseDisplayName` / `quoteDisplayName`（[**Spot Token Display Name**](../../packages/shared-kernel/CONTEXT.md) 映射后的展示名，仓储按网络落成 DTO 字段）、`displayName`（`{base 显示名}/{quote 显示名}`，如 testnet `USDT/USDC`；**非唯一**，testnet 两个 `ENA/USDC`）、`tokenIdx`（base token 的 HL token index，唯一标识该 token）、`wsCoin`（HL WS/协议层 market identifier，如 `"@1035"`，唯一标识该 market，订阅 `activeSpotAssetCtx` / allMids 查价的真正 key）、`quote`（quote token 名，通常 `"USDC"`）、`assetIndex`（下单用）、`szDecimals`。token 级 metadata（`SpotTokenMetadata`）另按 token index 发布 `weiDecimals`（供余额展示）与 `displayName`（仓储按网络落成 DTO 字段）；只带 L1 名字符串的 wire 字段（ledger `feeToken`、借贷利息 `token`）经 `SpotTokenDirectory.displayNameOf` 取显示名，spot fill `feeToken` 经 `SpotMarket.tokenDisplayName`；不得把下单 lot 精度 `szDecimals` 用作余额精度。
_Avoid_: 复用 `PerpMarket`、套 perps 的 `MAX_PERP_DECIMALS=6` 精度、把 spot 和 perps 市场塞进同一实体、用 `name` / `displayName` 当市场唯一 key（不唯一，须用 `wsCoin`）

**Spot 市场定位串（Spot Market Locator）**:
交易 URL 的 spot coin 段，也是 active spot store 里存的值（`useActiveSpotCoin`）。规范形镜像官方 UI：显示名 pair（`USDT/USDC`、mainnet `HYPE/USDT`）；同一显示名 pair 对应多个市场时 base token index 最大者拿显示名（官方实测 testnet `ENA/USDC` → `@1357`、`BTC/USDC` → UNIT `@1054`），其余落 `wsCoin`（`@1269` / `@50`），保证每个市场可达。`resolveSpotMarketLocator` 依序认 ① 显示名 pair ② `@NNN` ③ L1 名 pair（Sigla 旧链接兼容入口），返回市场 + 规范形 + 是否已规范；语法非法（≥3 段、`..`）或查无市场 → `null`。reconciler 把非规范形以 replace 改写成规范形（壳 URL 随之 replace），查无则回落 `HYPE/USDC`。反向 `spotMarketLocator(market, markets)`。纯函数、React-free，按 markets 数组引用缓存索引（[ADR-0167](../../docs/adr/0167-spot-url-mirrors-official-display-name-contract.md)）。
_Avoid_: 把定位串当身份（比对「是不是同一市场」用 `wsCoin`）、用 `displayName` 拼导航目标（撞车输家会被导到胜者）、在壳里自己拆 `BASE/QUOTE` 查市场

**Spot 计价币 facet（Quote facet）**:
选择器 Spot 子类（USDC / USDT0 / USDH…）的唯一数据源 = `SpotMarket.quote`：`universe[i].tokens[1]` 对应 token 的 `name`（仅 trim），经包根 `SpotMarket` / `useSpotMarkets` 发布；子类集合由 `@sigla/market-selector` 从数据派生（ADR-0142 §1）。子类键按原值（L1 名）透传进 Selector Facets，chip 文案经 Spot Token Display Name 映射（mainnet `USDT0` 键显示 `USDT`，ADR-0167）。
_Avoid_: 手抄计价币名单、从 `displayName` 反拆 quote；子类**键**用 L1 名（`USDT0`），chip **文案**走 shared-kernel 的 [**Spot Token Display Name**](../../packages/shared-kernel/CONTEXT.md)（`USDT`），别把显示名当键

**Spot Token Display Name（L1 名 vs 显示名）**:
spot token 的 **L1 名**（`spotMeta.tokens[].name`，`SpotMarket.name` / `quote` 承载）是协议身份；**显示名**由 shared-kernel 的 [**Spot Token Display Name**](../../packages/shared-kernel/CONTEXT.md) 按 `(network, tokenIndex, l1Name)` 解析（testnet `TZERO → USDT`、mainnet `USDT0 → USDT`），只进渲染与交易 URL（[ADR-0167](../../docs/adr/0167-spot-url-mirrors-official-display-name-contract.md)）。Stablecoin Swap 候选币显示名即由它派生。
_Avoid_: 用显示名当 key（收藏 / 计价币子类 / 下单 / 订阅）、在 spot 内另抄映射表、手写 token 展示别名

**Strict Market**:
HL 官方前端 [**Strict 模式**](../../packages/market-selector/CONTEXT.md)策展的 spot 市场（Strict 模式的 spot 一半；perp 一半见 [perps 的 **Strict 可见永续市场**](../perps/CONTEXT.md)，[ADR-0143](../../docs/adr/0143-strict-mode-mirrors-hl-official-curation.md)）。`SpotMarket.isStrict` 仅由当前网络的 base token `tokenId` 是否命中官方前端硬编码白名单决定；它是会随官方 bundle 更新漂移的前端策展名单，**不是链上属性**，也不等同于 token/pair 的 `isCanonical`。
名单刷新走 `pnpm hl:strict-spot-drift`：拉两网官方前端 bundle、按内容签名定位白名单、与仓库名单输出增删 diff（只报告不改文件，结构变化时报错退出 2）；按输出手改 `strictSpotTokenIds.ts` 并更新文件头 bundle 名与日期。
_Avoid_: 用成交额、`isCanonical`、名字唯一性等自造判据补 fallback；列出与官方不同的币比暂时缺功能更糟

**Spot Selector Entry（选择器 spot 条目）**:
spot 对 `@sigla/market-selector` Selector Entry 端口的实现（ADR-0179）：`{ facets, ticker, market, locator }`。facets 带计价币 facet（L1 名）、Strict Market、选择器上架 / All tab 隐藏、只认显示名的搜索词；`ticker` 是 markPx / 日变化 / 24h 成交额 / **自算**市值（markPx × circulatingSupply）；`locator` 是导航用的 Spot 市场定位串。`useSpotSelectorEntries(demand)` 另带计价币 chip 文案（L1 名 → 显示名）。`useSpotTokenSymbolByIndex(demand)` 给 perps 选择器 entry 注入 dex 抵押币符号（perps 不依赖 spot，壳转交）。
_Avoid_: 在壳里给 spot facets 赋值、把自算市值直接当展示值（展示前过 [[选择器现货市值]]）

**选择器现货市值（Displayed Spot Market Cap）**:
选择器 Market Cap 列的展示口径，domain calculator `displayedSpotMarketCap(base, computed, overrides)`：CoinGecko 覆盖值优先 → 官方隐藏名单（48 项，抄自官方 CoinSelector）不显示 → 自算值超过 `1e11` 不显示 → 自算值。覆盖表由 `useSpotMarketCapOverrides(enabled)` 经自家 BFF `/api/market/v1/spot-market-caps` 懒取，失败静默回落空表（纯装饰品）；键为 base L1 名大写。两壳同源；mobile 选择器无市值列。
_Avoid_: 客户端直连 CoinGecko、覆盖表取数失败时报错或拦表格、选择器之外的市值展示未经评估就套这条口径（另开票）

**选择器上架（Selector Listed）/ All tab 隐藏（Hidden From All Tab）**:
HL 官方前端 market selector 在 Strict 之外另有两条 spot 行过滤，两网同，`SpotMarket` 以谓词发布、[[Spot Selector Entry]] 透传给 [[Selector Facets]] 的 `isSelectorListed` / `isHiddenFromAllTab`。`isSelectorListed`：quote 为 `USDH`（大小写不敏感）的 pair 不上架——任何 tab、Favorites、搜索都不出现（USDH 是 HIP-4 outcome 的计价币，现网 outcome token pair 也全以它计价，一并剥离）；base L1 名（`SpotMarket.name`，非展示名）为 `XMR1` / `FXMR`（大小写不敏感）的 pair 同样不上架，与 USDH 规则 OR（官方 2026-10-09 `config-DgrJgRxr.js` 的 `["XMR1","FXMR"]`；仅 mainnet 有这两个 token，且都不在 Strict 白名单，故只在 Strict 关时可见）。`isHiddenFromAllTab`：base L1 名（`SpotMarket.name`）为 `PEPE` 的 pair 只在 All tab 隐藏（PEPE 无展示别名，L1 名即官方 symbol）。两条都是**纯展示过滤**：pair 照常是 spot universe 成员、可下单，交易路由 / 深链不看它们。官方判据来自前端 bundle（2026-10-08 testnet `config-B9nbF9py.js` 的 `["USDH"]` + `toUpperCase()` 比对、`series-CuPkvydk.js` 的 `tab === "all" && symbol === "PEPE"`；2026-09-24 两网同形），会随官方更新漂移，刷新时按这两段签名重新 grep。
**已知偏差**：官方对 outcome token pair 豁免 USDH 规则，再由「spot 行不收 outcome」把它们挡在 Spot / All 外；这里直接靠 USDH 规则剥离，依赖「outcome token 全以 USDH 计价」这一现网事实（2026-10-08 testnet `o1528`…`o1533` 皆 `/USDH`）。出现非 USDH 计价的 outcome token 时要补 outcome 判据。
_Avoid_: 在 `@sigla/market-selector` 或壳里认 `USDH` / `PEPE` / `XMR1` / `FXMR` 字面量；拿它们拦交易能力；并进 `isStrict`（与 Strict 开关无关）

**Spot 收藏（Spot Favorite）**:
现货市场收藏的稳定身份为 `SpotMarket.wsCoin`；`displayName` 只用于展示，不是持久化 key。Spot 与 Perp 收藏属于不同市场类别；本机收藏与用户收藏的归属分别按仓库级词汇表定义（ADR-0195）。
_Avoid_: 用 `displayName`/`name` 当收藏 key、Perp 与 Spot 共用收藏身份、在 spot context 接入 HTTP/D1

**Spot 价格格式规则**:
spot 精度 `MAX_SPOT_DECIMALS = 8`(对比 perps 的 6)。封装在 SpotMarket 的 format 方法内,UI 不绕开自裁。
_Avoid_: 为 spot 复用 perps 精度规则、UI 层手算小数位

**输入期闸（Input Admission）**:
定义与边界见 [`contexts/perps/CONTEXT.md` **输入期闸 / 精度轴 vs 范围轴 / 回填路径 / Quote 键入期闸**](../perps/CONTEXT.md)（ADR-0140）。spot 侧的历史状态是**没有这道闸**——非法价能打进框，靠失焦规整改写（`25.5678` → 买 `25.567` / 卖 `25.568`）。ADR-0140 决策 1 要求补齐，规则同形但精度走 spot 自己的 `MAX_SPOT_DECIMALS = 8`，**不复用 perps 的 `accepts*Input`**（它收 `PerpMarket`）。Size 输入框切 quote(计价币) 档时同样过闸，精度源与 perps 的「Quote 键入期闸」词条同一枚常量 `QUOTE_DISPLAY_DECIMALS`（`acceptsSpotOrderQuoteInput`，不收 `SpotMarket`）——同理是 UI 一致性选择非协议规则。
_Avoid_: 让 spot 的闸吃 perps 的策略函数、补完闸就删失焦量化（它仍罩回填路径）

**盘口分组（Order Book Aggregation）**:
HL 服务端按 `nSigFigs` 与可选 `mantissa` 描述的分组口径合并价格档位；用户看到的数值 step 是该口径在当前市场价格量级下的展示投影，不是市场的价格 tick。Sigla 的盘口分组与 HL 官方客户端保持完整语义一致：相同选项代表相同服务端分组口径与价格梯度，而非仅让下拉标签相同。
默认视图复用壳共享SDK socket上的增量 `l2`（每侧最多20档）；同coin切descriptor等旧退订ack。可识别坏链串行恢复，持续失败降到未分组full慢 `l2Book`，控件实际id同时变full且不写用户偏好；retry或重入恢复原descriptor。金融full输入仍用原 `l2Book:coin`，context保留entity解码与市场政策。见 [ADR-0098 Refinement](../../docs/adr/0098-hyperliquid-native-order-book-aggregation.md)。
_Avoid_: 把静态小数位上限叫 tick、把数值 step 当分组口径的稳定身份、在默认精度盘口上二次本地分桶后声称与 HL 一致、硬编码固定六档

**SpotBalance**:
用户持有的单个 spot 代币余额快照。主路径由 HL `spotState` **WS channel 推送**（~5s 一帧全量快照）→ `SpotAccountFeed`（per-address feed store，rAF 合帧 + retain/release，ADR-0129 决策 3）；HTTP `spotClearinghouseState` 轮询（60s）作兜底源，由同一个 feed 持有。帧到达即解码成 `SpotAccountState`，**一帧一次**——下游 selector 拿到的是成品读模型，render 期零构造。Balances 的 Total / Available 按 `balance.token` 关联 token metadata 的 `weiDecimals` 展示。
🔴 **口径以 `spotState` / `spotClearinghouseState` 为准**（SIGLA-702 实测，2026-09-14）：官方前端的 Total 与 `spotClearinghouseState.total` 逐字相同、Available 逐字等于 `total − hold`，而 WS `spotState` 与 `spotClearinghouseState` 亦逐字相同；HTTP `webData2.spotState` 则是孤例（`hold` 恒 `0.0`、多轮采样纹丝不动，疑似缓存冻结），**不作为任何读源**。WS `webData2` 已被 HL 下线（双网实测被拒），不要再订。
🔴 **PM 风险字段**（`portfolioMarginRatio` / `tokenToPortfolioBorrowRatio` / `tokenToAvailableAfterMaintenance`）同样以 `spotState` / `spotClearinghouseState` 为准（SIGLA-704 实测，2026-10-06，testnet `portfolioMargin` 账户 `0x7FEA…d824`）：WS `spotState` 连续 4 帧、HTTP `spotClearinghouseState` 均下发三字段且数值一致；HTTP `webData2.spotState` 对同一账户**三个都不下发**。非 PM 账户三源一致不下发前两个。官方文档未列这三字段（SpotState 只列 `balances`），只在 SDK schema 声明——形态变化靠实测发现。订阅勿传 `ignorePortfolioMargin: true`，它会关掉 PM 计算（连 `tokenToAvailableAfterMaintenance` 都不发）。
每帧都是全量快照，`SpotAccountState` **整份替换**：缺 PM 字段 = 该账户此刻没有 PM 数据，不沿用上一帧（否则切出 PM 后残留旧风险值）。
两条路写**同一份** feed state，HTTP 兜底只在 WS 流停摆（订阅被拒 / 静默超 30s）时才开；WS 接管后连**在途**的 HTTP 结果也直接丢弃——HTTP 响应可能比已到的 WS 帧更旧，落地即倒退。
写后回读走 `useRefreshSpotAccount(address)` / `useRefreshSpotAccounts()`（**不再有** `["spot","balances"]` 这个 query key 可 invalidate）；WS 在推帧时它**故意不打 HTTP**——WS 本来就 ~5s 一帧。
零余额 dust（WS 下发用户历史持有过的全部 token，testnet 实测 21 条里 18 条是 `total=0 hold=0`）在 `SpotAccountState` 就剔除，与官方 Balances 只列非零行一致；按 token index 反查（`balanceOf` / `availableBalance` / `usdcToken` / 到账确认）仍走含 dust 的完整集合——余额为 0 不等于没有这个 token。
字段：`coin`（token **L1 名**，协议身份——`spotSend` / 按名特判 USDC 用它）、`displayName`（Spot Token Display Name，`SpotAccountState` 按网络派生，testnet `TZERO` → `USDT`；**只进渲染**，余额表资产名 / 数量单位 / 按名排序都用它）、`token`（token index，唯一标识 token，USDC Value 查价时的真正 key）、`total`（毛余额）、`hold`（挂单占用量）、`entryNtl`（入场名义本金 USDC，用于 PNL 计算）。
USDC Value 查价路径：`balance.token` → `SpotTokenDirectory.usdcMarketFor(token)`（拓扑索引，O(1)）→ `spotAssetCtxs` 当帧 `markPx`。拓扑反查一律走索引，**不得**在调用点 `markets.find(...)`——余额列表按行调就是 O(余额 × 市场)。
余额读的 `.` 门按切片发（ADR-0129 决策 4）：`useSpotBalanceList` / `useSpotAccountMargin` / `useSpotLendingSupplies` / `useHyperEvmGasBalance`（三态版 `useHyperEvmGasBalanceState`：未就绪 / 读不到 / 就绪，从未持有 HYPE 按 0 就绪）/ `useSpotTokenDirectory` / `useSpotUsdcValuation` / `useSpotMarkPx` / `useRefreshSpotAccount(s)`。**不发巨型对象**——「一个字段变整屏重渲」必须结构上不可能。
_Avoid_: 把 SpotBalance 放 perps context；把计算派生（available/pnl/usdcValue）放 UI 层裸算；用 `balance.coin`（name）查价（不唯一）；用固定 6 位或 `szDecimals` 格式化余额

**available（可用余额）**:
`total − hold` 的账面未占用余额；保留不足一个 lot、当前不可交易的 dust。`hold` = 已下未成交 spot 挂单占用的 token 数量。
_Avoid_: 把 `total` 当可用余额直接展示、把 available 当成已经按 lot 量化的最大可卖数量

**Spot USDC 估值（SpotUsdcMarketIndex / SpotUsdcValuation）**:
「一个 token 折多少 USDC」的唯一发布口，替代旧的扁平市场数组 `SpotValuationMarket`（ADR-0129 决策 1）。索引由**拓扑**（spot meta 快照）建、随快照身份缓存，不含任何价格；估值器是 `(索引, 价格帧)` 的薄包装，构造 O(1)，`markFor(token)` 走 O(1) 查表 + **至多一跳** quote 换算（直报价优先），缺价不伪造。消费方（portfolio）只拿 `markFor` / `usdcQuotedToken`，拿不到市场数组。
_Avoid_: 把拓扑与价格揉进同一个每帧重建的数组、在消费侧按市场整份重扫、为缺价的 token 兜一个 0 或 1、做两跳以上的图搜索换算

**Spot Earn Summary（账户借贷汇总）**:
`borrowLendUserState` 与 `allBorrowLendReserveStates` 的账户级只读投影。按 numeric token index 关联，
`total supplied / borrowed = Σ(value × oraclePx)`，金融算术全程 BigNumber；非零头寸缺 reserve、价格
或数字非法时对应汇总保持 unknown，不做部分求和。`healthFactor` 仅在总借款大于零且上游 ratio
合法时发布为百分比，封顶 1000%；零借款、null 或非法 ratio 均为不适用/unknown。
_Avoid_: UI 直接拼 DTO 估值、用 token 文案关联、把 null health factor 显示为 0、为 health factor 自造颜色阈值

> 迁移说明：Borrow/Lend 的 command、逐 token 账户读模型与 Repay ownership 已归 `@sigla/lending`；本节对应的 Spot summary 仅保留给既有 Portfolio adapter，新增 reserve/APY/LTV/supply 读能力不得继续进入 Spot。Earn 页与 Trade Repay 直接消费 Lending Published Language。

**Available to Sell（最大可卖数量）**:
当前最多可提交卖出的 token 数量，等于将可用余额按该 token 的 `szDecimals` 向下量化到合法 lot。下单面板的 Available、Max 与 100% 下单能力使用此口径。
_Avoid_: 四舍五入或向上取整可用余额、用账面 available 直接表示下单能力

**Available Buy Budget（可用购买预算）**:
当前可用于买入的 quote token 未占用余额。下单面板按 quote 展示精度向下显示保守下界；Max 仍以未舍入的原始余额推导合法的 base token 下单数量，不为对齐展示精度而闲置余额。
_Avoid_: 把 quote 预算误称为最大可买 base token 数量、先按展示精度截断 Max 的计算预算

**entryNtl（入场名义本金）**:
该 token 历史买入时的 USDC 成本合计（HL 维护）。USDC 本身的 `entryNtl` 恒为 `"0"`。
PNL = 当前 USDC Value − entryNtl；ROE% = PNL / entryNtl × 100%。
USDC 的 PNL 单元格留空（不适用），而非显示 0 或缺失态。
_Avoid_: 用 `entryNtl` 做 USDC 余额的 PNL 计算（分母为零）

**SpotShareSnapshot（现货战绩分享快照）**:
用户触发分享入口时，由 `SpotBalance`、对应 `SpotMarket` 与当刻 mark price 一次性坍缩出的 React-free 展示投影。只发布 token identity、`BASE/QUOTE`、`SPOT`、ROE、平均入场价、mark price 与正负 tone；数据不足时返回不可分享，不制造金融数值。弹窗只消费冻结快照，不订阅实时价格。
_Avoid_: 在 React 层重算平均入场价或 ROE、把实时实体传进弹窗、在卡面泄露数量、美元 PNL、余额或账户权益

**SpotTicker**:
单个 spot 市场实时行情读模型（边界归一化投影，parallel to perps `Ticker`）。来源：HL WS `activeSpotAssetCtx` channel（per-coin 订阅），由 `SpotAssetCtxFeed` 驱动。
与 perps `Ticker` 的差异：无 funding / openInterest / oraclePx（spot 无资金费）；增 `circulatingSupply` → 派生 `marketCap`。
`dailyChange` / `priceChange24h` 保留 Mark 口径；收藏条专用 `midDailyChange` 以 midPx vs prevDayPx 计算绝对差与比率。mid 缺失、非有限或 ≤ 0，或 prevDayPx 非有限或 ≤ 0 时保持 `null`，与 Mark 可用性独立。
`dailyChange` getter 返回 markPx 口径的 24h 涨跌 `{diff, ratio}`（prevDay ≤ 0 → null）；UI 只格式化，不裸算。
_Avoid_: 复用 perps `Ticker`；在 UI 层计算 diff / ratio / marketCap；用 `toFixed(N)` 硬编码价格精度（走 `SpotMarket.formatPriceFormatted`）

**MidsFeed（消费 shared-kernel）**:
行情层（ADR-0015 ②层）WS 驱动的 mid 价格 store，机制为 `@sigla/shared-kernel` 的共享 `MidsFeed` 类（ADR-0031「下沉机制不下沉状态」：perps/spot 各持一个实例，类零知识）。订阅 `allMids` WS channel，**忠实缓存全量 map**（含 perps 裸 coin 与 spot `@{index}` key，零 filter），rAF latest-wins 合帧。
USDC Value 查价时消费方用 `market.wsCoin`（如 `"@1035"`）按 key 精确取值 `feed.store.mids[market.wsCoin]`——全量 map 下混入的 perps key 自然不被取到，无需 filter；`balance.token → market.wsCoin` 的翻译在 React hook 层完成（`market` 来自 `SpotMarket[]` 元数据，60s 轮询）。
_Avoid_: 在 feed 写侧 filter `@` key（已移除——无功能目的，徒增机制，见 ADR-0031）；在 feed 内注入 token→wsCoin 映射；从 `spotMetaAndAssetCtxs` HTTP 响应取 midPx（已被 WS 替代）

**SpotAssetCtxFeed**:
行情层 per-coin WS store，驱动 `SpotTicker`。基于 shared-kernel 的 `CoinFeed<SpotAssetCtxState>` 实现，key = `wsCoin`（如 `"@1035"`），首个 `retain(wsCoin)` 开订 `activeSpotAssetCtx`，末个 release 退订并重置 state。
UI hook 接受 `SpotMarket` 而非裸 coin name：`useSpotTicker(market)` → `feed.retain(market.wsCoin)`。
_Avoid_: 用 coin name 当 key（同一 token 可有多个 market）；在组件内直接订阅 WS

**SpotTrade**:
单笔 spot 市场成交记录（由 `/info recentTrades` 历史快照与 HL WS `trades` channel 映射成同形读模型）。
字段：`px`（成交价，协议原始字符串）、`sz`（成交量，base token）、`side`（`"buy"` | `"sell"`，taker 方向）、`time`（ms 时间戳）、`tid`（50-bit trade ID）。单个 raw coin feed 内以 `time + tid` 标识成交；完整 HL 身份为 `time + coin + tid`。
由 `SpotTradesFeed` 并发读取历史快照并订阅 WS，按成交身份去重缓冲（最新在前，上限 50），同时在写侧派生 `lastPx` 与 `direction`（最新一笔相对上一笔的涨/跌/平，口径同 perps）；`useSpotRecentTrades(coin)` 暴露 `loading / failed / empty / ready` 状态与成交列表，`useSpotLastPriceChange(coin)` 暴露最新成交价 + 方向。格式化（price/size 精度）统一走 `SpotMarket` / `MarketConfig`。
_Avoid_: 在 UI 组件内直接解析协议字符串；把 SpotTrade 订阅逻辑放进 UI 组件

**Spot 下单草稿（Spot Order Draft）**:
spot 下单面板的可编辑表单视图模型（`useSpotOrderDraft`），与 perps 的下单草稿同型、各自独立一份 store。**数量口径与 perps 同规**：真值只有当前 basis 的手填量一个，百分比滑块是派生 selector 而非字段（ADR-0103；分母是 spot 侧的可卖量 / 可用预算，见 [[Available to Sell（最大可卖数量）]] 与 [[Available Buy Budget（可用购买预算）]]）。盘口档位回填的逐列语义同样适用（Price 列只回价格，Size / Total 列回价格 + 累计量）。
_Avoid_: 把百分比恢复成 draft 字段、让 spot 与 perps 的数量真值规则各走各的

**Spot 订单运行时（SpotOrderTicketRuntime）**:
`useSpotOrderTicket` 装配稳定 controller、即时 received 输入与展示成品；生命周期机制继承 kernel **Order Ticket Runtime**，本 context 只注入草稿 editor、裁决 resolver（含异步到达的确认费率）与受理语义（受理后清空输入、`writerNotReady` 恒不可用）。票据与行情 hook 收壳的 `demand: MarketDataDemand`：`data` 管订阅、`display` 管展示——sheet 盖满（半高 sheet 不算，ADR-0148）只冻结被动 selector / ticket 通知，订阅与已收到的数据保留，失焦 / 后台才释放；恢复时发布最新草稿与行情。`spotState` 余额、`openOrders` 账户流及在途动作继续由 refcounted 业务租约归约，最后一个实际使用者离开才退订。恢复只投影最新完整 snapshot；身份或市场 A→B→A 会创建新代次，旧 controller / 迟到事件不能写入新实例。普通订单按 cloid 走既有 unknown 查询，TWAP 无 cloid，结果不明时不自动重发。
_Avoid_: 隐藏时停账户同步、把隐藏等同撤单、回放隐藏期展示帧、给无 cloid TWAP 自动补发

**提交尝试（Submit Attempt）**:
用户对一张「可表达但不可提交」的现货草稿点了下单。尝试是 ticket 的逐侧状态（切订单类型 / 提交成功 / 换市场重置清零），不是壳的 UI 状态；它决定空必填类问题（`missingPrice` / `missingSize` / `missingTwapDuration`，以及落在空起止价上的 `invalidScaleRange`）是否亮出，并由 `run()` 返回本次尝试该聚焦的字段：按订单类型的必填视觉顺序（limit：价格 → 数量；scale：起始价 → 结束价 → 子单数 → Size Skew → 数量；chase 开了距离上限：距离 → 数量；twap：数量 → 时长）取第一个空框，否则主原因所在字段。按钮只在点了也毫无意义时 `unavailable`（`missingMid` 行情未到、`writerNotReady` 写口未装配），其余一律可尝试。口径见 ADR-0107 Addendum B。
_Avoid_: 壳自建必填 walk / blocker→焦点表、按 blocker 名单在壳里决定按钮置灰（mobile 曾有 `orderSubmitIntent`，已删）

**字段反馈（Field Feedback）**:
现货逐侧裁决发布的「字段 → 问题」映射与表单级反馈，已经过提交尝试门控；壳只把问题 code 译成文案（每壳一张穷举 `Record<SpotOrderTicketBlocker, MessageDescriptor>`）并挂到对应输入框。字段粒度与 perps 同：Scale 起止价分开。`writerNotReady` 不经元数据门控：裁决在草稿呈现之外把它覆写为主原因（置灰），不进反馈面，草稿自身反馈照旧。
_Avoid_: 壳读 blocker 集合（`hasBlocker`）、壳自定 blocker 优先级

**下单提交回执（Spot Order Receipt）**:
一次现货下单提交的结果 = account 发布的交易写回执信封 `TradingWriteReceipt<SpotOrderFeedbackCode>` + HL 拒单原文 `errors`（`SpotOrderReceipt`），由**内核**跑完提交并分类、壳只 `present(receipt)`（ADR-0187）。编排在 `application/order/submitSpotTicket.ts` 的 `createSpotTicketExecutor`：离线预检（runtime 注入 `isOnline`，离线不调写口 → `notSent`）→ 写口未就绪（repo / runner 缺席）→ `notSent` → 提交路径抛错经 `classifyL1ActionFailure` 归类（preDispatch → `notSent` / rejected → `rejected` / ambiguous → `unknown`）→ 仓储回包与 chase 起跑交唯一分类器 `classifySpotOrderReceipt`（`spotOrderFeedback.ts`）。Scale / TWAP 回包带 `requestSent: false` 即「确定没发出」→ `notSent`。授权类拒单识别归 account `classifyAuthorizationReject`（builder 撤销 → `spot.builderUnapproved` + `refreshAuthorization`；本次签名 agent 失效 → `spot.agentInvalid` + `invalidateAgent`），签名者由 `SpotExchangeRepository.signerAddress()` 报出、壳不传。票据受理收尾读同一个 `status`；`submit(side)` 对不可提交草稿回 `spot.blocked`（`notSent`）。壳的 loading 读 `submissionPhase`，文案 / 触觉 `Record<code, …>` 穷尽，effect 经 account `useTradingWriteEffectRunner` 执行。壳测试摆写口桩走 `@sigla/spot/testing` 的 `createSpotTicketExecutor`。
_Avoid_: 壳调 `run()` 后自判 accepted / rejected / unknown（`"results" in` / `"chaseId" in`）、壳 catch 提交异常自定状态、壳内识别 builder 拒单、把「未发出」与「被拒」混成一态、Chase 起跑报「结果未知」

**Spot 下单 footer 值状态**:
现货 footer 每格发布 `value | notApplicable | unknown`（ADR-0107 Addendum B4，规则唯一实现 `spotOrderFooter.ts`）：`Order Value` 算不出 ⇒ `unknown`；预估滑点只对市价单适用（其余 `notApplicable`），按 ticket 订阅的**不分组** full-precision l2Book 吃档估算，盘口 / mid / 数量缺失或可见深度不足 ⇒ `unknown`。现货无杠杆、不清算 ⇒ 无 `Margin Required` 与强平价（缺席不是留空，ADR-0117）。确认页读逐侧裁决的 `confirmation`（覆盖全部 kind 的 view model：按 kind 的价格行、生效 TIF、逐腿舍回后的真实总量、费率档与预估费用），`run()` 结果携带本次尝试冻结的同一份载荷。
_Avoid_: 壳 hook 自读盘口算滑点、用盘口视图的 grouping 档位估滑点、壳按 vars 重建确认页

**SpotOrderSession**:
spot context 的唯一下单聚合，持有 `SpotMarket`、`TradingSigner`、`SpotExchangeRepository`。负责构造并提交 HL spot 订单，维护在途订单（inflight）的 cloid→状态映射。nonce 单调性由注入的 `TradingSigner` 保证，不在 session 内自维护。
_Avoid_: 在 session 内自维护 nonce；在 UI 层直接调 ExchangeRepository

**Spot Scale**:
把一个总量按等距价格区间与线性 Size Skew 展开为多笔 spot limit child orders。价格逐腿走 `SpotMarket` 的 8-decimal/5-significant-figures 规则，数量逐腿按 `szDecimals` 向下量化，每腿名义值不得低于 $10；确认后所有 children 以一次 HL `order` action 批量提交，每腿使用唯一 cloid，并按响应索引分别保留 accepted/rejected/unknown 结果。
_Avoid_: UI 自算 ladder、复用 perps 价格精度、逐腿发多个 `/exchange`、把传输失败误报成 reject、只保留 aggregate success 丢失原始 reject reason

**Spot TWAP**:
把一个总量在设定时长内按 HL 服务端调度逐子单市价执行。时长 = 天 / 时 / 分三格（默认 `""/""/"30"`），合法区间 [5m, 7d]（`m ∈ [5, 10080]`，与官方同一 Running Time），解析 / 合法性 / 子单调度估算（每 30s 一个子单、子单数 = ⌊总秒 ÷ 30⌋ + 1、每子单量 = `min(总量, max(总量 ÷ 子单数, 10 ÷ mid))`——**不是**裸均分，且是客户端 estimate 不是协议值）一律消费 kernel **TWAP Running Time** 与 `computeTwapSchedule`，本 context 不另写计算器。焦点离开整个三格组时 `carryTwapRunningTime` intent 经 kernel `carryTwapRunningTimeDraft` 进位成规范形（`99m`→`1h 39m`，与 perps 同口径、对齐官方），组内切焦原样保留。提交走 HL `twapOrder`，但**不经** SDK `client.twapOrder`（其 schema 把 `m` 夹在 1440）：自组 action 经 kernel 共享直发出口 `createL1ActionDispatcher` 签名直发 `/exchange`，失败按 kernel `classifyL1ActionFailure` 分流（[ADR-0154](../../docs/adr/0154-twap-running-time-is-kernel-protocol-fact-and-shared-l1-action-outlet.md)）。**Advanced Settings**（与 perps 同形，官方 spot TWAP 同有）：勾选后 Buy = Trigger + Max、Sell = Trigger + Min，草稿四字段 `twapAdvancedEnabled` / `twapTriggerPrice` / `twapMaxPrice` / `twapMinPrice`；按 side 坍缩单槽、trigger 方向（above）、dead-on-arrival 判定与 `details` 编码全部消费 kernel **TWAP Advanced**（`resolveTwapAdvanced` / `encodeTwapDetails`），spot 只注入 `market` 的 tick 能力与参考价 = **mid**（spot 无 mark；HL 实际用哪个价判触发见 `docs/spikes/hl-twap-trigger/FINDINGS.md`）。取消勾选 / 切离 TWAP / 提交成功清空隐藏值。提交时 trigger 与价格边界至少有一槽才发 `details:{t:{p,a}|null,s:string|null}`（顶层，位于 `twap` 之后），都空不发。blocker：`invalidTwapTrigger`（落 `twapTriggerPrice`）/ `invalidTwapPriceBound`（按 side 落 `twapMaxPrice` / `twapMinPrice`），都是非空非法输入，立刻反馈。wire：asset = `10000 + assetIndex`、`r` 恒 false（现货无仓位语义）、无 builder（协议层无该字段）、**无 cloid**——生命周期由权威 `twapId` 表示，终止走 `twapCancel`（同一 asset identity + `twapId`）。TWAP 的三个读 channel（`twapStates` / `userTwapHistory` / `userTwapSliceFills`）都是用户级含全品类，spot 侧在 infra 按 `classifyMarket(coin)` 只留现货母单，市场显示名按 `SpotMarket.wsCoin` 反查。
_Avoid_: 套用 perp market identity（裸 assetIndex / perp coin 反查）、传输态不明时自动重发（无 cloid 去重，会真开出第二条 TWAP）、把子单成交的全 0 `hash` 当普通交易哈希、UI 自算子单调度、在本 context 另写一份时长 / 调度计算器（协议事实归 kernel，ADR-0154 决策 1）

**Stablecoin Swap（稳定币互换）**:
Portfolio「Swap Stablecoins」背后的一笔现货 IOC 单：用户只选 Sell / Buy 两个稳定币与卖出数量，本 context 落到具体现货盘与方向。候选币 = 每网白名单（`NetworkConfig.getStablecoinSwapTokenIndices`，token index，同 HL 官方写死的候选表），显示名 = spotMeta L1 名经 **Spot Token Display Name** 派生（TZERO / USDT0 → USDT）；**配对 / 方向 / stable 谓词全由 spotMeta 推导**（`StablecoinSwapRoutes`）：只认两币之间的**直接盘**，sell 是 base 即卖、是 quote 即买；Buy 候选排除 Sell 本身；白名单币缺直接盘即消失。stable pair = base 也是 quote asset（作任一盘的 quote），HL taker 费 ×0.2（[fees](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/fees)）。下单 = `FrontendMarket`（IOC 语义、历史标 `Market`）+ 保护限价 `mid × (1 ± 1%)` 经 `roundToValidTick` 规整、builder 同其他现货单（只在卖 base 侧收、不打折）；参考价 = `midPx ?? markPx`。「You receive approx.」按参考价、不扣费；Estimated Fee = 到手 × 本单适用费率，单位都是 Buy 币；最小价值 10（quote 币计）。结果按 `totalSz` 与下单量比判**部分成交**（HL 回执仍是 `filled`），零成交（`could not immediately match`）= 滑点 >1%。与 funds 的 USDT→USDC 充值兑换（LI.FI，SIGLA-879）是两回事。契约见 SIGLA-1010 spike。
_Avoid_: 从 spotMeta 动态推导候选币（quote asset ≠ 美元稳定币）、经第三币间接路由、按回执 `filled` 认定全成、给 builder 部分套 stable 折扣、UI 自算到手 / 手续费、与 Deposit 的 USDT Swap 合并

**Portfolio Margin Repay（PM 卖币还款）**（ADR-0165 Addendum A4）:
Portfolio Margin 账户的 Repay：PM 下手动 `borrowLend` 关闭，还款 = 一笔 `FrontendMarket` 现货单把「卖出资产」换成债务 token（官方 bundle `r3`）。债务 = Spot 余额行带 `borrowed` 且 > 0（此时 `total` 为负）；卖出候选 = Spot `total > 0` 且与债务 token 有**直接盘**的资产（卖出资产是 base ⇒ 卖 base，债务是 base ⇒ 买 base），按 Available Balance × USDC mark 降序。Available Balance = `total − hold`，PM 下有 `supplied` 时放大到 `max(·, min(borrowed × debtOracle / sellOracle × 1.02, supplied))`。滑块拉满（未手输）乘 `1 + 本单费率 + Max Slippage` 向上取整，否则乘 1 向下截断；quote 侧 < 10 或卖出量 > 可用额禁用。本单费率 = HL taker × stable 折扣 + 卖侧 builder（Sigla 偏离，官方无 builder）。结果分类与 Stablecoin Swap 同一套（按 `totalSz` 判部分成交）。
_Avoid_: 走 `borrowLend` repay、经第三币间接路由、按 Spot available 而非 `Q8` 判可卖量、100% 不加缓冲（成交后残债）

**Spot 追价单（Spot Chase）**（[ADR-0103](../../docs/adr/0103-chase-order-client-resident-trading-process.md)）:
与 perps 共用 `@sigla/shared-kernel` 的 Chase 调度、定价、cloid 与会话状态机，但运行时实例、BBO、`SpotOrderSession`、writer 和撤单 adapter 均留在 spot context。市场 key 使用 `SpotMarket.wsCoin`，价格严格使用 spot `MAX_DECIMALS=8` 规则，数量使用 base token 的 `szDecimals`；不得套用 `PerpMarket`。web 壳将 spot/perps 会话合并到同一 Chase 页签，并对两者实施全局最多 5 个活跃会话的守卫。Spot Chase 的距离单位使用独立 surface 偏好，干净状态默认 `%`，不继承 perps 下单或 Chase Close 的选择；距离合法性属于草稿本身，不依赖钱包 write capability。**窄屏仍提供 Chase 入口属对官方的刻意偏离**——与 perps 共用同一 Chase 页签与下单入口，裁决与理由见 perps `CONTEXT.md`「追价单（Chase Order）」词条（SIGLA-1321）。
_Avoid_: spot 依赖 perps 内部 Chase 实现、复制第二份循环、用 base name 代替 wsCoin、给 spot 套 perps 价格精度、按市场类型各放 5 个、跨 surface 共用距离偏好、让距离校验依赖钱包就绪、为对齐官方窄屏去掉 Chase 入口 / 页签
