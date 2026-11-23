---
status: accepted
date: 2026-11-17
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 0321. 通用审批协议进 `packages/approval-protocol`：状态机、过期、结算规则与线上投影共用，各能力持有自己的审批种类

Date: 2026-11-17

## Status

Accepted（2026-11-17，SIG-47 打磨会话代拍板）。**泛化** [ADR-0218](./0218-bot-write-action-pipeline.md) §3 的审批实体：语义不变（绑意图哈希、有截止、批准后执行已存意图、拒绝 / 过期永不执行、结算不续跑模型），从 `contexts/bot` 的单一实现提为跨 context 契约。消费方：[ADR-0320](./0320-trade-execution-environment-own-context-and-worker.md) 的 `contexts/trade-execution`，以及 SIG-51 重切后的 bot 各能力 context。

## Context

现在 `contexts/bot/src/domain/entities/approval.ts` 用一个闭合联合 `ApprovalKind = venue_write | persistent_change | computer_effect | external_write`，配一个闭合的理由码表 `APPROVAL_REASON_CODES`。`ApprovalService` 再按动作名分派执行表、按 kind 定 TTL、硬编码 `phoneOnlyActions`。

ADR-0320 把 `venue_write` 的结算权威移到 `apps/execution`。SIG-51 又要把 bot 拆成多个能力 context，各自发布 tool 包。这样会出现多个审批持有者，但它们共用同一套状态机、过期规则、结算端分档和客户端卡片协议。

## Decision

### 1. 落点

新包 `packages/approval-protocol`（`@sigla/approval-protocol`）。React-free，只依赖 `zod`。

- **为什么不放进 SIG-51 的 `packages/agent-tooling`**：`trade-execution` 不是 agent 能力，不该依赖 agent 工具层；反过来 `agent-tooling` 依赖本包。
- **为什么不放 `shared-kernel`**：它是 HL SDK 与协议 VO 的家，审批与 HL 无关。
- **为什么是 `packages/` 不是 `contexts/`**（ADR-0102）：本包只放与业务无关的生命周期规则，不拥有任何业务不变量。哪种写要审批、理由码、TTL 数值、执行什么，都归各能力 context。

### 2. 包里放什么

| 导出 | 内容 |
|---|---|
| `ApprovalStatus` / `ApprovalOutcome` / `APPROVAL_STATUS_RANK` | `pending → approved → executed / failed`，`pending → denied / expired`。rank 用于投影单调前进：pending 0、approved 1、终态 2 |
| `ApprovalEvent` / `nextApproval(state, event)` | 现有 `nextApproval` 原样泛化，入参只要 `{ status, deadline }` |
| `canonicalIntent({ scope, kind, action, intent })` | 键排序序列化。`scope` 取代 `botId`：bot 侧填 botId，execution 填 `origin` 的稳定身份 |
| `SettlementSurface` / `ApprovalDecider` | `"mobile" \| "web" \| "desktop" \| "telegram"`，以及外加的 `"policy"` |
| `ApprovalKindSpec<K, O>` | 每个种类的声明：`kind`、`ttlMs(origin: O)`、`settleOn: readonly SettlementSurface[]`、`editable: boolean` |
| `ApprovalRef` | `{ authority: "bot" \| "execution"; id }`：客户端按 authority 选 API 基址结算 |
| `ApprovalProjection<K, R>` + zod schema | 客户端卡片与 bot 投影共用的线上形状：ref、kind、action、intent、preview、reasonCodes、deadline、status、decidedBy、result、version |
| `ApprovalChangedEvent` + zod schema | Queue 事件：`{ ownerId, ref, status, version, decidedBy, result? }` |
| `ApprovalRepositoryPort<K, R>` / `ApprovalLifecycle<K, R>` | 乐观并发迁移的编排（建、答、过期、驱逐后收口），由现 `ApprovalService` 的 kind 无关部分提出。执行、回读、TTL、结算端都从 `ApprovalKindSpec` 和注入的执行表来 |

### 3. 各能力持有自己的种类

- 种类与理由码是开放的类型参数，不在本包列举。
  - bot 核心持有 `persistent_change` / `external_write` / `computer_effect` 和它们的理由码。
  - `trade-execution` 持有 `venue_write` / `live_deployment` 和交易理由码（含 ADR-0320 新增的 `channel_entry`、`deployment_not_granted`）。
- `phoneOnlyActions` 改为种类声明 `settleOn: ["mobile"]`，不再按动作名特判。
- 客户端解卡按 `kind` 分派渲染器。各种类的意图 / 预览 schema 由持有它的 context 在 `.` 门发布。

### 4. 设计比较（design-it-twice）

- **A（选定）· 泛型协议 + 种类声明**：本包只认生命周期，种类由持有方用 `ApprovalKindSpec` 声明。新增种类不动本包。
- **B · 本包列举全部种类与理由码（闭合联合）**：客户端解码最省事，但每加一种审批都要改公共包，`trade-execution` 与 bot 各能力会经它互相看见对方的种类，违背 SIG-51 的依赖方向（能力只依赖工具层，核心不知道具体能力）。否决。

## Consequences

- `contexts/bot` 的 `approval.ts` / `ApprovalService.ts` 里 kind 无关的部分搬进本包，bot 改为消费方。行为零变化，靠既有审批集成测试守住。
- 客户端审批卡改读 `ApprovalProjection`，并按 `ref.authority` 选结算基址（ADR-0320 §5）。
