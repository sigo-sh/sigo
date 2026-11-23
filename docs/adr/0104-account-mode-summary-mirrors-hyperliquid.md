---
status: accepted
date: 2026-08-20
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# ADR-0104: 账户模式摘要镜像 Hyperliquid 的跨 context 读投影

- 状态：Accepted
- 日期：2026-08-20
- 决策者：founder / Portfolio + Perps + Spot contexts
- 关联：SIGLA-289、[ADR-0009](./0009-downstream-client-tactical-ddd.md)、[ADR-0010](./0010-context-ui-internal-layout-and-page-boundary.md)、[ADR-0049](./0049-pure-headless-kernel-jsx-in-shells.md)

## 背景

HL Trade 右栏不是一张固定的 Perps 余额卡：它随账户抽象模式切换为 Unified、Portfolio Margin、Manual/Standard 三套摘要，并组合 unified/spot 余额估值、全 Perp DEX cross 风险与 PM 服务端比率。Sigla 原 `Trading Account Summary` 只读主账户的 Perps `AccountSummary`，字段和口径都无法表达这套模式矩阵。

另一个容易误接的量是 `Portfolio Value`：当前 HL Trade 右栏只对 unified/spot balances 按 USDC mark 估值，不含 Vault equity；Portfolio 页面图表的 `Account value` 才包含 Vault balances。两者不得共用 `PortfolioOverview.totalEquityUsdc`。权威来源：[账户抽象模式](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/account-abstraction-modes)、[Portfolio Margin](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/portfolio-margin) 与 2026-08-20 的官方生产 Trade 客户端行为。

## 决策

账户模式摘要由 `@sigla/portfolio` 作为 Conformist 纯读投影拥有：它只消费 Perps 与 Spot 的 Published Language，按官方模式矩阵组合结果；协议字段解码与原始风险语义仍分别归各供应 context，web 壳只负责渲染与格式化。

数值镜像官方全 DEX 口径：Perps 风险按各 DEX 抵押 token 的 USDC mark 折算聚合；Unified ratio、leverage 与 Manual/Standard 指标使用官方客户端判据；Portfolio Margin ratio 与 borrow-cap ratio 采信 HL 服务端字段，不用客户端近似公式代替。Trade Portfolio Value 排除 Vault equity。

UI 对齐官方的标题、字段、顺序、图标、tooltip 语义及 Deposit/Withdraw 相对位置，但继续使用 Sigla token 与 uikit。账户模式未确定时不渲染错误模式；模式确定后允许逐行展示，缺失或失败的数据印 `--`，绝不把未知降成 `0.00`。旧 `Available`、`Margin Used`、`Margin Usage` 退出右栏，本票不把它们迁入其他页面。

## 后果

- 不能用现有主 DEX `AccountSummary` 或含 Vault 的 `PortfolioOverview.totalEquityUsdc` 快速拼出近似面板。
- Perps 与 Spot 需要发布足以构造摘要的归一化只读切片；跨 context 金融派生留在 Portfolio domain/application，React 中不得裸算。
- 回归测试必须覆盖三种模式、全 DEX/多抵押 token、PM 服务端比率、部分失败和隐私遮罩；单一 Unified happy path 不足以证明 parity。
