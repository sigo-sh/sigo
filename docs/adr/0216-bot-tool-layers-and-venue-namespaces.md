---
status: accepted
date: 2026-10-30
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0288-connector-manifest-native-or-mcp-runtime-in-owner-do
codified_in: []
---

# 0216. Bot tool 分层：核心 / 账户 / venue 命名空间 / 云电脑，不做跨 venue 通用写原语

Date: 2026-10-30

## Status

Accepted（[SIGLA-1806](https://linear.app/forsigner/issue/SIGLA-1806) grilling 会话，大佬确认全部推荐项）。尚未实现。spec 见 [`docs/bot/tool-architecture.md`](../bot/tool-architecture.md)。

§1 部分 Superseded by [ADR-0288](./0288-connector-manifest-native-or-mcp-runtime-in-owner-do.md)：`venue` 层改为 `connector` 层，venue 是 connector 的一种；命名规则 `<connectorId>__*` 沿用本 ADR。

## 修订（2026-11-10，执行端建模）

[ADR-0261](./0261-bot-desktop-node-tool-surface-and-execution-target-model.md)：第四层「云电脑」改为「执行端」（`ToolLayer` 的 `computer` 改为 `execution`），下挂 `computer__*`（云电脑）与 `desktop__*`（桌面节点）两个包；§5「云电脑层永不签名」扩为「执行端层永不签名」。

## Context

- Sigla Bot 首个 venue 是 Hyperliquid，架构须容纳 Polymarket、predict.fun、Uniswap、pump.fun。现有 11 个 tool 平铺在 `ThinkAgentRuntime` 里，无 venue 概念。
- 五个 venue 的签名形态互不相同，订单簿 / 挂单不是通用概念（AMM 没有）（[SIGLA-1804](https://linear.app/forsigner/issue/SIGLA-1804)）。
- 业界做法：GOAT 把通用原语挂在钱包层、venue 做插件；AgentKit 全平铺；ElizaOS 用 umbrella `subActions` 收一族子操作（[SIGLA-1805](https://linear.app/forsigner/issue/SIGLA-1805)）。OpenClaw / Gemini 用事实表声明 tool 的种类与归属（[SIGLA-1812](https://linear.app/forsigner/issue/SIGLA-1812)）。

## Decision

### 1. 四层

| 层 | 装什么 | 前缀 |
|---|---|---|
| 核心 | 不碰 venue 账户的能力：网页检索、画像、Routine、提醒、记忆、`tool_search`、`propose_*` | 无 |
| 账户 | 跨 venue 的**只读**汇总：总资产、多链地址 | 无 |
| venue | 一个 venue 的读与写 | `<venue>__` |
| 云电脑 | Sandbox 终端 / 文件、持久浏览器、computer use（M1 不实现，只留位） | `computer__` |

### 2. 不做跨 venue 通用写原语

不提供 `place_order({ venue, ... })` 这类原语。写操作只在 venue 层。理由：签名形态与订单语义按 venue 不同，通用参数会让模型选错 venue；参数级策略规则 `(tool, venue, coin, notional ≤ X)` 需要 venue 自己的参数。也不用 umbrella tool 收子操作——破坏性子操作会藏在分派里，审批看不清。

### 3. 命名

`<venue>__<verb>_<noun>`，双下划线分隔，例如 `hl__place_order`、`polymarket__buy_outcome`。不用点号（OpenAI / DeepSeek function name 只允许 `[a-zA-Z0-9_-]`，BYOK 须兼容）；不用单下划线（与 snake_case 分不清边界）。现有 7 个 HL 只读 tool 改名 `hl__get_*`。

### 4. 层与 venue 由事实表声明

每个 tool 在一张事实表里声明 `layer` / `venue` / `chain`；注册、权限、并行、恢复从声明推导，不靠文件位置或名字前缀猜。事实表其余字段归注册与写管线两项决策。

### 5. 云电脑层永不签名

云电脑层拿不到签名能力。它产出的意图回到 Worker，调用 venue 层写 tool，走同一条写操作管线。资金动作只有一个入口。

## Considered Options

- **全通用原语（A）**：被 SIGLA-1804 的 venue 异质性否决。
- **只分 venue 命名空间（B）**：跨 venue 总资产这类只读汇总无处安放，模型要逐 venue 调用再自己加总。
