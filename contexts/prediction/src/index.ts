// @sigla/prediction — Prediction (Polymarket) context。Published Language 见 ./CONTEXT.md。
// Sigla 首个非-HL 集成：判官 = docs.polymarket.com（非 HL 文档）。架构见 ADR-0065。
//
// 出口纪律（ADR-0049）：**`.` 默认门 = 平台中立 headless Published Language**——只发布
// domain entity / calculator / 投影 / 类型 + `headless/` hook，**传递闭包零 web UI 栈**
// （@sigla/uikit / @sigla/widgets / react-dom / lucide）。web JSX View 在 apps/web/src/pages/prediction，
// 两壳只消费本门。headless-purity 探针强制本门纯净。
// index = 真实消费面：只导出存在外部消费方的符号；包内互用走相对路径，不走本文件。

// —— domain entities（读模型归一化投影，ADR-0009）——
export type { OutcomeToken } from "./domain/entities/OutcomeToken";
export type { OutcomeTokenFields } from "./domain/entities/OutcomeToken";
export type { PredictionMarket } from "./domain/entities/PredictionMarket";
export type { PredictionMarketFields } from "./domain/entities/PredictionMarket";
export type { PredictionEvent } from "./domain/entities/PredictionEvent";
export type {
  PredictionEventFields,
  PredictionEventKind,
  PredictionEventTeam,
} from "./domain/entities/PredictionEvent";

export type { PricePoint } from "./domain/entities/PricePoint";
/**
 * ⚠️ 标的资产价格点——**与 `PricePoint` 是两个量**（那个是隐含概率 ∈ 0..1、来自 Polymarket 盘口；
 * 这个是标的价格、来自 Chainlink）。混用不报错、只画错线（ADR-0065 Addendum 9 / D9）。
 */
export type { UnderlyingPricePoint } from "./domain/entities/UnderlyingPricePoint";

// —— domain calculators（只读赔率派生，全程 BigNumber）——

export type { PriceObservationInput } from "./domain/calculators";

// —— domain 投影（视图模型；按 kind 判别联合）——
// 卡片视图类型是壳的组件 props；投影本身（projectPredictionCard）已被 projectTrendingView
// 吸收，收为 context 内部——壳只消费页面级投影，不再逐个 event 投卡片。
export type {
  PredictionCardView,
  HeadlineCardView,
  BinaryPredictionCardView,
  MultiPredictionCardView,
  MultiOutcomeRow,
} from "./domain/calculators/market/predictionCard";
/** 通用网格卡片列表投影（updown/game/binary/multi 联合，保序过滤 unsupported；所有浏览面共用，票 03/05/07）。 */

export type {
  UpDownPredictionCardView,
  GamePredictionCardView,
  GameOutcome,
  GameDrawOutcome,
  GameSpreadSide,
  GameTotalSide,
} from "./domain/calculators/market/predictionCard";
export { type TrendingLayers } from "./domain/calculators/browse/trendingView";
/**
 * Hot topics 榜（ADR-0086）——壳只消费**结果类型**：派生本身由服务端随 `/api/prediction/v1/trending` 一起
 * 算完（D6），壳侧不再调 `projectHotTopics`。label / 图标 / 火苗 / 名次是壳的展示策展（ADR-0049）。
 */
export type { HotTopic, HotTopicDestination } from "./domain/calculators/browse/hotTopics";
/** 落点的稳定键（`<面>` 或 `<面>/<档>`）——壳拿它当 React key / testid 段。 */

// 派生本身出门只为 **e2e 夹具**：确定性层的 `/api/prediction/v1/trending` 替身照镜真 BFF 一样跑内核真投影
// **并用同一个线格式收口点**，否则夹具会自带一套「假的排序 / 假的成员判据 / 假的线格式」，e2e 就再也
// 测不出这三条写错（同 `projectSurface` 先例）。
// 候选目录同时是**壳侧 label parity 闸**的输入（每个候选 slug 必须有展示文案，ADR-0086 D2——那条闸只能
// 长在壳里：label 字典吃 Lingui，服务端读不到）。

export type {
  EventDetailView,
  EventDetailKind,
  UpDownDetailView,
  PredictionDetailView,
  DetailOutcomeRow,
  DetailOutcomeSide,
  DetailOutcomeTier,
} from "./domain/calculators/market/eventDetail";
/**
 * 三档的稳定 key —— **行卡三列与详情三组同一套档**：壳两处照它取同一份档名词表（档名是 Lingui 文案，
 * 只有壳拼得出来，见 `DetailOutcomeTier`）。
 */
export type { GameOddsTier } from "./domain/calculators/game/gameOdds";
// 评论流归属（ADR-0088 D2）——只出类型：它是两个详情投影的字段类型，壳读 `view.commentStream`。
// `commentStreamOf` 本身**不出门**（投影内部已经调过；壳再调一次就等于两处口径）。
export type { CommentStreamRef } from "./domain/value-objects/commentStream";
// —— 评论读模型（ADR-0088 / 票 11）——
// entity 出 class（壳按 `content` / `displayName` 两个判别式分支渲染）；**最终展示串不出门**——
// 截地址是格式化、`Anon` 是 Lingui 文案，两者都归壳。
export type { PredictionComment } from "./domain/entities/PredictionComment";
export type {
  PredictionCommentFields,
  CommentContent,
  CommentMedia,
  CommentPosition,
} from "./domain/entities/PredictionComment";
export type { CommentAuthor, CommentAuthorFields } from "./domain/entities/CommentAuthor";
/**
 * 展示名判别式是 comments 与 holders **共用**的上游 profile 语义（ADR-0065 A-20.3）——
 * 壳按四档分支排版，最终展示串（截地址 / `Anon` 文案）仍归壳。
 */
export type { ProfileDisplayName } from "./domain/value-objects/profileDisplayName";
/** 扁平 → 回复串：派生落 domain，组件里不许裸算（PRD R-C5）。 */

export type { CommentThread } from "./domain/calculators/market/commentThreads";
/**
 * 持仓徽章两投影（entity × event 两个输入 ⇒ 算不成 entity 自身的派生）。壳只渲 top 1（PRD R3），
 * 但裁剪是**展示**决定，domain 照给降序数组 ≤8。
 */

export type { HolderBadge } from "./application/holderBadges";

export type {
  OutcomeTokenIndex,
  OutcomeTokenMeta,
} from "./domain/calculators/market/outcomeTokenIndex";
// —— Top Holders 面（ADR-0065 A-20）——
/**
 * 榜单的锚：`(view, activeRow)` → 一个 market + 恒 2 列。
 * 🔴 **签名里 kind 这根轴不能消失**——对称表（`Record<PredictionDetailView["kind"], …>`）是
 * 「新增详情视图忘了接持仓榜」的编译期闸，把入参归一成 `{conditionId, sides}` 会把它整个删掉。
 */

export type { HoldersColumnsRef } from "./domain/calculators/market/holdersColumns";
/**
 * 榜单该按 live 还是 settled 口径渲（注解 / 赢家 ✓ / 空列文案）。
 * 🔴 **入参恒 `MarketLifecycleInput`**：本面的「结束」判据只认 Gamma `closed`，与侧栏结束卡那条
 * 窗口事实判据**刻意不统一**（见 `holdersSettlement` 的注释——签名本身就是那道护栏）。
 */

export type { HoldersSettlement } from "./domain/calculators/market/holdersSettlement";
/**
 * 持仓榜读模型 + 两个行数常量。**列组装 `projectHolderColumns` 不出门**——`useTopHolders` 内部已经调过，
 * 壳再调一次就是第二处口径（同 `commentStreamOf` 的既有纪律）。
 *
 * `HOLDER_FETCH_LIMIT`（一发拉多少）与 `HOLDER_ROWS_COLLAPSED`（折叠态每列印多少）**是两个数**
 * （ADR-0065 A-20.6 推翻原「同一个常量」）：壳的**渲染**只吃后者，两个都别在壳里另写一个字面量；
 * 两者的大小关系由域层单测当闸。
 */

export type { HolderColumn, PredictionHolder } from "./domain/entities/PredictionHolder";
/** 持仓榜取数（浏览器直连 data-api；无 WS、无轮询——上游没有 holders 主题）。 */
export { useTopHolders } from "./headless/hooks/detail/useTopHolders";
export type { UseTopHoldersResult } from "./headless/hooks/detail/useTopHolders";
// —— event-scoped Activity 首屏（ADR-0090；与账户级 PredictionActivity 完全分离）——
/** 公开 all-participant 成交行；transactionHash 只标识 transaction group，不是 row id。 */
export type { PredictionEventTrade } from "./domain/entities/PredictionEventTrade";
export type {
  PredictionEventTradeAction,
  PredictionEventTradeFields,
  PredictionEventTradeSide,
} from "./domain/entities/PredictionEventTrade";
/** 仅供当前列表 React key；不是协议 row id，不得用于对账。 */

/** 当前 event 的 RTDS buffer + REST transaction-group 对账；断线 gap recovery 归 #73。 */
export { useEventTrades } from "./headless/hooks/detail/useEventTrades";
export type {
  EventTradeFeedStatus,
  UseEventTradesInput,
  UseEventTradesResult,
} from "./headless/hooks/detail/useEventTrades";
/**
 * 两个旋钮的枚举（→ 上游 `order`/`ascending`/`holders_only` 的映射在 infrastructure）。
 * 值一起出门：壳的排序菜单 / 受众双档要照它渲，档位清单只能有一份（壳自己抄一遍就会漂）。
 */

export type { CommentSort, CommentAudience } from "./domain/value-objects/commentQuery";
/**
 * 评论取数 + WS 增量合并（票 13）。**`CommentTransport` 本身不出门**——它的订阅纪律（每流一条 socket、
 * 30s 心跳、重连重订）全由本 hook 内化，壳直接碰 transport 就会绕开缓冲区那套去重与顶插规则。
 */
export { useComments } from "./headless/hooks/detail/useComments";
export type { UseCommentsInput, UseCommentsResult } from "./headless/hooks/detail/useComments";

export type { EventCategoryKey } from "./domain/calculators/browse/eventCategory";

export type { PredictionSearchResultView } from "./domain/calculators/browse/predictionSearch";

export type {
  PredictionSearchSort,
  PredictionSearchStatus,
} from "./domain/value-objects/predictionSearchQuery";
export { usePredictionSearch } from "./headless/hooks/browse/usePredictionSearch";
export type { UsePredictionSearchOptions } from "./headless/hooks/browse/usePredictionSearch";

export type {
  MarketLifecycle,
  LifecycleSide,
  LifecycleWinner,
} from "./domain/calculators/market/marketLifecycle";

// —— Gamma ACL：线格式 event DTO → 领域 `PredictionEvent`（防腐层唯一入口）——
// 已被 BFF 读聚合脊柱与客户端 BFF fetchers 共用；**e2e 确定性层的夹具也必须走它**——
// 夹具若自行拼领域对象、或自己实现一份分桶谓词，mock 就成了「按我们的想象」而非按真 ACL 表现，
// 上游语义漂移时整条测试链没有一层会红（同 `isLiveGame` 公开给 e2e 的理由，见下）。

export type { GammaEventDto } from "./infrastructure/gamma/map/gammaDto";

// —— crypto bespoke surface 投影 + facet 分类学（BFF 03 与客户端 hook 05 共用；ADR-A/PRD D2）——
// 分类学 = 平台中立 Gamma 知识（哪个 slug 属哪个 facet 维），**非**壳的展示清单（labels/icons 归壳）。

export type {
  CryptoSurfaceQuery,
  CryptoSurfaceProjection,
} from "./domain/calculators/browse/cryptoSurface";

export type {
  CryptoCadence,
  CryptoCoin,
  CryptoMarketType,
  CryptoBoard,
  CryptoFacetSlug,
} from "./domain/value-objects/cryptoTaxonomy";
export type {
  CryptoSurfaceEventDto,
  FetchCryptoSurfaceOptions,
} from "./infrastructure/gamma/fetch/fetchCryptoSurface";

// —— weather bespoke surface 投影（分类学分桶；BFF 与 e2e 夹具共用同一份谓词表，同 crypto 的分工）——

export type { WeatherSurfaceQuery } from "./domain/calculators/browse/weatherTaxonomy";
export type { WeatherSurfaceEventDto } from "./infrastructure/gamma/fetch/fetchWeatherSurface";

// —— 纯浏览 facet 面注册表 + 通用读聚合（tech/culture/+5 统一走这条；ADR-0077 D2；crypto/weather 仍各自 bespoke）——
// registry = 平台中立 domain 知识（哪些 tag 组成工作集 / 分桶），**非**壳展示清单（labels/icons 归壳）。

export type {
  SurfaceKey,
  SurfaceSpec,
} from "./domain/calculators/browse/predictionSurfaceRegistry";
// Live predicate facet（sports/esports 正在进行的比赛，ADR-0078 D2/D5）——谓词 + 档 slug，BFF/hook/e2e 共用。

export type {
  SurfaceEventDto,
  FetchSurfaceOptions,
} from "./infrastructure/gamma/fetch/fetchSurface";

// —— domain 概率图投影（多线序列 / 形态分派 / 轴 / hover 读数派生）——

export type {
  ProbabilitySeries,
  ProbabilityChartMode,
} from "./domain/calculators/market/probabilitySeries";

// —— headless hooks ——
// 两个 hook **同一个 queryKey**（= 同一份响应的两半，ADR-0086 D6）：Hot topics 不带来第二次取数。
export { useTrendingEvents, useTrendingHotTopics } from "./headless/hooks/browse/useTrendingEvents";
/**
 * crypto bespoke surface 读 hook **两条**（ADR-0084 D4 拆端点）：网格打 `/api/prediction/v1/crypto/events`、
 * 侧栏计数打 `/api/prediction/v1/crypto/counts`。**壳要各自消费、各自出骨架**——计数只随 `type` 变，切 facet
 * 时它命中缓存不重打（合成一个 hook 就白拆了）。
 */
export { useCryptoSurfaceEvents } from "./headless/hooks/browse/useCryptoSurfaceEvents";
export type { UseCryptoSurfaceEventsInput } from "./headless/hooks/browse/useCryptoSurfaceEvents";
export type { CryptoSurfaceEventsData } from "./infrastructure/api/fetchCryptoSurfaceEventsApi";
export { useCryptoSurfaceCounts } from "./headless/hooks/browse/useCryptoSurfaceCounts";
export type { UseCryptoSurfaceCountsInput } from "./headless/hooks/browse/useCryptoSurfaceCounts";
export type { CryptoSurfaceCountsData } from "./infrastructure/api/fetchCryptoSurfaceCountsApi";
/** weather bespoke surface 读 hook（打 BFF `/api/prediction/v1/weather/events` 全量端点；票 15）。 */
export { useWeatherSurface } from "./headless/hooks/browse/useWeatherSurface";
/**
 * 纯浏览 facet 面统一读 hook **两条**（ADR-0077 D2 + ADR-0084 D7/D8）：网格 + 侧栏计数各自一条。
 * **壳要各自消费、各自出骨架**——计数不随 facet 变，切 facet 时它命中缓存不重打（合成一个 hook 会把
 * 这份收益抹掉）。
 */
export { useSurfaceEvents } from "./headless/hooks/browse/useSurfaceEvents";
export type { UseSurfaceEventsInput } from "./headless/hooks/browse/useSurfaceEvents";
export { useSurfaceCounts } from "./headless/hooks/browse/useSurfaceCounts";
export type { SurfaceEventsData, SurfaceCountsData } from "./infrastructure/api/fetchSurfaceApi";
export { useLiveProbability } from "./headless/hooks/detail/useLiveProbability";
// 标的资产实时价（第二条 WS：RTDS Chainlink 行情）。symbol 由 `rtdsSymbolForTicker` 从 ticker 推出，
// 无行情资产传 null ⇒ 一条连接都不开（US 31 优雅退化）。
export { useUnderlyingPrice } from "./headless/hooks/detail/useUnderlyingPrice";

// updown 曲线的窗口推导 + 图轴域（🔴 窗口起点用 `endDate − cadence`，禁用 Gamma `startDate`）。

// Instance strip：兄弟 Window instance 的切片 + Live instance 派生
//（slug codec 的解析/编码原语只在服务端 / 包内用 ⇒ 不出 `.` 门——index = 真实消费面。
//  壳要的那一问「本页是不是 live 窗、不是的话去哪」由 `liveInstanceTargetSlug` 一次答完）。
export { type WindowInstance } from "./domain/value-objects/seriesWindows";
// Viewport origin 的那条位移规则（PRD D3）：壳只负责把上一次的原点递进来、把结果存回去，
// 三个分支一律不许在壳里重判——错位的表现是「行有时动有时不动」，最难复现的那类。
export {
  type StripViewportMovement,
  type StripViewportOrigin,
  type StripViewportOriginInput,
} from "./domain/calculators/browse/stripViewport";
export { useSeriesWindows } from "./headless/hooks/detail/useSeriesWindows";
// updown 窗口的服务端事实（Price to Beat + 四态判据，同一个响应给两样东西）。
export {
  type BeatCanaryVerdict,
  type BeatDirection,
  type CryptoWindow,
  type CryptoWindowPhase,
} from "./domain/entities/CryptoWindow";
// 🔴 variant 映射不规则（15m = `fifteen`）；上游对未知 variant 返 200 + 另一组数 ⇒ 白名单是金融正确性闸。

// ⚠️ 只在服务端调（上游零 CORS）——第一方 /api 代理内用，别引进壳；服务端走 `./server` 门（见上）。
export { type CryptoWindowDto } from "./infrastructure/crypto-window/fetchCryptoWindow";
export { useCryptoWindow } from "./headless/hooks/detail/useCryptoWindow";
export { useEventBySlug } from "./headless/hooks/detail/useEventBySlug";
export { usePriceHistory } from "./headless/hooks/detail/usePriceHistory";
// 批量版（多序列图的入场费——hook 不能在变长循环里调，N 条线要叠进同一个 SVG）。
// 走官方批量面 `POST /batch-prices-history`：4 条线 = 1 个请求，非 N 次并发。
export { usePriceHistories } from "./headless/hooks/detail/usePriceHistories";
export type {
  PriceHistoriesResult,
  PriceHistorySeries,
} from "./headless/hooks/detail/usePriceHistories";
// 🔴 `priceHistoryRangeForWindow` = 「已过去的窗按区间取、否则看最近 1 小时」这条取数规则的唯一实现：
// `interval` 的终点恒是当下，旧窗用它一律返空历史（票 06 实测）。壳只给窗口两端与「窗口过了没」。
export {
  type PriceHistoryInterval,
  type PriceHistoryRange,
} from "./infrastructure/clob/priceHistoryQuery";
// —— headless 盘口（REST 首帧 + WS 增量；per-token 非 per-market）——
export { usePredictionOrderBook } from "./headless/hooks/trading/usePredictionOrderBook";
export type {
  PredictionOrderBookResult,
  UsePredictionOrderBookInput,
} from "./headless/hooks/trading/usePredictionOrderBook";
export type { BookStatus } from "./headless/runtime/predictionRuntime";
export { PredictionRuntimeProvider } from "./headless/runtime/PredictionRuntimeProvider";
export { createPredictionRuntime } from "./headless/runtime/createPredictionRuntime";
export type { PredictionRuntimeDeps } from "./headless/runtime/createPredictionRuntime";
export type { PredictionRuntime } from "./headless/runtime/predictionRuntime";
export { predictionRuntimeSlot } from "./headless/runtime/predictionRuntimeSlot";
/** 盘口 ladder 读模型 + 可视投影类型（派生皆 domain 出，壳只格式化）。 */
export type {
  PredictionOrderBookRow,
  PredictionOrderBookView,
} from "./domain/entities/PredictionOrderBook";

/** Prediction 下单票据的唯一成品写 interface；平台壳只负责 wallet adapter 与 presentation。 */
export { usePredictionOrderTicket } from "./headless/hooks/trading/usePredictionOrderTicket";
export type {
  PredictionOrderSubmission,
  PredictionOrderTicket,
  PredictionOrderTicketBalance,
  PredictionOrderTicketDraft,
  PredictionOrderTicketPrimaryAction,
  PredictionOrderTicketSetup,
  PredictionOrderTicketTick,
  PredictionOrderTicketWalletAdapter,
  PredictionSetupStepView,
  UsePredictionOrderTicketInput,
} from "./headless/hooks/trading/usePredictionOrderTicket";
export type { PredictionOrderType } from "./headless/hooks/trading/useOrderDraft";
/**
 * 🔴 **与用户 Polymarket 钱包的可写会话工厂——全仓唯一一个**（ADR-0082 决策 4）。壳闭包 over
 * walletClient getter + active 地址后注入：Enable Trading 走 `runStep`，提现走 `withdraw`。
 * **beta `@polymarket/client` 在此内部 lazy import，不进主 chunk。**
 *
 * 两个功能共用一个 seam ⇒ 壳只接线一次、测试只造一种 fake，「谁负责建 client」不会漂成两份。
 */

export type { PolymarketWalletSession } from "./infrastructure/secure-client/polymarketWalletSession";
export type { GetAccessToken } from "./infrastructure/secure-client/secureClient";
export type { PredictionSetupStep } from "./application/tradingGate";

// —— Orders tab（My Predictions：列私有挂单 + 撤单/全撤；ADR-0071）——
// 🔴 **打破 /mine 零签名性质**：挂单无公开 endpoint，光列表就要 L2 creds（一次签名解锁）；之后
// list/cancel/cancelAll 全程零签名（CLOB cancel 走 L2 HMAC 非 EIP-712）。换账户自动重锁、显式解锁。
export { usePredictionOpenOrders } from "./headless/hooks/trading/usePredictionOpenOrders";
export type {
  UsePredictionOpenOrders,
  UsePredictionOpenOrdersInput,
} from "./headless/hooks/trading/usePredictionOpenOrders";
/** 挂单读模型（identity = CLOB order id）+ 派生（total / 成交比例 / until-cancelled）。 */
export type { PredictionOrder } from "./domain/entities/PredictionOrder";
export type {
  OrderMarketMeta,
  PredictionOrderFields,
  PredictionOrderSide,
} from "./domain/entities/PredictionOrder";

// —— 账户模型（充值 / Phase-2b 下单的**共同前置**；零签名，落 ADR-0013 读身份侧）——
// 🔴 **产出是集合不是单值**：一个 EOA 确定性拥有 4 类钱包，实测可多个同时已激活且各自有钱
// （findings §3.2）⇒ 返回单值会让用户的钱在 UI 里消失。见 ADR-0066 决策 1。
export { usePredictionAccount } from "./headless/hooks/account/usePredictionAccount";
export type {
  UsePredictionAccountInput,
  UsePredictionAccountResult,
} from "./headless/hooks/account/usePredictionAccount";
export type { PredictionAccountSet } from "./domain/calculators/account/predictionAccounts";
/**
 * 单个地址的 pUSD 余额（免鉴权链上读）。**Cash 卡 + 充值到账检测的数据源**——
 * ADR-0065 砍 Cash 卡的理由（「balanceOf 实测 = 0」）是拿 USDC 量 pUSD 账户所致，已证伪。
 */
export { usePusdBalance } from "./headless/hooks/account/usePusdBalance";
export type {
  UsePusdBalanceInput,
  UsePusdBalanceResult,
} from "./headless/hooks/account/usePusdBalance";
/** 账户读模型（钱包 + 链上状态 + pUSD 余额）。**未部署 ≠ 没钱**——两个独立事实。 */
export type { PredictionAccount } from "./domain/entities/PredictionAccount";
export type { PredictionAccountFields } from "./domain/entities/PredictionAccount";
/**
 * 🔴 钱包 VO。**它存在的唯一理由是防资金错投**：「账户地址」与「bridge 充值地址」在自然语言里
 * 都是 42 字符 hex，人类与 LLM 都无法靠记忆区分（findings §7.5 的现场事故）⇒ 钱包永不以裸
 * `string` 流通，且与 `BridgeAddress` 类型层面不可互换。
 */
export type { PolymarketWallet } from "./domain/entities/PolymarketWallet";
export type {
  PolymarketWalletFields,
  PolymarketWalletKind,
  PolymarketSignatureType,
} from "./domain/entities/PolymarketWallet";

// —— 充值（bridge 入金；零签名，ADR-0066）——
/**
 * 🔴 收 `PolymarketWallet` VO、**禁收裸 `string`**：`POST /deposit` 对任何地址都返 201 且不校验语义，
 * 而 EOA 持有的 pUSD **不算 buying power** ⇒ 传错 = 钱到账、永远不能下单、全程零报错。
 */
export { useDepositAddresses } from "./headless/hooks/funding/useDepositAddresses";
export type {
  UseDepositAddressesInput,
  UseDepositAddressesResult,
} from "./headless/hooks/funding/useDepositAddresses";
/**
 * 🔴 bridge 充值地址 = **「转账到这里」**，与账户地址（**「你的钱在这里」**）**类型层面不可互换**。
 * 两者在自然语言里都是 42 字符 hex，人与 LLM 都分不出——只有类型能（findings §7.5 的现场事故）。
 */
export type { BridgeAddress } from "./domain/entities/BridgeAddress";
/**
 * 支持的链 / 资产 / 最小充值额 —— **全部实时拉，零硬编码**（文档在这些可枚举事实上系统性落后于
 * 实现：13 vs 15 条链、最小额 $5 vs $7 …，findings §7）。
 */
export { useSupportedAssets } from "./headless/hooks/funding/useSupportedAssets";
export type { UseSupportedAssetsResult } from "./headless/hooks/funding/useSupportedAssets";
export type { SupportedAsset, SupportedChain } from "./domain/entities/SupportedAsset";
/**
 * 🔴 (币, 链) 二元组的归一化。**不变量：输出恒对应 `/supported-assets` 里真实存在的一行**
 * ⇒ 屏幕上永远不出现「打过去收不到」的组合。**壳只调不写**——这条分派逻辑散进渲染层，
 * 就是本 context 复发过三次的那个病（ADR-0081 决策 5；术语见 CONTEXT.md §Bridge Selection）。
 * **充值与提现共用同一份规则**——提现只是喂进来的资产表收窄成 EVM-only（ADR-0082 决策 16）。
 */

export type {
  BridgeSelection,
  BridgeSelectionChange,
  ReconcileBridgeSelectionInput,
} from "./domain/calculators/funding/bridgeSelection";
/**
 * 🔴 充值进度。**`/status` 的 COMPLETED 不代表 pUSD 到账**——它的腿终点是 USDC.e，包装成 pUSD
 * 那步不在里头（findings §9.5）⇒ `credited` 的唯一判据是**链上 pUSD 余额变化**，`/status` 仅作
 * 过程展示。只靠它判定会在包装步失败时**误报成功**。
 */
export { useDepositStatus } from "./headless/hooks/funding/useDepositStatus";
export type {
  UseDepositStatusInput,
  UseDepositStatusResult,
} from "./headless/hooks/funding/useDepositStatus";
export type { DepositPhase } from "./domain/calculators/funding/depositProgress";

// —— 提现（bridge 出金；**一次签名**，ADR-0082）——
/**
 * 🔴 **提现与充值有四条非对称，别把充值侧的结论搬过来**（CONTEXT.md §提现 vs 充值）：
 * 签名（零 vs 一次）· 地址幂等性（幂等可预取 vs **绑定目的地、明令不许预生成**）·
 * 收款地址由谁给（我们显示 vs **用户手填、填错不可逆**）· `/status` 可信度（**不可信 vs 可信**）。
 *
 * 执行编排：点 CTA → 申请地址 → 立即转账（地址不进任何状态）→ 进度渲染期派生 ⇒ 关窗重开进度还在。
 * 会话走**与 Enable Trading 同一个** `createPolymarketWalletSession` seam。
 */
export { usePredictionWithdrawal } from "./headless/hooks/funding/usePredictionWithdrawal";
export type {
  PredictionWithdrawalRunner,
  SubmitWithdrawalInput,
  UsePredictionWithdrawalInput,
} from "./headless/hooks/funding/usePredictionWithdrawal";
export type { WithdrawalPhase } from "./domain/calculators/funding/withdrawalProgress";
export type { WithdrawalRecord } from "./headless/stores/withdrawalTracker";
/**
 * 🔴 提现表单的**唯一判据**（CTA 文案阶梯 + 地址 EIP-55 校验 + 余额闸 + 自转软警告）。
 * 壳只调不写——「能不能提交」与「按钮显示什么」判成两份，表现就是可点的按钮配一句「请填地址」。
 */

export type {
  WithdrawalBlock,
  WithdrawalDraft,
  WithdrawalDraftInput,
} from "./domain/value-objects/withdrawalDraft";
/** 「钱去哪」的三元组——**提现地址就是绑定到它上面的**，三项任一变了上一次的地址即作废。 */
export type { WithdrawalDestination } from "./domain/entities/WithdrawalAddress";
/** 金额输入框的第一道闸（只留数字 + 一个小数点 + 6 位）。**壳别手写 `.slice(0, 6)`**——精度常量只有一份。 */

/**
 * 🔴 提现目的地**只放 EVM 链**（收款地址是用户手填的、填错不可逆；只有 EVM 有 EIP-55 可校验，
 * 且「Use connected」那道防手滑主闸在非 EVM 上不成立）。充值侧**不过**这个筛子。
 */

export type { BridgeSelectionDraft } from "./domain/calculators/funding/bridgeSelection";
/**
 * 🔴 提现报价：**纯展示、不参与执行**（`POST /withdraw` 不吃 `quoteId`，也无处设滑点）
 * ⇒ **失败绝不阻断提交**——拿供应商故障惩罚用户。`data === null` = 映射不出来，两行置「—」。
 */
export { useWithdrawalQuote } from "./headless/hooks/funding/useWithdrawalQuote";
export type {
  UseWithdrawalQuoteInput,
  UseWithdrawalQuoteResult,
} from "./headless/hooks/funding/useWithdrawalQuote";
/** 报价读模型（到账额按**目标币** decimals 归一，全 BigNumber）+ 「费用吃光本金」告警。 */
export type { WithdrawalQuote } from "./domain/entities/WithdrawalQuote";
export type { WithdrawalFees } from "./domain/entities/WithdrawalQuote";

// —— headless stores（平台 storage 持久、零身份）——

export type { PredictionDeviceStorage } from "./headless/stores/configurePredictionDeviceStorage";
export { useIsEventFavorite, useToggleEventFavorite } from "./headless/stores/eventFavorites";

// —— Phase-2c 只读账户面（My Predictions；Data API 全公开免鉴权 ⇒ 零鉴权、零写路径、零签名）——
// ⚠️ 下面这些 hook 仍**收 `account: string | undefined` 由壳传入**——壳先经 `usePredictionAccount`
// 解析出 active 账户地址再喂进来（`useMasterAddress` 是 apps/web 局部 hook，context 反向依赖壳会破
// headless 纯度）。**「账户从哪来」已随票 03 由本 context 回答**（`usePredictionAccount`，见上），
// 只是「拿哪个地址查持仓」这个决定仍留在壳里（DEV 覆盖等壳级关切）。
export { usePredictionPositions } from "./headless/hooks/account/usePredictionPositions";
export type { UsePredictionPositionsResult } from "./headless/hooks/account/usePredictionPositions";
/** 持仓读模型（per-token，identity = `asset`）+ 已结算方向。派生（盈亏正负 / 兑付额 / 结算态）皆在 entity。 */
export type { PredictionPosition } from "./domain/entities/PredictionPosition";
export type {
  PredictionPositionFields,
  PredictionSettlement,
} from "./domain/entities/PredictionPosition";
/** 统计卡聚合（`Σ` 归 domain，壳只格式化）。**刻意不叫 Portfolio**——见 CONTEXT.md。 */
export type { PredictionPositionsSummary } from "./domain/calculators/order/positionsSummary";
/**
 * Prediction Portfolio = 持仓市值 + 现金（**本仓自算口径**，官方无此端点）。
 * 缺任一加数返 `null` ⇒ 壳渲 `—`，别回落成 positionValue。见 CONTEXT.md §Prediction Portfolio。
 */

export type { PredictionPortfolioInput } from "./application/projectPredictionPortfolio";
/** 撞 `offset` 顶（10000）——持仓多到取不完，壳须**响亮报出**而非假装那是全部。 */
/** 活动流 + Load more（History 天然无界 ⇒ 与持仓面「握全集」的策略刻意不同）。 */
export { usePredictionActivity } from "./headless/hooks/account/usePredictionActivity";
export type { UsePredictionActivityResult } from "./headless/hooks/account/usePredictionActivity";
/**
 * 活动读模型。**`shape` 判别式是这里的关键**：行的形态按「有哪些字段」而非「是哪个 type」分派
 * ⇒ 未取样 / 未来新增的 type 自动落兜底行，不炸页、也不逼我们猜排版。
 */
export type { PredictionActivity } from "./domain/entities/PredictionActivity";
export type {
  PredictionActivityFields,
  PredictionActivityShape,
  PredictionActivitySide,
} from "./domain/entities/PredictionActivity";
