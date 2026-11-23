---
status: accepted
date: 2026-11-17
supersedes: []
amends:
  - 0188-bot-server-hosted-agent-key-execution-topology
  - 0285-strategy-deployment-writes-through-bot-write-pipeline
superseded_by: []
amended_by: []
codified_in: []
---

# 0320. 交易执行环境独立成 `contexts/trade-execution` 与 `apps/execution`：委托 key 只绑执行 Worker，bot / strategy 只能提交写意图

Date: 2026-11-17

## Status

Accepted（2026-11-17，SIG-47 打磨会话代拍板，大佬授权「不背历史包袱、按最佳实践代拍板」）。

- **部分取代** [ADR-0188](./0188-bot-server-hosted-agent-key-execution-topology.md) §2.1 / §2.7：执行环境（agent key、nonce 流、策略闸、预算、kill switch、执行账本）不再住 `apps/bot` 的所有者 DO，改住 `apps/execution` 的 `ExecutionOwner` DO。「每所有者一份执行环境、一把 key、一条 nonce 流」不变，「server 永不是金融状态权威」（ADR-0083）同样约束 `apps/execution`。
- **部分取代** [ADR-0285](./0285-strategy-deployment-writes-through-bot-write-pipeline.md) §1 的入口 `StrategyWriteRpc`：strategy 的实盘写改走 `apps/execution`，`StrategyWriteRpc` 删除。ADR-0285 §2–§8（幂等、闸、覆盖层、只减仓免额度、用量合并）语义不变，随代码搬进 execution。
- **补充** [ADR-0306](./0306-channel-v1-telegram-private-chat.md) §7：Telegram 发起的一轮里产生的交易写永不闸内自动，由策略闸强制，不再只靠结算端分档。
- [ADR-0217](./0217-bot-venue-delegation-custody-model.md) 的托管模型（信封加密、按所有者 DEK、销毁即失效）不变，只换住处与根密钥。
- 通用审批协议另见 [ADR-0321](./0321-generic-approval-protocol-package.md)。

## Context

2026-11-17 全仓架构评审（SIG-47）：委托 key 的托管、策略闸、写管线、执行账本都住在 `contexts/bot` + `apps/bot`，与 LLM 运行时同一个 Worker、同一个 DO。

- **爆炸半径**：LLM 运行时是全仓攻击面最大的进程（prompt injection、自加 MCP、云电脑 / 桌面节点输出、Telegram 入口）。它和签名 key 同进程，一旦被利用就能签任意 L1 action。
- **strategy 写入口**（`apps/bot/src/routes/strategyWriteRpc.ts`）只校验形状，`ownerId` / `deploymentId` 由调用方给；bot 不对照自己批过的部署。策略来源的只减仓写不受档位与 kill switch 约束（ADR-0285 §5，有意设计）。效果是 `apps/strategy` 拿到全体所有者的签名代理权（潜在，只证到代码这么写）。
- **Telegram 入口**：`apps/bot/src/owner/BotOwner.ts:639-645` 把 Telegram 来文以 `source: "user"` 入 Run；`GateContext` 没有入口字段。所有者开了闸内自动档、Telegram 账号被接管时，一句话就能在额度内自动下单，与 ADR-0306 §7「Telegram 身份泄露动不了钱」不一致（潜在）。
- **单根密钥**：委托 KEK、模型凭证 / 连接密钥信封、WS ticket、桌面节点 MAC、OAuth state 都由同一个 `CREDENTIAL_KEK` 经 HKDF 派生。
- 写管线与 `domain/connectors/hl/`（读 tool + 写意图 tool）互引成簇；审批（单个 `ApprovalService`）同时服务交易写与 connector 对外写。

## Decision

### 1. 落点与命名

- **`contexts/trade-execution`**（包名 `@sigla/trade-execution`）：交易执行环境的领域与用例。
  - 通用部分：委托授权、交易策略与 kill switch、策略闸、执行账本、`venue_write` 审批、实盘部署名册、Routine 交易授权。
  - 按 venue 的适配器：`src/venues/hl/`，HL 的读 tool、写意图 tool、写管线放在一起。
  - 门：`.` 只放两壳要的线上契约与 headless hook；`/server` 放 Worker 壳用的 DO 用例、端口与 tool 包；`/testing` 放 fake。
- **`apps/execution`**：新 Worker（`sigla-execution-testnet` / `sigla-execution-mainnet`），委托 KEK **只**绑这里。
- **术语**：「执行环境」改名「交易执行环境（Trade Execution Environment）」，避开与[执行端](../../contexts/bot/CONTEXT.md)只差一字。

### 2. 信任边界：放宽只住 execution，bot 只申报收紧事实

execution 的输入分两类：

| 类 | 内容 | 谁说了算 |
|---|---|---|
| **放宽类**（让 execution 更愿意自动签） | 委托、交易策略档位与额度、kill switch、Routine 交易授权与预算、实盘部署名册 | **只住 execution**，只能由所有者会话在 execution 改；调松与解除 kill switch 仍只在手机（ADR-0197） |
| **收紧类**（只会让结论更严） | 污染、模型来源、自定义端点上下文、Routine task 不可信、在场 skill 未钉、入口（Telegram）、webhook 信号 | 调用方（bot）**申报** |

- **理由**：bot 被攻破时，最坏是谎报收紧事实，在所有者设定的闸内自动信封（单笔 / 当日 notional、action 预算、白名单、禁用动作）里自动下单；签不了提现与转账（agent key 本就签不了，ADR-0188 §1），也放宽不了任何上限。这是可接受、可写清的上界。
- 推论：现在 `RoutineGateInput` 里的 `delegationActive`（execution 自己知道）与 `remainingBudgetUsd`（放宽类）不再由调用方给，改由 execution 用自己的授权与账本算。

### 3. 存储单元：每所有者一个 `ExecutionOwner` DO

- 以 users 的 `user_id` 命名（同 `BotOwner`）。SQLite 表：委托与加密 key、交易策略设置、Routine 交易授权、实盘部署名册、执行账本、`venue_write` 审批、审计事件。
- 写车道（每（venue, 网络）串行）随写管线搬来，仍在 DO 内。
- 无存量用户：不迁移。bot 侧旧表在收尾票里删除，testnet / mainnet DO 可清库重建。

### 4. 写意图端口

execution 对调用方（bot、strategy）只暴露提交与只读查询，不暴露执行与回读：

```ts
interface TradeExecutionPort {
  /** 提交写意图：当场执行（闸内自动）/ 建审批 / 拒绝。按 idempotencyKey 幂等，重发回原结果。 */
  request(ownerId: string, request: WriteIntentRequest): Promise<WriteIntentOutcome>;
  /** 委托、档位、kill switch 的只读摘要（readiness，含 strategy 开实盘前检查要的字段）。 */
  readiness(ownerId: string, query: ReadinessQuery): Promise<ExecutionReadiness>;
  /** 按 id 读审批投影（bot 对账用）。 */
  approvals(ownerId: string, ids: readonly string[]): Promise<readonly ApprovalProjection[]>;
}
```

- `WriteIntentRequest` = `{ venue, network, action, intent, origin, idempotencyKey }`。`intent` 是已过 zod 规范化的写意图；`origin` 是判别联合：
  - `{ kind: "user", entry: "app" | "telegram", runId, toolCallId, claims }`
  - `{ kind: "routine", routineId, runId, toolCallId, webhook?, claims }`
  - `{ kind: "strategy_deployment", deploymentId, writeKey }`
  - `claims` 是第 2 节的收紧类事实。
- `execute`（审批结算后执行）与 `recover`（驱逐后按 cloid 回读收口）是 execution 内部用例，不上端口。理由：端口上有 `execute`，调用方就能触发签名，等于把签名能力还给 bot。
- 方向：bot → execution、strategy → execution、execution → server（会话复验）。execution 不绑 bot 或 strategy，与 SIG-48 的 DAG 一致。

### 5. 审批：execution 是 `venue_write` 的结算权威，bot 只持投影

- 交易写审批（`venue_write`）与开实盘授权（`live_deployment`，第 6 节）的状态机、过期、结算都在 execution。客户端经会话直连 `apps/execution` 结算，结算时实时复验会话（SIG-48 定的「动钱环节保留实时复验」）。结算端分档照 ADR-0306 §7：Telegram 按钮结算不了这两类。
- bot 侧只存**审批投影**（`ApprovalRef = { authority: "execution", id }` + 卡片渲染要的快照 + 状态），用来在线程里出卡、挂回执、推送。
- 一致性：
  1. 结算、执行、过期之后，execution 往 Queue `EXECUTION_EVENTS` 投 `approval.changed { ownerId, id, status, version, result? }`。至少一次投递，按 `(id, version)` 幂等，状态只前进（ADR-0321 的单调序）。
  2. bot 消费后更新投影，在应用那一刻挂回执（`receiptAfterMessageId` 由 bot 定），并推送给在连客户端。
  3. 兜底对账：线程打开、客户端重连、bot DO 唤醒时，对仍为 pending / approved 的投影调 `approvals(ids)` 拉一次，以 execution 为准覆盖。
  - 闸内自动执行的写由 `request` 同步回结果，事件照发（幂等）。
- strategy 也消费 `EXECUTION_EVENTS` 的 `kill_switch.changed`，暂停实盘部署（取代现在 bot → strategy 的通知，SIGLA-2051）。

### 6. strategy 写入口改道 execution，名册由 execution 持有

- 删除 `StrategyWriteRpc`。strategy 的 `LiveTradingGateway` 改由 execution 实现（`request` 的 `strategy_deployment` 来源 + `readiness`），另加 `retireDeployment(ownerId, deploymentId)`。
- **实盘部署名册**：每条 = `(deploymentId, network, coin, 授权时的脚本版本哈希, 状态 granted → live → retired)`。
  - 开实盘由 bot 的 `start_live_deployment` 提议，在 execution 建 `live_deployment` 审批，只能在手机结算。批准后名册加一条 `granted`，发 `approval.changed`。
  - bot 收到后调 strategy 启动，strategy 启动成功后由 `request` 的首笔或 `readiness` 绑定转 `live`。`granted` 10 分钟内没绑定即作废。
  - strategy 停止 / 启动失败时调 `retireDeployment`。所有者也可在手机上直接在 execution 撤销（不经 strategy）。
- execution 对 `strategy_deployment` 来源：`deploymentId` 不在名册（或已 retired、或 coin / network 对不上）一律拒，理由码 `deployment_not_granted`。ADR-0285 §5 的只减仓免额度只给名册内的部署。
- strategy 仍以调用方身份给 `ownerId`。strategy 被攻破的上界从「全体所有者的签名代理权」收到「各所有者名册里已授权部署在其 coin 上的写，受该所有者策略闸约束」。

### 7. Routine 交易授权住 execution

`Routine.autoTrade`（预算 + 起算时刻）从 bot 的 Routine 实体移到 execution 的 `routine_trade_grants`（键 `(ownerId, routineId)`），已花额度按 execution 账本现算。打开与调高在手机经 execution 设置。bot 删 Routine 时调 `revokeRoutineGrant`。

### 8. Telegram 入口进闸

- Run 持久记录入口 `entry: "app" | "telegram"`（Routine / webhook Run 不适用）。
- 写意图的 `origin.entry === "telegram"` 时，策略闸对任何档位都至少给 `needs_approval`，加理由码 `channel_entry`，且这张卡只能在手机结算（ADR-0306 §7「推到手机」由闸强制）。

### 9. 密钥分根

| 根 secret | 绑定 Worker | 派生用途（HKDF info 隔离） | 轮换语义 |
|---|---|---|---|
| `DELEGATION_KEK` | `apps/execution` 独占 | 委托 KEK → 按所有者 DEK → 委托 key | 重包 DEK |
| `CREDENTIAL_KEK` | `apps/bot` | 模型凭证、连接密钥信封 | 重包 DEK |
| `TOKEN_MAC_ROOT` | `apps/bot` | WS ticket、桌面节点 MAC、OAuth state | 直接换，旧 token 自然过期 |

- **为什么是三根不是四根**：分根要防的是跨信任域与轮换语义不同。同一 Worker、同一轮换语义下用 HKDF 按用途隔离是标准做法（NIST SP 800-108）。拆四根只多 secret，不多隔离。
- 各根都保留 `*_PREVIOUS` 轮换窗口。

## Considered Options

- **只把 key 移到一个签名微服务，管线留在 bot**：签名服务只核「这是合法 L1 action」，判断不了这笔该不该签（闸在 bot）。bot 被攻破就能让它签任意下单，隔离等于没做。否决。
- **execution 只存审批，bot 结算后转发**：bot 能伪造结算。否决，结算必须由客户端会话直达 execution。
- **端口暴露 `execute` / `recover`**：见第 4 节，否决。
- **审批状态 bot、execution 双写同步**：两个权威。否决，改为单权威 + 投影 + 对账。

## Consequences

- 两壳多一个 API 基址（execution），委托、交易策略、kill switch、交易审批结算、Routine 交易授权的端点都搬过去。签名活路径变更，须 testnet 两壳验（根 `CLAUDE.md`）。
- bot 的写意图 tool 执行变成一次 service binding RPC。HL 读 tool 仍在 bot Worker 本地跑（不需要 key）。
- 新增 Queue `EXECUTION_EVENTS`（生产者 execution，消费者 bot、strategy）。
- 拆分批次见 SIG-47 子票。
