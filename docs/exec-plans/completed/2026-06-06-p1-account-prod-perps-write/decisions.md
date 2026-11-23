# 决策日志（ADR-lite）

影响多任务的长期决策升级到 `docs/adr/`。

## D-001（待开工前定）：`@sigla/account` 与 `@sigla/hyperliquid-auth` 的关系

现状：`@sigla/hyperliquid-auth` 已是成熟包（Privy provider、`useHyperliquidAuth`、`AccountButton`、`OnboardingCoordinator`、agentWalletStore、Enable Trading 流）。新 `@sigla/account` 目前只有 TradingSigner 契约。

**候选**：
- **(A) account 依赖并封装 hyperliquid-auth（推荐）**：hyperliquid-auth 留作 Privy 基础设施层；account 在其上发布生产 TradingSigner + Ready/WrongRole/EnableTrading 派生 + AccountPopover façade。下游交易 context 只依赖 `@sigla/account`。改动最小、不重写 Privy。
- (B) account 吸收 hyperliquid-auth：把 auth 全量并入 account 包，hyperliquid-auth 退役。更纯，但大重写、高风险。

**倾向 A**：P1 不重写 Privy 栈，只在其上加 account 的 Published Language。hyperliquid-auth → account 的边界即「基础设施 → context」。B 留作 future（若 hyperliquid-auth 无其它独立消费者）。

> **✅ 已定 A（大佬 2026-06-06）**：`@sigla/account` 依赖并封装 `@sigla/hyperliquid-auth`；后者留作 Privy 基础设施层。
> 注：引入依赖链 perps → account → hyperliquid-auth → trade-core（trade-core 暂存，蓝图终态删，P2+ 收敛）。

## D-002：strangler-fig——新写路径与旧 `useCreateOrder` 并存，矩阵跑通才删旧

P1 触及真实下单（替换 working 的旧路径），高风险。新 `usePlaceOrder` 与旧 `useCreateOrder→trade-core PlaceOrderUseCase` 并存；testnet 跑通 limit/market/tif/reduceOnly 全矩阵后，再删旧路径（迁移面）。**不先删**。

## D-003：读路径本期不动

P1 只迁 **写**。行情 / 盘口 / K线 / 仓位 / 历史仍走旧栈（trade-core + 旧 modules）。read tracer `MarkPrice` 暂留，与 read 迁移（P2）一并处理。避免 P1 面过宽。
