# Tech Debt Tracker

已知技术债清单。每完成一个 exec-plan 时由 owner 把新发现的技术债追加到这里。

> 字段约定：
> - **severity**：`high` / `med` / `low`
> - **introduced**：发现日期 + 引入它的 exec-plan 或 PR
> - **plan**：下一步打算（可空，未排期写 `unscheduled`）

## High

| ID | Debt | Introduced | Owner | Plan |
|---|---|---|---|---|
| TD-004 ✅ | ~~hyperliquid-rewrite dev server build 完全不通~~ | 2026-05-30 / Phase 0/1 残留 → PR 10 暴露 | — | **已解决 by PR 10b (2026-05-30)**：删 Bootstrap/PrivyEmbeddedProviderBridge/GlobalLayoutModule/TradingFooter/moss-init 5 个文件；改 App.tsx 删 6 处死 Provider 引用；改 routes.tsx 删 account/keyManagement/portfolio 4 个坏路由；改 Header.tsx 删 PerpetualSettings lazy；stub 化 Logout (走 Privy) + LangSwitch (删旧架构 updateUser)。dev server 现可起到 `ready built in 2.25s`。详见 PR 10b 的孤儿代码清理记录 |
| TD-020 ✅ | **已解决（2026-06-06）**：`HyperliquidClient` 的 `signatureChainId` 改为 `() => bridge.getActiveChainIdHex()`（读活动钱包 `eth_chainId` 真实活动链），删硬编码 `toHexChainId`。HL 文档实证 signatureChainId = 钱包实际签名链即可（不必 Arbitrum；hyperliquidChain 另路由 Testnet/Mainnet）。L1 order 不受影响（signL1Action 不用 signatureChainId）；HyperliquidClient.test 17/17、check-types/typecheck 净增 0。〔原文〕**user-signed action 的 `signatureChainId` 硬编码、不跟随钱包活动链**，钱包不在该链上时所有 Enable Trading / withdraw 等 user-signed action 签名失败（Privy/viem 强制 domain.chainId == 钱包活动链）。真因：`trade-core` `PrivySignerBridge.createSigner.getChainId()` 返回 `network.getChainId()`（如 testnet 421614），nktkas 用它填 EIP-712 domain；钱包在别的链（实测 33431）→ `signTypedData` 抛 `Provided chainId "421614" must match active chainId "33431"`，被包成 "Failed to sign typed data with viem wallet"。**既有 bug，非 P1 引入**（L1 order 走 `signL1Action` 不校验活动链，故 P0 下单不受影响；只 user-signed action 撞墙）。临时绕过：钱包切到对应链（testnet=Arbitrum Sepolia 421614）。 | 发现于 2026-06-06 / P1 Task 3 testnet 诊断（/diagnose） | — | 改 trade-core：`signatureChainId` 跟随钱包**真实活动链**（`provider.request({method:"eth_chainId"})`），HL 接受 payload 声明的 signatureChainId（配 `hyperliquidChain:"Testnet/Mainnet"`，用于签名恢复，不强制特定值）——动手前先核 HL 官方文档确认 signatureChainId 自由度 + 测既有下单/Enable Trading 不回归 |

## Medium

| ID | Debt | Introduced | Owner | Plan |
|---|---|---|---|---|
| TD-001 | `eslint-baseline.json` 257KB 存量 3118 条违规（主要是 `@typescript-eslint/no-explicit-any` + strict type-aware），需要持续渐进消减 | 2026-05-27 / 之前 | — | 按模块批量收割，每月 -200 条目标 |
| TD-002 | `apps/web/src/modules/perpetuals` 内 30+ 处裸用 `@/utils/funcs` 的 `toThousandString/toPrecisionString/toTickSizeRoundString`，违反 layering.md §六 1（SymbolEntity 垄断格式化） | 待添加 / 2026-05-28 grill 发现 | — | exec-plan: 2026-05-28-harness-engineering-upgrade Stage 1 后通过 baseline 冻结，逐文件迁移到 SymbolEntity |
| TD-003 | `docs/specs/` 22 份历史设计文档未归档，混在 active 工作里降低 agent readability | 历史 | — | exec-plan: 2026-05-28-harness-engineering-upgrade 第 1 步归档 |
| TD-005 | `apps/web/src/stores/perpetuals/symbol.ts` + `user.ts` 仍用旧 symbol 形态（`currentSymbol: "ETHUSDC"`，依赖已删的 SymbolEntity / Account），50+ 文件经 `currentSymbol` / `currentContractId` 链路引用。PR 10 仅切常量 import 留内联字面量 + TODO 注释（plan D-002）。 | 2026-05-30 / hyperliquid-rewrite Phase 0/1 | — | PR 11 (S8b) 或 PR 12 (S8c) 重写 hooks/repositories 时一并改为 `coin: string` 主键（PerpMarket） |
| TD-006 | `apps/web/src/modules/perpetuals/components/` 下大量旧架构时代 components（Chart / ViewHeader / CreateOrderPanel / FavoriteBar / HistoryTab / PositionsTab / TPSLInput / orderbook/ 等）orphan 状态：PR 10 删 Trade.tsx 后无消费者；PRD §S8 明确「现有 components 大部分保留」，待 S8b/c 接回新 TradePage。**部分解决 by PR 11 (2026-05-30)**：行情类组件改走全新 `components/market/{MarketHeader,OrderBook,RecentTrades}.tsx`（不复用 `components/orderbook/` / `components/recent-trades/` 老文件）。**进一步部分解决 by PR 12 (2026-05-30)**：account / order 类全新走 `components/account/{AccountHeader,PositionsTable,OpenOrdersTable,RecentFillsTable}.tsx` + `components/order/CreateOrderPanel.tsx`（不复用老 `components/createOrder/` / `components/position/` / `components/calculator/` 等）；这些老文件继续 orphan，待 chart-PR / S8d 一并清。 | 2026-05-30 / PR 10 | — | chart-PR / S8d 清旧 orderbook/recent-trades/depth/createOrder/position/strategy/tpsl/calculator/funding/tradingview 等所有 orphan 文件 |
| TD-007 | `apps/web/src/modules/layout/components/Header.tsx` 还 lazy import 老的 `@/modules/perpetuals/components/Settings`（旧架构时代 Settings 悬浮组件）。PR 10 没动 Header 的 PerpetualSettings 部分。 | 2026-05-30 / PR 10 | — | S8b/c 期间评估是删还是迁移 |
| TD-008 | `components/market/OrderBook` v1 极简：单档行宽布局 + spread 行，**没接** `EatingDepthTooltip` / `OrderBookPriceBar` / 累计深度可视化条 / depth heatmap。PR 11 范围内只要数据通线 + 价格/量/Total 数字正确显示。 | 2026-05-30 / PR 11 | — | S8c (PR 12) 或独立 polish PR 补深度条 + tooltip |
| TD-009 | TradingView Chart 接入 blocked：D1 `SubscriptionRepository` 未暴露 candles channel；扩接口 + Nktkas 实现 + UniverseService 适配 + Datafeed adapter 是单独工作。PR 11 中部留 `<ChartPlaceholder />` 占位。 | 2026-05-30 / PR 11 | — | 单起 chart-PR：先扩 SubscriptionRepository 接口（candles + interval enum），再 Nktkas 实现 + LazyTradingView 改 Datafeed |
| TD-010 ✅ | ~~apps/web 跨 7 个 pre-existing 老文件 import `@sigla/websocket-client` / `@sigla/types` 等已删包，vitest 跑时整文件挂掉（14 tests fail）~~ | 2026-05-30 / 发现于 PR 11 | — | **已解决 by PR 12 (2026-05-30)**：删 9 个 orphan 测试 + 源文件（useWsBufferFlush / usePerpetualsPrivateWsMessageHandler / createOrder/handlers/__tests__/buildOrderParams + confirmDispatch + successFeedback / useFundingFees.test / strategyCacheService.test）；剩余旧架构 strategy/createOrder.tsx 老文件继续 orphan（chart-PR/S8d 清）。NumberInputCore.test.ts pre-existing 红仍在，与 PR 12 无关。 |
| TD-011 | PR 12 CreateOrderPanel v1 不接杠杆滑块 / Settings 滑点 / attachedTpsl / ALO/IOC tif 切换：projectedLeverage 固定 1，market slippageBps 固定 100，limit tif 固定 Gtc。 | 2026-05-30 / PR 12 | — | 下一 trade-feature PR：杠杆滑块 + Settings 滑点 + attachedTpsl + tif 切换 |
| TD-012 | PR 12 useCancelOrder 用 oid（不用 cloid）。第一版简化；后续若发现 WS 抖动期间用户撤单 oid 还没到位的边界，再升级到 cancelByCloid 路径。 | 2026-05-30 / PR 12 | — | 视用户场景需要再升级 |
| TD-013 | PR 12 useUserFills 第一版不传 sinceMs（用 SDK 默认窗口）；fills 列表无分页 / 无历史导出。 | 2026-05-30 / PR 12 | — | 历史/分页 PR：加 sinceMs 参数 + infinite query 分页 |
| TD-014 | trade-core domain barrel 仍不暴露 `Position` / `Order`：旧架构旧 positionsDepth / orders 老代码仍按旧 shape 引用，加入 barrel 会触发 TS2305 → TS2339 升级；PR 12 临时通过 subpath `@sigla/trade-core/domain/entities/Position` 给 apps/web 用。 | 2026-05-30 / PR 12 | — | 旧架构 positionsDepth + orders 老代码删完后，把 Position/Order 加入 domain barrel |
| TD-015 ✅ | **已解决（2026-08-31，ADR-0111）**：删除已归零但可回潮的 TypeScript baseline，修复所有 workspace、测试与 E2E 漂移；`pnpm typecheck` 现对四桶 2,879 个 TS 源文件做零漏检、零错误检查。 | 发现于 2026-06-06 / perps 垂直切片 tracer 计划（非其引入） | — | 完成 |

| TD-016 | **strangler-fig 双份代码**：`safeBN` / `HyperliquidPriceFormat` / `PerpMarket` / `NetworkConfig` 已复制进 `@sigla/{shared-kernel,perps}`（D-004），trade-core 原件仍在被旧交易页消费。两份并存。**部分收敛（2026-06-07）**：`NetworkConfig` 已不再双实现——trade-core 的 `infrastructure/network/NetworkConfig.ts` collapse 成 re-export `@sigla/shared-kernel`，两包共享同一 class + `networkConfig` 单例（修双单例连/签 mainnet bug，见 TD-022）。剩 `safeBN` / `HyperliquidPriceFormat` / `PerpMarket` 仍双份。 | 2026-06-06 / perps 垂直切片 tracer | — | P1 把旧交易页逐切片迁到新包后，删 trade-core 原件（届时收敛） |
| TD-017 ✅ | ~~网络切换后新栈不重建~~ | 2026-06-06 / perps tracer | — | **已解决 by P1 Task 1（2026-06-06）**：`useTradingSigner` 订阅 `networkConfig.onChange`，切网重建 signer（新对象）→ perps `useMemo([signer])` 级联重建 ExchangeClient（新 endpoint/chainId）+ OrderSession（清 cloid）。Task 3 testnet 切网最终验证。 |
| TD-018 | 写/读路径 tracer UI（`MarkPrice` + `PlaceLimitButton` + apps/web `PerpsWriteTracer` 顶部条）是**临时脚手架**，仅证明新栈通线；含 mid×0.5 硬编码测试单。P1 真实 UI 落地后移除整条 tracer。 | 2026-06-06 / perps tracer | — | P1 用真实 perps UI 替换后删 tracer 条 + PerpsWriteTracer |
| TD-022 | `@sigla/perps` 的 `perpsRuntime.ts`（Info/Subscription **读路径**单例）不监听 `networkConfig.onChange`，切网后不重建 runtime（文件自注释承认）。当前不爆雷只因 `useSwitchNetwork` 走 `switchNetwork → qc.clear() → reload` 整页重载、reload 会重建 runtime；一旦改成无 reload 的软切网，perps 读路径会残留连旧网络的 WS/订阅。注：**写路径**（signer/ExchangeClient）已由 TD-017 的 `useTradingSigner.onChange` 覆盖，本条仅读路径未覆盖。 | 2026-06-07 / networkConfig 单例统一修复（/diagnose） | — | 软切网落地前：perpsRuntime 监听 `networkConfig.onChange` 重建 Info/Subscription + 清旧订阅，或改由已 seed 的 trade-core network 注入 |

## Low

| ID | Debt | Introduced | Owner | Plan |
|---|---|---|---|---|
| TD-021 ✅ | ~~trade-core `NetworkConfig.test.ts` 的 `seedDefaultNetwork — is a no-op when the user already persisted a choice` 既有失败（expected 'testnet' got 'mainnet'）~~ | 发现于 2026-06-06 / TD-020 修复时回归核对 | — | **已解决（2026-06-07）by networkConfig 单例统一 commit**：真因既非 setup 污染也非 `seedDefaultNetwork` 实现 bug，而是测试 fixture 用了**旧 storage key**（旧架构遗留命名，非 `"sigla.network"`），而实现的 `STORAGE_KEY` 是 `"sigla.network"` → `hasPersisted()` 读不到持久值 → seed 不再 no-op → 落 'mainnet'。改 fixture 两处旧 key → `sigla.network`，NetworkConfig 37/37 全绿。 |
| TD-019 ✅ | ~~viem WalletClient → HlWallet 的 `as unknown as` cast~~ | 2026-06-06 / perps tracer | — | **已解决 by P1 Task 1**：cast 下沉到 account `createViemAgentWallet` 后发现 viem WalletClient 结构上直接 assignable 到 nktkas AbstractWallet，去掉 cast（lint `no-unnecessary-type-assertion` 证多余）。 |
