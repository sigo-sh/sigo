---
status: accepted
date: 2026-10-30
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 0219. Bot tool 出参：venue 原生 DTO + 统一外壳，账户层汇总是唯一跨 venue 形状

Date: 2026-10-30

## Status

Accepted（[SIGLA-1809](https://linear.app/forsigner/issue/SIGLA-1809) grilling 会话，大佬确认全部推荐项）。部分实现：§2 – §5 与 §6 的改名已落地（SIGLA-1821，首个迁移 `hl__get_account`）。spec 见 [`docs/bot/tool-architecture.md`](../bot/tool-architecture.md) §4。

部分取代：SIGLA-1643 / 1657 的 HL 研究 tool 外壳 `source: "Hyperliquid mainnet"`（拆成 `venue` + `network`，§3）与错误码 `unknown_coin` / `hl_rate_limited` / `hl_unavailable`（改成公共码，§5）。其余输出约定（十进制字符串、单位后缀、精度、`cards` 只带领域 ID）推广为全 venue 约定（§2）。

不变：统一 `Market` 实体禁令（ADR-0024 / ADR-0025 / ADR-0110）。它管 App 领域层；本 ADR 只管 bot tool 出参这一层防腐 DTO，不建领域实体、全局 market store 或跨 venue instrument ID。

## Context

- 读面异质（[SIGLA-1804](https://linear.app/forsigner/issue/SIGLA-1804)）：订单 / 盘口不是通用概念（AMM 没有）。持仓有三种形态：HL 保证金仓位、预测市场 ERC-1155 outcome、AMM / pump token 余额。单位也不一样：HL 十进制串 + sig-fig，PM 6 位整数 + tick，predict 1e18 wei，Uniswap token decimals，Solana lamports。
- 业界（[SIGLA-1805](https://linear.app/forsigner/issue/SIGLA-1805)、[SIGLA-1812](https://linear.app/forsigner/issue/SIGLA-1812)）：pi `outputSchema`、OpenHands `Observation` 给每个 tool 单独定义输出类型；Coinbase Wallet MCP 只在 `get_portfolio` 上给跨资产统一形状；AgentKit / GOAT 返回自由文本。截断方面，pi / opencode / Codex 都附原长度，SAK 静默截断。
- 现有 7 个 HL 只读 tool（`contexts/bot/src/domain/value-objects/researchTools.ts`）已有一套输出约定，按 ADR-0216 要改名 `hl__get_*`。

## Decision

### 1. venue tool 出参用 venue 原生 DTO

`<venue>__*` 的出参用该 venue 的语义与字段（HL `liquidationPx` / `marginMode`、PM outcome / `tokenId`、Uniswap pool）。不定义跨 venue 的 `Position` / `Order` / `Fill` / `Quote` / `Market` 统一形状，也不用「公共核 + venue 扩展字段」。统一的只有外壳（§3）、数值约定（§2）、错误码（§5）。

### 2. 数值约定（全 venue）

- 一律十进制**字符串**，**人类单位**（1.5 USDC，不给 1500000）。wei / lamports / 定点整数在 venue 防腐层换算，模型看不到原始整数；写 tool 入参同样用人类单位，换算归执行适配器。全程 BigNumber。
- 价格、数量保留 venue 原生精度，不重新取整；`…Usd` 2 位，`…Pct` = 比率 × 100，4 位。
- 字段名带单位后缀（`…Usd` / `…Pct` / `…Px`）。非 USD 数量配 `asset` 字段写明币种，不发明 `…Sol` / `…Usdt` 后缀。
- `null` 只表示读不到或不适用，不用 0 代替。

### 3. 统一外壳

venue tool 与账户层 tool 每次都带 `{ asOf, venue, network, truncated?, cards }`：

- `venue` + `network` 取代自由文本 `source`。
- 列表超出上限时显式返回 `truncated: { shown, total }`，不静默截断。
- `cards` 沿用 SIGLA-1623：只带领域 ID 与照抄字段，不带 URL。
- 外壳能标出哪些字段是第三方撰写的文本（HIP-1 token 名、预测市场题面、pump.fun 币描述）。这些字段要不要污染 Run，归 [venue 第三方文本是否污染 Run](https://linear.app/forsigner/issue/SIGLA-1819)，结论见 [ADR-0220](./0220-bot-venue-third-party-text-trust-tiers.md)。

### 4. 标识：venue 原生 ID，可原样回填

每行带 venue 原生标识，字段名照 venue 原样（HL `coin` / `oid`，PM `conditionId` / `tokenId`，pump.fun `mint`，Uniswap token 地址 + `chainId`），能原样回填进同一 venue 写 tool 的入参。没有全局 instrument ID；跨 venue 只出现在账户层，用 `(venue, 原生 id)` 表示。

### 5. 错误码

公共封闭码：`unknown_instrument` / `invalid_input` / `venue_rate_limited` / `venue_unavailable` / `internal`。venue 可以追加自己声明的码，不能重定义公共码。形状沿用 `{ error, message }`，作为结果回给模型，不中断本轮（同 Codex `RespondToModel`）。

### 6. 账户层汇总是唯一跨 venue 形状

- 现有 `get_account_overview` 是 HL 专用（`accountMode`、保证金率、强平价），改名 **`hl__get_account`**，形状基本不变。
- 账户层新开 **`get_portfolio`**：每个（venue, network, 账户地址）一行，带 `totalValueUsd`，加 `holdings[]` 判别联合。`kind ∈ cash | margin_position | token | outcome`，公共核只有 `{ venue, kind, asset, amount, valueUsd, unrealizedPnlUsd? }`，不带 venue 扩展字段。每行带 `detailTool`（venue tool 名），要看细节由模型去调它。
- 估值：读不到价格时 `valueUsd = null`，不估算；稳定币不默认 1:1，按 venue 报价算。
- `get_portfolio` 在 MVP 只有 HL 一家时与 `hl__get_account` 功能重复，倾向于第二个 venue 接入时再上；是否进首批由 [HL MVP 首批 tool 清单](https://linear.app/forsigner/issue/SIGLA-1811) 定。

## Considered Options

- **每类一个跨 venue 统一形状**：永续仓位、outcome、AMM 余额塞进一个 `Position`，要么字段大面积为 null，要么丢掉强平价、到期结算这类关键语义。模型读的是语义，所以否决。理由同 ADR-0216 §2。
- **公共核 + venue 扩展字段**：公共核在订单、成交、报价上薄到没用（AMM 没有订单），扩展字段又让同名字段在不同 venue 含义不同。只在账户层汇总值得做，所以收窄到 §6。
- **自由文本出参（AgentKit / GOAT）**：没有「模型只照抄 tool 数字」的保证，审计与卡片渲染也没有结构。否决。
- **全局 instrument ID**：等于在 bot 里重建统一 `Market` 实体，违背禁令精神，且要维护映射表。否决。

## Consequences

- 每接一个 venue，要为它的每个读 tool 定义 DTO，并在防腐层做单位换算；公共部分只有外壳、数值约定、错误码。
- 模型跨 venue 回答「总资产」只调 `get_portfolio`，不用自己加总；要看细节按 `detailTool` 去调 venue tool。
- 现有 HL tool 迁移：改名 `hl__*`、外壳换成 `venue` / `network`、错误码改名、列表补 `truncated`。
- schema 单一来源放哪、壳怎么按 tool 名渲染卡片，归 [Tool 注册、发现与懒加载](https://linear.app/forsigner/issue/SIGLA-1810)。
