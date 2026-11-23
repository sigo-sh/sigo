# Shared Kernel

跨 context 真正通用的基座(`@sigla/shared-kernel`)：协议 · 传输 · 数值 · 网络。人人可依赖,不归任何业务 context。只有交易面消费的机制（下单票 / chase / TWAP / 滑点）归 [`@sigla/trading-kernel`](../trading-kernel/)，准入由 `arch:kernel-admission` 机检；本包不导出可变单例实例，网络、交易过期与第一方 API origin 经 runtime-registry 的 `platformRuntimeSlot` 注入（ADR-0113、ADR-0323）。见 [CONTEXT-MAP](../../CONTEXT-MAP.md)。

**平台运行时的取法**（ADR-0323 §3）：本包只出类 / 工厂（`NetworkConfig`、`createTransactionExpiry`、`ApiConfig`），实例归壳——`apps/{web,mobile}/src/boot/platformRuntime.ts` 各建唯一一份（web 网络持久化在 `localStorage`，mobile 由构建期 `EXPO_PUBLIC_HL_NETWORK` 定）。壳内非 React 代码直接 import 该壳模块；context `headless/` 读 `usePlatformRuntime()`；`infrastructure/` / `application/` 构造注入；测试用 `/testing` 门的 `createTestPlatformRuntime()`；Worker 显式 `new NetworkConfig(...)`。`numberFormatConfig` 例外地留作模块级环境态（显示偏好），但写口只在壳 boot。三道 ESLint 闸守住这些边界：`numberFormatConfig.set` 只在 `apps/*/src/boot/**`、Worker 可达面不 import `@sigla/runtime-registry`、本包禁 `export const X = new …` / `create…()`（白名单逐条理由见 `tooling/eslint-rules/platform-runtime-gates.mjs`）。

## Language

**HL SDK（`@nktkas/hyperliquid`）**:
本前端唯一允许的 HL 协议客户端库；提供 `InfoClient`（读 `/info`）、`ExchangeClient`（写 `/exchange` + 自动 EIP-712 签名）、`SubscriptionClient`（WS）。based.one、Hyperdash 等主流 builder 均采用。**禁止**直接手写 `fetch('https://api.hyperliquid.xyz/...')` 或在业务代码里拼 EIP-712 typed data。封装基座(hl-acl)位于本包,各 context 的 infrastructure ACL 在其上做领域整形。
_Avoid_: HL 官方 hyperliquid-python-sdk（错语言）、自研 HTTP client、axios 直调 `/exchange`、手工 EIP-712 签名

**L1 Action 直发出口（`createL1ActionDispatcher`）**:
SDK 未覆盖（`trailingStop`）或被 SDK schema 挡住（`twapOrder` 的 `m` 被 0.33.1 夹在 1440，HL 受理到 10080）的 L1 action 的唯一写通道：调用方按协议键序组好 action → SDK 公开低阶 `signL1Action` 签名 → SDK `HttpTransport` POST `/exchange`，返回未解析的响应 body。nonce 每次 dispatch 取一次；不注入 builder（builder 是 action 内容）；`vaultAddress` / `expiresAfter` 缺省不带、显式传入时同进签名与 body；签名失败抛 `L1ActionError("preDispatch")`。失败三分 `preDispatch` / `rejected` / `ambiguous` 由 `classifyL1ActionFailure` 唯一裁定（perps 下单 writer 同用），`twapOrder` 响应由 `parseTwapOrderResponse` 解析为 `twapId`。各 context 把三分类映射到本 context 的结果类型。用户：perps `twapOrder` / `trailingStop`、spot `twapOrder`。见 [ADR-0154](../../docs/adr/0154-twap-running-time-is-kernel-protocol-fact-and-shared-l1-action-outlet.md)。
_Avoid_: context 内各自复制 `signL1Action` + `/exchange` 通道、为绕 schema 升级 SDK、出口里重排 / canonicalize action 键序（键序即签名）、出口内自动重放（`ambiguous` 不得重发，nonce 冲突重放由调用方显式包 `retryNonceConflictOnce`）

**HL 下单回执解读（`interpretHlOrderStatus` / `readHlOrderStatuses`）**:
`/exchange` order action 逐腿 status 的协议解读单一实现：wire → 判别联合 `empty`（缺腿 / 假值）/ `resting{oid}` / `filled{oid,totalSz,avgPx}` / `error{message}` / `acknowledged{status, documented}`（无 oid 的字符串受理态，`documented` 标出是否为文档列出的 `success`/`waitingForFill`/`waitingForTrigger`）/ `malformed{raw}`；`readHlOrderStatuses` 从响应 body（含 SDK 把部分拒绝 bulk ack 包成 `ApiRequestError` 时的 `error.response`）读出逐腿数组。**零领域判断**：tag → 订单会话迁移 / 结果类型的映射是各交易 context repository 的 adapter（perps 下单 writer / perps 批量平仓与 TP/SL / spot / outcome 四个 adapter），三家对 `empty` 与未列出字符串的映射目前有分叉，统一属下单链路行为变更、需 testnet QA，不在本机制内裁决。归属判据同 [ADR-0031](../../docs/adr/0031-realtime-feed-mechanism-in-shared-kernel.md)「机制下沉、策略留 context」：回执形状是协议事实，不是 [ADR-0008](../../docs/adr/0008-shared-ws-transport-per-context-decode.md) 所指的 WS feed 领域整形。
_Avoid_: context 内再写 `typeof status === "string"` / `"resting" in status` 的回执分支、在本机制里决定 session 迁移或 rejected/unknown 语义

**InfoClientRuntime（共享 `/info` 健康源）**:
`createInfoClientRuntime(network)` 发布既有 `InfoClient` 与同 endpoint 共享的 `InfoTransportHealthSource`；健康值只有 `healthy` / `rate-limited(retryAt)`，表达客户端仍有共享请求处于 429 退避或重试，不判断 HL 是否已恢复。请求收到 429 或继承共享背压窗口等待时登记，成功 / abort / 非 429 错误均释放自身登记，只有最后一个离开才回到 `healthy`；旧在途成功和 last-known-good 不清掉其他重试者的状态。取消后的真实背压窗口保留，后继请求等待时重新发布限流状态。既有 `createInfoClient(network)` 契约保持不变，各 context 不持有或复制 transport 健康状态。
_Avoid_: 壳从 Resource Timing 猜 `/info` 生命周期、把 health 当领域 readiness 或 HL 恢复判官、旧请求成功清掉其他重试者、为横幅新增探测/轮询、context 各自维护 rate-limit 状态

**HyperliquidTransport（共享 WS 传输）**:
每个部署壳 composition root 创建的唯一 WS 传输（与 SDK `SubscriptionClient` 组成 `HyperliquidRealtime`）：单连接、原始 channel 多路复用 + refcount + 断线自动重连/重订阅 + 连接健康。**零领域整形**,只暴露共享 channel 与 open-error seam。跨 context 原始流由它原样 fan-out,各 context 自解码。见 [ADR-0008](../../docs/adr/0008-shared-ws-transport-per-context-decode.md)。
_Avoid_: 每个 context 各开 WS 连接、在 transport 内做领域解码、把领域判断（如 mid 合法性）塞进 transport（channel 活性 / 配额是机制，归 transport，见下条）

**Feed 新鲜度（FeedFreshness：`fresh` / `stale` / `lost`）**:
每条 raw channel key 一份时钟，由 transport 维护：周期 channel 按 `hl-acl` 节奏表（协议事实）的 `staleAfterMs = ceil(2.4 × cadenceMs)` 判 `stale`，连接 `reconnecting` 亦 `stale`；连接 `offline`、channel 非瞬时失效或被订阅配额拒绝判 `lost`。别的 channel 的帧不能给它续命；复合读取各输入最差态（`combineFreshness`，如 perps 摘要 = `clearinghouseState` + `spotState`）。账户 feed（`defineAccountFeed`）流非 `fresh` 时到达的帧不构成接管信号：有兜底的快照帧让位 HTTP，`append` 增量照并不丢条。壳必须渲染 `stale` / `lost`，非 `fresh` 时 headless 不提供依赖它的下单预填。见 [ADR-0324](../../docs/adr/0324-realtime-feed-freshness-contract.md)。
_Avoid_: 按地址 / 按页面合并多 channel 的健康 tick、同一 channel 各 feed 各定阈值、失效只 `console.warn`、stale 时拦提交（HL 是权威源）

**HL 盘口分组深 Module（Order Book Aggregation）**:
`HlBookGrouping` 是 `full` 或合法 `nSigFigs/mantissa` 组合的稳定协议 VO；canonical descriptor ID 承担 state/storage/transport identity，数值 step 仅由 best bid 与市场最大价格小数位通过 BigNumber 投影。`createHlOrderBookRegistry` 以 market identity 复用同一份 `createHlOrderBook`，并把 consumer refcount、稳定空态、最后离场退订藏在一个 Interface 后；每个 context 各持一份 registry 状态，只注入完整市场政策与 L2 decode adapter，壳只拿中立 options。
默认视图复用壳共享SDK socket上的增量 `l2`（每侧最多20档）；同coin切descriptor等旧退订ack。可识别坏链串行恢复，持续失败降到未分组full慢 `l2Book`，控件实际id同时变full且不写用户偏好；retry或重入恢复原descriptor。金融full输入仍用原 `l2Book:coin`，context保留entity解码与市场政策。见 [ADR-0098 Refinement](../../docs/adr/0098-hyperliquid-native-order-book-aggregation.md)。
_Avoid_: 用 numeric step 当订阅 key、在 UI 生成候选、`mantissa=1` 原样发 wire、本地二次价格分桶、把 grouping 与 snapshot 拆成两个 public hook

**盘口累计投影（OrderBookProjection）**:
`projectOrderBook` 把平台中立的 `{ px, sz }` 档位投影为从最优价累计的 base / quote、VWAP、双侧共享 `maxTotal`、深度与买卖比；perps 与 spot 通过各自 `.` 门复用同一 BigNumber 口径。权威 mid 由各 context 的真实 BBO 读模型提供，不从可视分组档回退。
_Avoid_: context 各复制一份累计公式、把 `totalQuote` 写成 `price × cumulative size`、从 grouped book 猜 mid

**ChannelSpec / bindChannels（WS 读 channel 的 decode seam）**:
一个 WS 读 channel = 纯数据 `ChannelSpec { key, open, decode }`。`decode(raw, args) => Out | undefined` 是**纯函数**（`undefined` = 该帧不属本订阅，过滤掉），脱离 transport 可直接单测——收编各 `SubscriptionRepository` 此前逐字重复的 `transport.shared(key, open, handler)` + cast/过滤/映射仪式。`bindChannels(transport, client)` 返回 `subscribe(spec, args, cb)` 绑定器；repo 构造时绑一次，方法内 `this.channel(spec, args, cb)` 分派。消费方无关：Out 可喂给 CoinFeed / React Query / MidsFeed。跨帧合并多源的复合订阅（如 perps `subscribeAccountSummary`）非单 channel decode，保留手写。
_Avoid_: 在 repo 方法里手写 `transport.shared` + 内联 cast/过滤（decode 逃逸出测试面）、把复合多源合并硬塞进单 `ChannelSpec`

**defineCoinFeed（per-coin 行情 feed 装配）**:
`{ initial, subscribe, mode: "latest" | "append", reduce }` → `CoinFeed<S>`，内化 `createRaf* + off(); raf.cancel()` 的合帧/退订仪式。`latest`=快照语义（l2Book/assetCtx，reduce 单帧→state）；`append`=追加流（trades，reduce(prev, 批)→state 保序不丢条）。`retain(key, { display })` 把底层业务需求与展示需求分开：任一业务使用者仍在时 `receivedFor` 继续接收/归约，最后一个展示使用者离开则取消展示合帧；恢复展示只发布最新完整快照，不回放隐藏期帧。`createDisplaySubscription` 对任意完整 snapshot source 提供同样的冻结/恢复消费边界。
_Avoid_: 逐 feed 手写 `new CoinFeed({ open: raf + subscribe + teardown })`（teardown 配对重复、易漏 `raf.cancel()`）

**Money / BigNumber 金融算术 + quote 展示门**:
`money/` 同时是两件事:**入口守卫**(ACL parse)与 **quote 金额展示门**([ADR-0132](../../docs/adr/0132-quote-display-four-intent-gates-zero-optional-params-rounding-guard.md) 决策 6)。
① 入口守卫:金额 / 价格 / 数量 / 保证金 / PnL / 手续费的 `+ - * /` 全程 BigNumber 的不变量本体,含 `safeBN` 三守卫(NaN / 零除 / 空串)。0–1 小数比率(feeRate / marginRate / fundingRate 等)不豁免,也走 BigNumber。⚠️ **非 value object**——域层(entities/calculators/application)用 BigNumber 是 intended substrate 非泄漏,**勿据「money 只有 safeBN」误判成该建全量 Money VO**;真 VO(锁 USDC quote 维度)+ branded Price/Size 量类型仍 defer(未满足的重启条件=单位混用 bug),见 [ADR-0132](../../docs/adr/0132-quote-display-four-intent-gates-zero-optional-params-rounding-guard.md)「被否决的方案」(该决策已推翻此前的 Money VO defer 结论)。
② quote 展示门(ADR-0132):按**意图**分四门 + 二正交装饰,全部**零可选参数**——`formatOfficialQuote`(HALF_UP,镜像权威值,与官方前端逐位一致) / `formatCapacityQuote`(FLOOR,容量上限) / `formatWireQuote`(FLOOR,协议量化:仅真进 wire 或会被回填提交的值;px×sz 派生的下单预览 Order Value / Margin Required 归镜像门,ADR-0132 Addendum) / `formatInputQuote`(FLOOR,输入回填,**不带千分位**),装饰 `withThousands`(按数字格式偏好补分组 + 小数点,见下「数字格式门面」) / `withQuoteSign`(带号,PnL)。前三门内建千分位。🔑 三个 FLOOR 门共享不变量:**凡会被用户提交回去的展示值,方向都不能向上**;只有镜像门纯只读对账,才取 HALF_UP(方向系 spike 实测,见 `docs/spikes/hl-display-rounding/FINDINGS.md`)。门固定 2dp 且**不产出币名**(quote 币不恒是 USDC,币名按市场读);`formatPrice` / `formatSize` / tick / szDecimals 族是领域不变量,留各 context entity 不上浮(ADR-0102)。
③ 无量纲值出口(ADR-0132 决策 5):`formatPercent(value, decimals)`——百分比 / ROE / 资金费率 / 杠杆 / 权重走它,方向恒 `ROUND_HALF_UP`(不参与提交,不吃「方向不能向上」那条不变量),`decimals` **必填**(位数随场景真在变且选错不产生金钱偏差,故显式传是正确形态,不是「可选参数藏语义决策」的复发)。入参是**已经是百分数的值**,持有比率的 callsite 自己 `.times(100)`;返回裸串(不带 `%` / 不带千分位),单位由 callsite 定、分组套 `withThousands`。它是 `quote-format-gate` 闸的出口之一——禁手搓舍位却不给出口,迁移永远到不了零命中。
_Avoid_: `Number(price) * Number(size)`、`.toNumber()` 后再算、函数签名收 `number` 中转金融值、`BigNumber("abc")` 漏 NaN 守卫、手搓 `toFixed(2)` / 裸 `BigNumber.ROUND_*` 做 quote 金额舍位(`quote-format-gate` 会咬,存量冻在 `tooling/eslint-rules/quote-format-gate.baseline.json`)、给门加 `roundingMode` / options / intent 字面量参数(可选参数正是 ADR-0132 裁掉的病灶)、拿 `formatPercent` 当金额门用

**日期时间展示格式化（formatDateTime / formatDate / formatChartDate）**:
仓内日期时间格式化的单一门面（SIGLA-656）：`formatDateTime(ms, locale)` 出「日期到日 + 时间到秒」，`formatDate(ms, locale)` 出中长度纯日期，`formatChartDate(ms, locale, { withTime })` 出短月日、按需带时分（SIGLA-1201）。三个出口恒 **locale 感知 + 公历 + 24 小时制 + 设备本地时区**，按 `locale@时区 + 字段档` 缓存 formatter 实例（短档与既有日期/秒档不共用字段集）（`Intl.DateTimeFormat` 构造时固化时区）。🔴 公历与时制**钉进 locale 串**（`th-TH-u-ca-gregory-hc-h23`）而非走 `calendar` 选项：iOS Hermes 对 `calendar: "gregory"` 静默失效（th-TH 渲佛历 2569），Node/V8 两种写法都对 ⇒ 单测只断言输出抓不到，故单测同时锚构造入参串。
_Avoid_: 各 context / 壳自建 `new Intl.DateTimeFormat`、手拼 `DD/MM/YYYY - HH:MM:SS` 固定档、用 `{ calendar: "gregory" }` 选项压历法、formatter 缓存键不带时区

**CSV 序列化（toCsv）**:
`toCsv(header, rows)` 是两壳通用的 RFC 4180 纯字符串序列化，调用方传原始值（导出物是数据不是展示串）；落地（浏览器下载 / 原生分享）归各壳。
_Avoid_: 各 context / 壳自写 CSV 转义、把 `toCsv` 放回 web-only 的 uikit

**数字格式门面（Number Format：numberFormatConfig / withThousands）**:
数字展示分隔符的单一门面（[ADR-0168](../../docs/adr/0168-number-format-is-a-user-preference-behind-one-kernel-facade.md)，SIGLA-1038）。千分位与小数点是**用户偏好**（官方 Number Formatting 四档 `1,234.56` / `1.234,56` / `1234,56` / `1 234,56`，默认首档），与语言解耦；偏好真值在 `@sigla/trade-settings`，经 `startNumberFormatBridge()` 注入 `numberFormatConfig`（kernel 只持有当前档）。展示出口恒为 `withThousands(canonical)`——入参是 `.` 小数点、无分组的 canonical 串，输出是终态展示串、**不得再 parse 回数值**（输入框编辑态 / `formatInputQuote` 回填仍是 canonical）。`numberSeparators()` 给只吃分隔符的第三方 API（TradingView `numeric_formatting`）；`relocalizeIntlNumber(formatted, locale)` 只用于必须保住语言后缀的 Intl compact 量。callsite **零分隔符参数**。
_Avoid_: 门面外 `.toFormat(...)` / `new Intl.NumberFormat`（`quote-format-gate/no-raw-number-grouping` 会咬）、按语言取分隔符、反解展示串回填输入框、callsite 传分隔符

**NetworkConfig**:
chainId / endpoint / builder 地址常量的单一源头。
_Avoid_: 在业务 context 里写死 endpoint / builder 地址、散落多份网络配置

**Unit Treasury Addresses**:
`hyperUnitTreasuryAddresses(network)` 发布 mainnet / testnet 各九条 Unit HyperCore treasury / extraTreasury 协议地址，沿用 Funds 已核对的官方 `chainInfo` 列表。Funds 的 recent recipients 与 Leaderboard 的系统账户排除共用；relay 地址与用户 operation references 仍由 Funds 自持。
_Avoid_: 两个 context 各复制一份 Unit 地址、把 Funds 的 relay / 用户 operations 编排上浮到 kernel

**Spot Token Display Name（spot token 显示名）**:
HL spot token 有两个名字：**L1 名**（`spotMeta.tokens[].name`，如 `TZERO` / `USDT0`）是协议身份；**显示名**（如 `USDT`）是官方前端硬编码映射表给的展示名，也是官方交易 URL 用的名字（[ADR-0167](../../docs/adr/0167-spot-url-mirrors-official-display-name-contract.md)）。`spotTokenDisplayName(network, tokenIndex, l1Name)` 是唯一解析入口：`(network, tokenIndex)` 命中表且 L1 名属于该显示名的来源组（表里映射到同一显示名的全部 l1Name；官方表自己在组内抄互换过，testnet `1474` / `1397` ENA）→ 显示名，否则原样返回 L1 名（index 漂移时不误改名）。表按网络各一份，逐条镜像官方 bundle 的 `Fh` 表，文件头注明 bundle 名与取证日期；刷新走 `pnpm hl:spot-display-name-drift`（只报告增删，结构变化退出 2）。
_Avoid_: 用显示名当 key / 下单 / 签名 / 订阅 / 持久化参数（同一显示名可对应多个 token，如 testnet 两个 `ENA`）、在 context 或壳里另抄一份映射或手写 `label`、只按 index 不校验 L1 名

**市场类型（Market Kind）**:
单个市场属于哪类：`"perp"` / `"spot"` / `"outcome"`，HIP-3 归 `"perp"`（[ADR-0025](../../docs/adr/0025-classify-market-in-shared-kernel-app-dispatch.md)）。值是单数，描述「这一个市场」；全仓凡判别市场类型的联合都是 `MarketKind` 本身或由它派生。
_Avoid_: 用 `"perps"` 当市场类型值、各处手写字面量联合；与**产品线**（Perps / Spot 这类 tab、汇总视图、context 名）混用同一类型

**交易定位串（Trade Locator）**:
指向一个市场的外部字符串：web `/trade/<splat>`、mobile `sigla://market/<coin>` 的 coin 段、通知载荷里的 coin。按纯语法同步分成某个**市场类型**的定位串，不查任何市场数据；它是否真指向一个活市场、规范形是什么，由该类型的 owning context 解析（[ADR-0180](../../docs/adr/0180-trade-locator-syntax-in-kernel-canonicalization-per-context.md)）。`classifyTradeLocator` 是唯一分类入口；带 `-USD` / `-USDC` 计价后缀的单段 coin（`BTC-USD`、`xyz:GOLD-USD`）归 perp，不当 OutcomeSlug。
_Avoid_: 把定位串当市场身份（身份仍是各 context 的 coin / `wsCoin` / slug）、在壳里自拼 coin 语法判断

**LocalKeySetStore**:
平台中立的设备本地字符串集合机制，只提供去重增删、toggle 与可注入 storage 的持久化；不认识账号、市场、network 或远端同步。Perp/Spot context 各自拥有 key 语义，web/mobile 壳负责按 network 给平台 storage 分桶。
_Avoid_: 在本机制里加入用户身份、同步队列、服务端快照或业务 key 语义

**HL Portfolio Max Drawdown**:
`calculateMaxDrawdownPct(accountValueHistory, pnlHistory, startTime?)` 为 Portfolio / Vaults 共用的 running-peak 公式，全程 BigNumber；个人 Vault 可按入场时间跳过早期 PnL，仍使用原 PnL 下标对齐 account value。两参数历史契约与 zero / invalid / negative 分母行为保持。
_Avoid_: 两 context 复制回撤公式、按账户价值本身的涨跌算交易回撤、按时间戳重新配对序列


**ULID / 幂等命令（`newUlid` / `isUlid` / `IdempotentCommand` / `withOperationId`）**:
仓内新业务 ID 的唯一实现（SIGLA-1931；决策 SIGLA-1926 约定 4 与 9）。`newUlid(): Ulid` 出 26 字符 Crockford base32 大写 ULID（前 10 位 = 48-bit Unix 毫秒，后 16 位 = 80-bit 随机），随机源只用 `globalThis.crypto.getRandomValues`，Workers / Node / RN 三端同一份、零第三方依赖；**进程内单调**——同毫秒随机段 +1、时钟回拨沿用上次时间戳，输出恒严格递增，`ORDER BY id` 即创建序。`Ulid` 是品牌类型（`string & { __brand: "Ulid" }`），裸 string 只能经 `isUlid(value)` 守卫收窄（严格形：26 位大写、首位 ≤ 7，不认小写）。幂等命令：`IdempotentCommand = { operationId: Ulid }`，发起方用 `withOperationId(cmd)` 一次盖戳（类型层拒掉对已带 `operationId` 的命令二次盖戳），重试原样重发；服务端按聚合建唯一索引拒重 + 重放返回首次回执，那部分归各 Worker 聚合。`.` 门与 `/server` 门都发。**既有 UUID 列不迁**（USER_DB `user_id` 已是稳定外部标识、Apple `appAccountToken` 要求 UUID），它们继续用平台 `crypto.randomUUID()`。
_Avoid_: 直接 import `ulid` / `ulidx` / `uuid` / `nanoid`（lint error `no-direct-id-lib`，罩 `apps/*` / `contexts/*` / `packages/*`，含测试；只有本包白名单，红绿环 `pnpm arch:id-lib-fixtures`）、拿 `Date.now()` + 随机数自拼可排序 ID、给已盖戳的命令再盖一次 `operationId`、把 `operation_id` 的拒重 / 回执存储上浮进 kernel、在 DB 层用 `lower()` 比较 ULID

**Worker 协议入口（`@sigla/shared-kernel/server`）**：
按需导出 `NetworkConfig`、HL Info / realtime 工厂及地址工具，供通知投递服务复用同一协议基座，不经过客户端根 barrel。只包含机制，不包含通知归一化或金融读模型（ADR-0174）。
_Avoid_: Worker 深入包内路径、直接导入客户端 store、在 kernel 内解码通知领域。
