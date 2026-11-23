# Trading Kernel

交易面专用机制（`@sigla/trading-kernel`）：下单票 · chase · TWAP · 滑点。只被交易集（perps / spot / outcome / bot / strategy / trade-settings）值消费，从 [`@sigla/shared-kernel`](../shared-kernel/CONTEXT.md) 迁出（[ADR-0113](../../docs/adr/0113-trading-kernel-package-and-shared-kernel-admission-rule.md)、[ADR-0323](../../docs/adr/0323-trading-kernel-platform-runtime-trading-signer-single-source-and-root-gate.md) §1–§2）。依赖方向 `trading-kernel → shared-kernel`，反向禁止；交易集外的包只准 `import type` 本包。准入与反向闸由 `pnpm arch:kernel-admission` 机检。

`ChaseRunner` / `OrderTicketRuntime` 是**类与工厂**，实例由各交易 context 持有；本包不持模块级状态、不开 transport、不认识具体市场。见 [CONTEXT-MAP](../../CONTEXT-MAP.md)。

**`headless/`（交易集公共文案，[ADR-0343](../../docs/adr/0343-trading-kernel-headless-shared-lingui-copy-for-trade-contexts.md)）**：只放 lingui 纯函数（HL 拒单原文 → 文案、未发出 / 离线 / 授权失效、成交句式、写路径异常 → toast），无 React、无订阅，经 `@sigla/trading-kernel/headless` 发布；各 context 的回执文案表留自己的 `headless/`，经 `/shell` 门给壳。lingui 只准进本目录（`no-lingui-outside-headless`）。

## Language

**Order Ticket Reducer（交易下单票通用形状）**:
`createOrderTicketReducer` 提供跨 Perps / Spot / Outcome 的 10 个基础编辑 intent、canonical draft state transition、basis 输入原子清理、盘口点价降级与声明式 reset / 互斥 invariant 执行；`SideVerdict` 用判别联合 + `ReadonlySet` 让不可提交分支拿不到 vars、调用方也不能按 blocker 下标写逻辑。各交易 context adapter 自持 order type、blocker、calculator、normalization 与提交语义，trading-kernel 不认识任何市场字段。见 [ADR-0107](../../docs/adr/0107-order-ticket-controller-as-trading-context-order-interface.md)。
_Avoid_: 把 Perps-only TP/SL / reduce-only / trigger 字段放进通用 state、从壳直接拼 draft patch、让 trading-kernel import 任一交易 context

**Order Ticket Runtime（下单票运行时机制）**:
`OrderTicketRuntime` 是 Perps / Spot 下单票共用的生命周期机制：「一个进程只编辑一份草稿」的接管与失效、身份代次（同身份重建共享提交所有权，A→B→A 不共享）、展示 / 数据需求分离（ADR-0115 修订 / ADR-0130）、裁决缓存与按值复用引用（`reuseTicketResult`，含逐字段反馈 Map）、同步提交所有权（pending 覆盖确认等待、`isSubmitting` 只覆盖实际写入）、以及成品下单写动作的组装（确认载荷在 prepare 冻结、草稿修订校验、对不可提交草稿的点击置尝试位）。各 context 以子类 + 三个 adapter 接入：`OrderTicketEditor`（模块级草稿 store 的读写口与换市场规则）、`OrderTicketResolver`（逐实例裁决）、`OrderTicketRuntimeSpec`（受理判定、受理后是否清空输入、确认载荷形状、`unavailable` 映射；编辑器槽位随 spec 归 context）。机制下沉、状态不下沉（ADR 0031-realtime-feed-mechanism-in-shared-kernel 判据）：kernel 不认识市场字段，也不依赖 account——写动作工厂（`createTradingWriteAction`）由 context 在 `composePlaceOrderAction` 时传入，入参形状按结构兼容。公开 interface 仍是各 context 的 `use*OrderTicket` + 成品 snapshot（ADR 0107-order-ticket-controller-as-trading-context-order-interface）。
_Avoid_: 在 kernel 里持有任何一份草稿 / 槽位实例、让 kernel import account 或任一交易 context、各 context 复制生命周期代码而不是注入 adapter

**Order Ticket Price Default（限价 Price 自动预填 mid）**:
`synchronizeOrderTicketPriceDefault` + `priceSourceAfterOrderTicketIntent` 是 Perps / Spot 共用的 Price 来源追踪（automatic / user / 无来源）：限价类订单 Price 为空时吃当前市场**首个** mid，之后实时 mid 不改写；用户手填 / 清空后不再覆盖；切市场时自动值跟到新市场；离开限价类时仍是自动值则清掉；切单型清空的价回到无来源、再进限价类照常预填。context 只注入 policy（哪些订单类型吃默认价、切市场重置）与 `quantize`（走 `roundToValidTick(mid, side)`，ADR-0134 决策 1）。见 SIGLA-219 / SIGLA-1105。
_Avoid_: 壳内 `useEffect` 回填 mid、各 context 复制一份来源追踪、让 kernel 认识市场字段或 tick 规则

**Chase（客户端追单进程）**:
`ChaseRunner` 是 perps / spot 共用的有状态追单机制：按 BBO 源与 `decideChasePrice` 改价、`chaseCloid` 把会话身份编码进 cloid、`classifyChaseSubmissionFailure` 三分提交失败、`assessChaseStart` / `CHASE_ACTIVE_LIMIT` 管开单准入、`resolveChaseBoundary` 投影追单边界。起单回执不明时抛 `ChaseStartupUnconfirmedError`（携 cloid，`L1ActionError("ambiguous")` 子类）；perps / spot 把 `chaseOrphanCloidOf` 注入 account 写编排 `runTrackedWrite` 的 `orphanCloidOf`，按 cloid 登记为未决写尝试（account 不值依赖本包）。实例归各交易 context 的 runtime。
_Avoid_: 在本包里持有 runner 实例或订阅行情、各 context 复制一份改价 / cloid 编码逻辑

**HL 最大滑点口径（HyperliquidSlippagePolicy）**:
HL 市价单滑点上限的 policy 单一源（perps 与 spot 共用）：下单区普通市价单**用户可调、默认 8%**（`DEFAULT_MAX_SLIPPAGE_BPS`）；独立 Stop/Take Market **固定 10%**（`TRIGGER_MARKET_MAX_SLIPPAGE_BPS`）；平仓/反手/Close All **固定 8%**（`CLOSE_POSITION_MAX_SLIPPAGE_BPS`）；随父单挂载的 market TP/SL（`normalTpsl`）**固定 10%**（`ATTACHED_TPSL_MAX_SLIPPAGE_BPS`）；已有持仓的 market TP/SL（`positionTpsl`）**固定 10%**（`POSITION_TPSL_MAX_SLIPPAGE_BPS`）。官方文档对 market TP/SL 定为 10%（<https://hyperliquid.gitbook.io/hyperliquid-docs/trading/take-profit-and-stop-loss-orders-tp-sl>）；官方客户端 wire 对拍：独立 Stop/Take Market 四种单型恒为 trigger ×1.10/×0.90，官方设置 3%/8% 两档不变（SIGLA-1098，2026-10-07，supersede SIGLA-384 的 2026-08-26 ×0.92 证据）；随父单 normalTpsl 同为 10%（SIGLA-1143，2026-10-08，supersede SIGLA-321）。另出百分比 ⇄ bps 换算与区间夹取（设置面板输入用），全程 BigNumber。**只放常量与换算，不放"当前用户设置的值"**——那是 `@sigla/trade-settings` 的持久化状态。
_Avoid_: 在 context / 壳里再写一份 800/1000 常量、把用户设置值塞进本模块、拿 `Number` 做百分比换算

**TWAP Running Time（TWAP 运行时长值对象 + 子单调度估算）**:
HL TWAP 运行时长与子单估算的唯一实现（perps 与 spot 两个 context 都只消费、不各写一份；[ADR-0154](../../docs/adr/0154-twap-running-time-is-kernel-protocol-fact-and-shared-l1-action-outlet.md) 决策 1）。`parseTwapRunningTime` 把 Day(s) / Hour(s) / Min(s) 三格原始串解析为总分钟数（空 / 非数字 / 负数按 0，**不夹取不截断**），按闭区间 [`TWAP_MIN_MINUTES`=5, `TWAP_MAX_MINUTES`=10080] 判 `valid`，并给出规范拆分 `parts`（天 = ⌊总 ÷ 1440⌋、时 = ⌊余 ÷ 60⌋、分 = 余 mod 60）——壳层据 `parts` 渲染 Runtime 文案（已冻结的 `m` 走同口径的 `splitTwapRunningTime(总分钟)`，确认页与 footer 共用），`canonicalTwapRunningTimeFields` 把 `parts` 回写成三格（0 格为空串），`carryTwapRunningTimeDraft` 据此把票据草稿同名三格（`twapRunningDays/Hours/Minutes`）就地规范化——perps / spot 的组级失焦进位 intent 共用它，已规范时返回原引用，前后总分钟数与合法性不变。`estimateTwapSuborders` 按官方客户端同式估算：子单间隔 `TWAP_SUBORDER_INTERVAL_SECONDS`=30、子单数 = ⌊总秒 ÷ 30⌋ + 1、每子单量 = `min(总量, max(均分量, TWAP_MIN_SUBORDER_NOTIONAL ÷ 价格))`（=10），全程 BigNumber，是**客户端 estimate 不是协议值**（wire 无调度字段）。`computeTwapSchedule(fields, { size, price })` 组合两者：`valid` 只是合法性标记，非法时长（含三格全空）也照常派生子单数 / 量（官方同口径，摘要照显，提交由 blocker 拦）；写路径的 `m` 取它的 `totalMinutes`。各 context 继续各自产出 `invalidTwapDuration` blocker。
_Avoid_: context 或壳里再写一份时长解析 / 5 / 10080 / 30 / 10 常量、在这里夹取越界时长、在 VO 里产出文案（文案归壳 i18n）、把子单估算当 HL 实际切片展示

**TWAP Advanced（TWAP Advanced Settings 解析 + `details` wire 编码）**:
TWAP 的 Trigger Price / Max·Min Price 的唯一实现（perps 与 spot 共用，ADR-0154 决策 1 的延伸）。`resolveTwapAdvanced(draft, { ticks, referencePrice })` 把 Advanced 草稿按 side 坍缩成协议单槽（Buy = Trigger + Max、Sell = Trigger + Min，未勾选时隐藏值完全隔离）：trigger 的 `above` = 触发价 > 参考价；tick 非法 / 非正 / 填了 trigger 却无可靠参考价 → `invalidTrigger`；边界非法或 dead-on-arrival（无 trigger 时 Buy Max < 参考价 / Sell Min > 参考价，有 trigger 时 Buy Max ≤ trigger / Sell Min ≥ trigger）→ `invalidPriceBound`。市场 tick 能力由 `TwapAdvancedTickPort`（`isValidPriceTick` / `roundToValidTick`，`PerpMarket` 与 `SpotMarket` 结构兼容）注入，**参考价由调用方给**（perps = mark，spot = mid）。`encodeTwapDetails({ trigger, priceBound })` 编码为 `{ t: {p,a} | null, s: string | null }`，两槽都空返回 undefined（不发 `details`）；`details` 在官方文档未发布，形状来自 SIGLA-141 官方 encoder 逆向 + testnet 实测，见 `docs/spikes/hl-twap-trigger/FINDINGS.md`。

**Worker 交易机制入口（`@sigla/trading-kernel/server`）**:
只收无 zustand 的纯叶子文件——TWAP 协议事实（`TWAP_MIN/MAX_MINUTES`、`estimateTwapSuborders`、`TWAP_MIN_NOTIONAL`）与 `POSITION_TPSL_MAX_SLIPPAGE_BPS`，一律指到定义文件、不经子目录 barrel。bot Worker 从这里取，不经 `.` 门。
_Avoid_: Worker 走 `.` 门（会带上 `OrderTicketRuntime` 的 zustand store）、在 `/server` 里转出子 barrel
