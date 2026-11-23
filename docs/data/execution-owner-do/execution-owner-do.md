<!-- 生成文件，勿手改。改语义：docs/data/execution-owner-do/annotations.json；改结构：写迁移。重新生成：pnpm schema-docs build execution-owner-do -->
# ExecutionOwner DO 数据字典

> 交易执行环境（ADR-0320）的所有者库：委托 key 密文、交易策略与 kill switch、执行账本、交易审批结算权威、写审计、bot 申报的来源事实快照。每所有者一实例（DO 名 = users 的 user_id），只在 apps/execution。
>
> 线程 / Run / Routine 本体与交易审批的投影（BotOwner DO）；金融状态（订单 / 仓位 / 成交 / 资产，权威在 HL L1）。

- 引擎：Cloudflare Durable Object SQLite（每所有者一实例）；绑定：EXECUTION_OWNER → ExecutionOwner（apps/execution/wrangler.jsonc）
- 迁移：`contexts/trade-execution/src/infrastructure/sqlite/migrationSets.ts`（runner、trade_execution/v1、trade_execution/v2、trade_execution/v3、trade_execution/v4）
- 迁移指纹：`sha256:1cd1a4dff404fe95`（语义层已对齐）
- 通用语言：[contexts/trade-execution/CONTEXT.md](../../../contexts/trade-execution/CONTEXT.md)
- 人读版：[execution-owner-do.html](./execution-owner-do.html)；结构原始数据：[schema.json](./schema.json)

## 约定

- 表 / 索引一律 `te_` 前缀；不挂跨库外键（bot / strategy 的 id 只是引用）
- 时刻列 `*_at` 为 ISO 文本；`deadline` / `valid_until` 为 INTEGER epoch ms
- 委托私钥只以密文存在，进 revoking / 终态的同一条 UPDATE 置空

## 板块与表

| 板块 | 回答的问题 | 表 |
|---|---|---|
| 委托授权 | bot 凭什么替你签名、那把 key 还在不在 | `te_delegation_dek` `te_delegation_removal_watch` `te_delegations` |
| 交易写 | bot 想下单时谁批准、发没发出去、留了什么痕 | `te_live_deployments` `te_routine_trade_grants` `te_trading_policy` `te_venue_executions` |
| 交易审批与来源事实 | 这笔写意图谁批的、凭什么放行、bot 报了哪些收紧事实 | `te_approvals` `te_audit_events` `te_run_claims` |
| 迁移与节拍 | 库迁到第几版、下一拍什么时候醒 | `schema_migrations` `te_marks` |

## 聚合（DDD）

### VenueExecution

- 根：`te_venue_executions`；成员表：`te_venue_executions`
- **执行账本**：保证一张审批在 venue 上至多被尝试一次、发出后永不重发。
- 领域对象：
  - `VenueExecution / nextExecution / hlCloidOf` — `contexts/trade-execution/src/domain/entities/venueExecution.ts`
  - `tradingUsage` — `contexts/trade-execution/src/domain/calculators/write/tradingUsage.ts`：action 预算 / 当日累计按 `submitted_at`
  - `WritePipeline` — `contexts/trade-execution/src/application/write/core/WritePipeline.ts`：登记 → 提交 → 回读 → 驱逐收口

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 一张审批每笔至多一次尝试（单笔写只有第 0 笔） | db | `te_venue_executions` 的 UNIQUE (approval_id, leg) + `register` 的 `ON CONFLICT DO NOTHING` |
| 单号由 `approval_id`（批量下单再加 `leg`）确定性派生（重启后能按它回读） | domain | `hlCloidOf` |
| `submitted` 在发出前一刻置位，之后只回读、永不重发 | domain | `nextExecution`（submitted 不能回 pending）+ `advance` 乐观并发 |
| `outcome_json` 有值 ⇔ settled / unresolved | db | `te_venue_executions` 表级 CHECK |
| `submitted_at` 只在进 submitted 那一刻写一次 | sql | `VenueExecutionRepository.advance` 的 `CASE WHEN ? = 'submitted'` |
| 成交 / 仓位以 HL 为准，账本只记单号 | external | Hyperliquid L1（ADR-0083） |

生命周期「执行尝试」：pending / submitted / settled / unresolved

- pending → submitted：签名完成、发出前一刻
- pending → settled：确定没发出（签名 / 本地校验失败）
- submitted → settled：拿到回执或按 cloid 回读到结论
- submitted → unresolved：回读不到（提示用户核实，不重发）

### TradingPolicy

- 根：`te_trading_policy`；成员表：`te_trading_policy`
- 所有者级**交易策略**与 kill switch；策略闸的输入之一。
- 领域对象：
  - `TradingPolicy / KillSwitch / DEFAULT_TRADING_POLICY` — `contexts/trade-execution/src/domain/entities/tradingPolicy.ts`：`loosenedDimensions` 判调松
  - `TradingPolicySchema` — `contexts/trade-execution/src/domain/entities/tradingPolicySchema.ts`
  - `TradingPolicyService` — `contexts/trade-execution/src/application/write/TradingPolicyService.ts`
  - `writePolicyGate` — `contexts/trade-execution/src/domain/calculators/write/writePolicyGate.ts`：allow / needs_approval / deny

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 每所有者一份；没有行 = 默认策略、kill switch 没拉 | db | `te_trading_policy.id` CHECK (id = 1) + `TradingPolicyRepository.get` 回默认 |
| 库里坏形状的策略回落默认（每笔确认档） | domain | `parseTradingPolicy` |
| kill switch 的变更时间与变更端同空同有 | db | `te_trading_policy` 表级 CHECK |
| 调松策略与解除 kill switch 只在手机会话；收紧与拉下三端都可以 | domain | `TradingPolicyService` + `loosenedDimensions` |
| kill switch 拉下即拒全部新写意图，不碰链上已挂单 | domain | `writePolicyGate` |

生命周期「kill switch」：未拉 / 已拉

- 未拉 → 已拉：任一端拉下
- 已拉 → 未拉：手机会话解除

### Delegation

- 根：`te_delegations`；成员表：`te_delegations`、`te_delegation_dek`、`te_delegation_removal_watch`
- **委托授权**：服务端托管的 venue 代签 key 的签发 / 提交 / 续签 / 撤销 / 到期。DEK 与「旧地址注销盯梢」只服务于委托，归同一聚合。
- 领域对象：
  - `Delegation / nextDelegation / delegationKeyDestroyed` — `contexts/trade-execution/src/domain/entities/delegation.ts`：状态机唯一推进点
  - `AgentAuthorization` — `contexts/trade-execution/src/domain/value-objects/agentAuthorization.ts`：请求 TTL ≤ 10 min、授权期 ≤ 90 天
  - `delegationKeyCustody` — `contexts/trade-execution/src/infrastructure/crypto/delegationKeyCustody.ts`：委托 KEK → 所有者 DEK → 委托 key 三层信封
  - `DelegationService` — `contexts/trade-execution/src/application/delegation/DelegationService.ts`：实例内互斥串行
  - `delegationSubmission` — `contexts/trade-execution/src/application/delegation/delegationSubmission.ts`：旧地址注销闸与退避

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 全库同时至多一个未完结的授权请求 | db | 部分唯一索引 `te_delegations_one_open_request`（表达式 `(request_json IS NOT NULL)`） |
| 请求与其过期时刻同空同有；扣着的签名 / 重试时刻只能挂在未完结请求上 | db | `te_delegations` 四条表级 CHECK |
| 委托 key 只存密文；密文与 IV 同空同有 | db | `te_delegations` CHECK `(key_ciphertext IS NULL) = (key_nonce IS NULL)` + `delegationKeyCustody` |
| 最近一次提交失败只记名额满或其它未识别，原因与时刻成对；HL 原文不入库 | sql | `te_delegations.submit_failure` CHECK 只允许那两个码；`DelegationRepository.recordSubmitFailure` / `clearSubmitFailure` 成对写 |
| 进 revoking 或终态 ⇒ 同一条 UPDATE 销毁 key（销毁即撤销生效点） | sql | `DelegationRepository.transition`（`delegationKeyDestroyed`） |
| 状态只按 `nextDelegation` 推进，乐观并发 | sql | `transition` 的 `WHERE status = ?` |
| 委托地址永不复用（续签即换新 key） | db | `te_delegations.delegate_address` UNIQUE |
| 每个（venue, 网络）至多一份在用委托；续签期间新旧两份并存、新的提交在途时暂停写单 | domain | `DelegationService.issue`（rotate）+ `signingDelegation` |
| 全部写入口在 DO 实例内串行（HL 同一账户同时只许一个 removal 在途） | domain | `DelegationService.exclusive` |
| 到期提醒每份只推一次 | sql | `markExpiryNoticed` 的 `WHERE expiry_notice_at IS NULL` |
| 授权是否真的在链上生效以 HL 为准 | external | HL `extraAgents` / `approveAgent`（ADR-0217） |
| DEK 每所有者一份 | db | `te_delegation_dek.id` CHECK (id = 1) |

生命周期「委托授权」：requested / submitted / active / revoking / revoked / expired

- requested → submitted：手机交回签好的 `approveAgent`，DO 发给 HL
- submitted → requested：HL 明确没收下（旧地址还在注销、吃掉 nonce），等手机重签
- submitted → active：链上核到已生效（请求清空）
- active → revoking：用户撤销（key 当场销毁），签发顶替到丢弃地址的撤销请求
- submitted → revoking：用户撤销（HL 可能已收下，一样要顶替收口）
- revoking → revoked：撤销顶替上链，或手机放弃 / 请求过期
- requested → expired：请求过期未签 / 提交被拒（`request_expired` / `submit_rejected`）
- submitted → expired：请求过期 / 提交被拒
- active → expired：有效期到（`validity_ended`）或被续签换下（`rotated`）

### ExecutionApproval

- 根：`te_approvals`；成员表：`te_approvals`
- **交易审批**：执行环境是唯一结算权威；bot 只存投影（ADR-0320 §5）。
- 领域对象：
  - `ExecutionApproval` — `contexts/trade-execution/src/domain/entities/executionApproval.ts`：生命周期在 `ExecutionApprovals`（`ApprovalLifecycle` + 种类声明）

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 同 bot 同意图未结算的至多一张 | db | `te_approvals_one_pending_intent` 部分唯一索引 |
| 状态迁移只按 `nextApproval`，乐观并发、`version` 单调 +1 | code | `ExecutionApprovalRepository.transition` 以读到的旧状态做 WHERE |
| 资金写批准只认手机 | code | `EXECUTION_APPROVAL_KIND_SPECS.venue_write.settleOn = [mobile]` |

生命周期「交易审批」：pending / approved / executed / failed / denied / expired

- pending → approved：手机批准 / 闸内自动由 policy 放行
- approved → executed：执行成功（或驱逐后按 cloid 回读出结论）
- approved → failed：执行失败 / 回读不出（interrupted）
- pending → denied：任一端拒绝
- pending → expired：deadline 到点（DO 节拍）

### WriteAudit（辅助）

- 根：`te_audit_events`；成员表：`te_audit_events`
- 只追加的写审计。

| 不变量 | 保证方 | 位置 |
|---|---|---|
| 只追加，不改不删 | code | `WriteAuditRepository` 只有 `append` |

### RoutineTradeGrant（辅助）

- 根：`te_routine_trade_grants`；成员表：`te_routine_trade_grants`
- Routine 的「允许自动下单」授权（预算 + 起算时刻）；开与调高只在手机会话。
- 领域对象：
  - `RoutineAutoTrade` — `contexts/trade-execution/src/domain/entities/routineAutoTrade.ts`：预算上下限 = 当日累计 notional 的平台上下限

| 不变量 | 保证方 | 位置 |
|---|---|---|

### RunClaims（辅助）

- 根：`te_run_claims`；成员表：`te_run_claims`
- bot 申报的收紧类事实快照。
- 领域对象：
  - `StoredRunClaims` — `contexts/trade-execution/src/domain/value-objects/write/writeOrigin.ts`：写入前 zod 校验

| 不变量 | 保证方 | 位置 |
|---|---|---|

### Marks（辅助）

- 根：`te_marks`；成员表：`te_marks`
- DO 节拍标记。

| 不变量 | 保证方 | 位置 |
|---|---|---|

### Migrations（辅助）

- 根：`schema_migrations`；成员表：`schema_migrations`
- 迁移版本行（`@sigla/do-sqlite`）。

| 不变量 | 保证方 | 位置 |
|---|---|---|

### LiveDeploymentGrant

- 根：`te_live_deployments`；成员表：`te_live_deployments`
- **实盘部署名册**：所有者批过的开实盘授权与它绑定的 strategy 部署；策略部署来源的写的准入名单。
- 领域对象：
  - `LiveDeploymentGrant / LIVE_GRANT_TTL_MS` — `contexts/trade-execution/src/domain/entities/liveDeploymentGrant.ts`
  - `liveDeploymentVerdict` — `contexts/trade-execution/src/domain/calculators/write/liveDeploymentGate.ts`：allow / bind / deny
  - `TradeExecutionEnvironment.liveRosterVerdict` — `contexts/trade-execution/src/application/TradeExecutionEnvironment.ts`：读名册 + 首笔绑定

| 不变量 | 保证方 | 位置 |
|---|---|---|
| `granted` 没有部署、`live` 必有部署与绑定时刻且未退役、`retired` 必有退役时刻与原因 | db | `te_live_deployments` 表级 CHECK |
| 一个部署至多绑一份授权 | db | `deployment_id` UNIQUE |
| 只有没用过、没过期、币与网络对得上的 `granted` 才能绑；绑定带旧状态条件，并发只有一个赢 | sql | `LiveDeploymentRepository.bind` 的 `WHERE status = 'granted'` + `liveDeploymentVerdict` |
| 名册外的部署、已退役的部署、币或网络对不上的写一律拒（含只减仓） | domain | `liveDeploymentVerdict` + `HlStrategyWrites.submit` |

生命周期「授权」：granted / live / retired

- granted → live：strategy 首笔写带授权绑部署
- granted → retired：10 分钟没绑（节拍）/ 启动没成 / 所有者撤销
- live → retired：部署停止 / 所有者在手机上撤销

保证方：`db` = 约束 / 索引 / 触发器；`sql` = 仓储里的条件写或 batch；`domain` = 领域代码；`external` = 链上等外部权威。

## 表结构

### `schema_migrations` — 迁移版本账

本 DO 各命名空间已跑过的 schema 版本，迁移 runner（`@sigla/do-sqlite` 的 `migrateNamespaces`，ADR-0327 §4）的唯一依据（不用 `PRAGMA user_version`）。表由 runner 自建；每跑完一版插一行，与该版 DDL 在同一事务里。

聚合：Migrations · 主键：(namespace, version) · 引入：runner

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `namespace` | TEXT | PK | 迁移集的命名空间（`outbox` / `bot`；能力 context 搬出后各占一个） | runner |
| `version` | INTEGER | PK | 该命名空间内的迁移版本号（各集从 1 起连续） | runner |
| `applied_at` | TEXT | NOT NULL | 该版在这个 DO 上执行的时间 | runner |

### `te_approvals` — 交易审批

**交易审批**的结算权威（ADR-0320 §5 D2，SIG-88）：`venue_write`（资金写）与 `live_deployment`（开实盘，SIG-90：只在手机批准，批准即写实盘部署名册，不下单）两种。生命周期同通用审批协议（ADR-0321）：建（同 bot 同意图未结算的至多一张）→ 手机批准即执行已存意图 / 拒绝 → 到点过期；闸内自动档由 `policy` 当场放行执行。bot 只存投影，结算后经事务 outbox 投 `approval.changed`。

聚合：ExecutionApproval · 主键：(approval_id) · 引入：trade_execution/2

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `approval_id` | TEXT | PK | 审批 ID（UUID）；bot 的投影沿用同一个 id | trade_execution/2 |
| `bot_id` | TEXT |  | 提出它的 bot（bot 库里的 id，不挂外键）；策略部署来源为 NULL | trade_execution/2 |
| `routine_id` | TEXT |  | 来源 Run 所属 Routine（建卡时按 claims 快照记下）：Routine 自动下单预算按它现算已花；非 Routine 来源为 NULL | trade_execution/2 |
| `source_deployment_id` | TEXT |  | 策略部署来源的部署 id（SIGLA-2041）；与 `bot_id` 至少有一个 | trade_execution/2 |
| `kind` | TEXT | NOT NULL · CHECK(kind IN ('venue_write', 'live_deployment')) | 审批种类：`venue_write` / `live_deployment` | trade_execution/2 |
| `action` | TEXT | NOT NULL | 写 tool 名（`hl__place_order` …），执行表按它分派 | trade_execution/2 |
| `intent_hash` | TEXT | NOT NULL | 规范化意图的 SHA-256（scope = botId）：同 bot 同意图未结算的至多一张（部分唯一索引） | trade_execution/2 |
| `intent_json` | TEXT | NOT NULL · CHECK(json_valid(intent_json)) | 已过 zod 规范化的意图快照：批准后执行的就是它 | trade_execution/2 |
| `preview_json` | TEXT | CHECK(preview_json IS NULL OR json_valid(preview_json)) | 建卡那一刻的报价快照（确认卡展示，不进意图哈希） | trade_execution/2 |
| `source_run_id` | TEXT |  | 来源 Run（bot 库里的 id）；没有 Run 的写调用记 `call:<toolCallId>` | trade_execution/2 |
| `source_tool_call_id` | TEXT | NOT NULL | 来源 tool 调用 id；策略部署来源 = 幂等键（与部署 id 唯一） | trade_execution/2 |
| `reason_codes_json` | TEXT | NOT NULL · CHECK(json_valid(reason_codes_json) AND json_type(reason_codes_json) = 'array') | 策略闸给的人审理由码（JSON 数组）；闸内自动执行为空 | trade_execution/2 |
| `taint_sources_json` | TEXT | NOT NULL · DEFAULT '[]' · CHECK(json_valid(taint_sources_json) AND json_type(taint_sources_json) = 'array') | 建卡时模型上下文的污染来源（JSON 数组，bot 申报） | trade_execution/2 |
| `skills_in_context_json` | TEXT | NOT NULL · DEFAULT '[]' · CHECK(json_valid(skills_in_context_json) AND json_type(skills_in_context_json) = 'array') | 建卡时的在场 skill（JSON 数组，bot 申报） | trade_execution/2 |
| `deadline` | INTEGER | NOT NULL | 过期时刻，**INTEGER epoch ms**：聊天 5 min、Routine 30 min、webhook 5 min；`live_deployment` 24 h | trade_execution/2 |
| `status` | TEXT | NOT NULL · CHECK(status IN ('pending', 'approved', 'executed', 'failed', 'denied', 'expired')) | pending / approved / executed / failed / denied / expired（迁移由 `nextApproval` 判，乐观并发） | trade_execution/2 |
| `result_json` | TEXT | CHECK(result_json IS NULL OR json_valid(result_json)) | executed / failed 的执行结果（原样进回执与 `approval.changed`） | trade_execution/2 |
| `decided_by` | TEXT | CHECK(decided_by IN ('mobile', 'web', 'desktop', 'telegram', 'policy')) | 谁放行的：mobile / web / desktop / telegram（人审结算端）或 `policy`（闸内自动）；资金写批准只认 mobile | trade_execution/2 |
| `version` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(version >= 0) | 每次状态迁移 +1，随 `approval.changed` 外发；投影方按它去重、只前进 | trade_execution/2 |
| `created_at` | TEXT | NOT NULL | 建卡时刻（ISO）；deadline − created_at = 审批时长 | trade_execution/2 |
| `updated_at` | TEXT | NOT NULL | 最后一次迁移时刻（ISO） | trade_execution/2 |
| `resolved_at` | TEXT |  | 进结算态的时刻（ISO）；pending / approved 为 NULL | trade_execution/2 |

表级 CHECK：`(resolved_at IS NULL) = (status IN ('pending', 'approved'))`；`bot_id IS NOT NULL OR source_deployment_id IS NOT NULL`

索引：
- UNIQUE te_approvals_one_pending_intent (bot_id, intent_hash) WHERE status = 'pending' AND bot_id IS NOT NULL
- te_approvals_open (status, deadline) WHERE status IN ('pending', 'approved')
- te_approvals_routine_policy (routine_id) WHERE decided_by = 'policy'
- UNIQUE te_approvals_strategy_write (source_deployment_id, source_tool_call_id) WHERE source_deployment_id IS NOT NULL

### `te_audit_events` — 写审计

写管线与交易策略的**只追加审计**（ADR-0218 §8）：每张审批意图 / 报价 / 闸 / 批准 / 重报 / 提交 / 结案各一条，外加所有者级的 kill switch / 策略变化。

聚合：WriteAudit · 主键：(seq) · 引入：trade_execution/2

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `seq` | INTEGER | PK | 自增序 | trade_execution/2 |
| `bot_id` | TEXT |  | 相关 bot（不挂外键）；所有者级事件 / 策略部署来源为 NULL | trade_execution/2 |
| `approval_id` | TEXT |  | 相关审批；所有者级事件为 NULL | trade_execution/2 |
| `stage` | TEXT | NOT NULL | 审计段（`intent_created` / `quoted` / `gated` / `approved` / `requoted` / `submitted` / `settled` / `unresolved` / `recovered` / `kill_switch` / `policy_changed` …） | trade_execution/2 |
| `detail_json` | TEXT | NOT NULL · CHECK(json_valid(detail_json)) | 该段的结构化细节（不含 key 材料；在场 skill 只记 id + 版本 + 信任） | trade_execution/2 |
| `at` | TEXT | NOT NULL | 发生时刻（ISO） | trade_execution/2 |

索引：
- te_audit_events_approval (approval_id, seq)

### `te_delegation_dek` — 委托 DEK（单行）

每所有者一份数据加密密钥，被「凭证 KEK 经 HKDF 派生的委托 KEK」包裹，用来加密本所有者的全部委托 key。第一次签发委托时建行。

聚合：Delegation · 主键：(id) · 引入：trade_execution/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `id` | INTEGER | PK · CHECK(id = 1) | 固定为 1 | trade_execution/1 |
| `dek_wrapped` | BLOB | NOT NULL | 被委托 KEK 包裹的 DEK（AES-256-GCM） | trade_execution/1 |
| `kek_version` | INTEGER | NOT NULL | 包裹时用的 KEK 版本；KEK 轮换后惰性重包并更新 | trade_execution/1 |
| `created_at` | TEXT | NOT NULL | 首次写入时间；重包不改 | trade_execution/1 |

### `te_delegation_removal_watch` — 旧地址注销盯梢（单行）

本所有者上一次被顶替下来、HL 可能还在异步注销的那个 agent 地址。下一次顶替前先核它已 `missing`，否则 HL 会回 `User has pending agent removal` 并吃掉 nonce；核到已注销、换了网络或盯满 1 小时即删行。

聚合：Delegation · 主键：(id) · 引入：trade_execution/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `id` | INTEGER | PK · CHECK(id = 1) | 固定为 1 | trade_execution/1 |
| `network` | TEXT | NOT NULL · CHECK(network IN ('mainnet', 'testnet')) | 那个地址所在网络 | trade_execution/1 |
| `address` | TEXT | NOT NULL | 被顶下来的旧 agent 地址 | trade_execution/1 |
| `since` | INTEGER | NOT NULL | 开始盯的时刻，**INTEGER epoch ms**；超过 `REMOVAL_WATCH_MAX_MS`（1 h）即视为已注销 | trade_execution/1 |

### `te_delegations` — 委托授权

一行一份**委托授权**（HL 上即一把服务端托管的 agent key）。私钥只以密文存在，进 revoking / 终态时同一条 UPDATE 把密文置空 = 销毁。签发出去、手机还没签完的 `BotAgentAuthorization` 请求也挂在行上，完结即清空；全库同时至多一个未完结请求。行永不删除，地址永不复用。

聚合：Delegation · 主键：(delegation_id) · 引入：trade_execution/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `delegation_id` | TEXT | PK | 委托 ID = 签发它的那份请求的 `requestId`（提交路由按它找回委托） | trade_execution/1 |
| `venue` | TEXT | NOT NULL | 哪个 venue（当前只有 `hl`） | trade_execution/1 |
| `network` | TEXT | NOT NULL · CHECK(network IN ('mainnet', 'testnet')) | mainnet / testnet | trade_execution/1 |
| `principal` | TEXT | NOT NULL | 被代理账户：HL = 所有者 master 地址（小写） | trade_execution/1 |
| `delegate_address` | TEXT | UQ · NOT NULL | 委托 key 的地址（小写）；全库唯一、永不复用 | trade_execution/1 |
| `scope` | TEXT | NOT NULL | 协议给的权限范围，HL = `l1_actions`（签不了提现等 user-signed action） | trade_execution/1 |
| `valid_until` | INTEGER | NOT NULL | 链上授权到期时刻，**INTEGER epoch ms**（签发 + 90 天）；过了即静默停写 | trade_execution/1 |
| `status` | TEXT | NOT NULL · CHECK(status IN ('requested', 'submitted', 'active', 'revoking', 'revoked', 'expired')) | 委托状态，只由 `nextDelegation` 推进 | trade_execution/1 |
| `end_reason` | TEXT | CHECK(end_reason IN ('request_expired', 'submit_rejected', 'validity_ended', 'rotated', 'revoked')) | 进 `expired` / `revoked` 的原因（请求过期未签 / 提交被拒 / 有效期到 / 被续签换下 / 被撤销）；非终态为 NULL | trade_execution/1 |
| `key_ciphertext` | BLOB |  | 委托私钥密文（AES-256-GCM，DEK 加密，AAD 绑所有者 + venue + 网络 + 地址）；NULL = key 已销毁 | trade_execution/1 |
| `key_nonce` | BLOB |  | 上面密文的 IV；与密文同空同有 | trade_execution/1 |
| `request_json` | TEXT |  | 签发出去、尚未完结的授权请求（activate / rotate / revoke）；进 active 或终态即清空。撤销请求挂在被撤的那份上 | trade_execution/1 |
| `request_attestation` | TEXT |  | 请求的服务端证明 `{ attestation, attester }`，手机据此核验请求来源；与请求同清 | trade_execution/1 |
| `request_expires_at` | INTEGER |  | 请求过期时刻，**INTEGER epoch ms**（≤ 10 min）；与 `request_json` 同空同有 | trade_execution/1 |
| `submission_json` | TEXT |  | 被「旧地址还在注销」挡住时扣着没发的签名（nonce 未用，到点由 DO 自己发）；NULL 且 `submit_retry_at` 有值 = HL 已吃掉 nonce，只挡着等手机重签 | trade_execution/1 |
| `submit_attempts` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(submit_attempts >= 0) | 已退避的次数；到 `MAX_SUBMIT_RETRIES`（6）即放弃 | trade_execution/1 |
| `submit_retry_at` | INTEGER |  | 下一次重发 / 允许重签的时刻，**INTEGER epoch ms**；NULL = 没被挡 | trade_execution/1 |
| `expiry_notice_at` | TEXT |  | 到期前 7 天的续签提醒推送已投递的时刻；每份只推一次 | trade_execution/1 |
| `created_at` | TEXT | NOT NULL | 签发时间 | trade_execution/1 |
| `updated_at` | TEXT | NOT NULL | 最近一次写入时间 | trade_execution/1 |
| `activated_at` | TEXT |  | 进 active 的时刻；没激活过为 NULL | trade_execution/1 |
| `submit_failure` | TEXT | CHECK(submit_failure IS NULL OR submit_failure IN ('agent_limit_reached', 'rejected')) | 最近一次 HL 明确拒绝的原因码：`agent_limit_reached`（named agent 名额满）或 `rejected`（其它未识别）。NULL = 没有要给两壳看的失败。没入金等可当场处理的拒绝不记。再次签发或这次提交被 HL 收下后清空。HL 原文不落这列 | trade_execution/1 |
| `submit_failure_at` | INTEGER |  | 上面那次拒绝的时刻，**INTEGER epoch ms**；与 `submit_failure` 成对，仓储一起写、一起清。旧行与没有失败时为 NULL | trade_execution/1 |

表级 CHECK：`(key_ciphertext IS NULL) = (key_nonce IS NULL)`；`(request_json IS NULL) = (request_expires_at IS NULL)`；`submission_json IS NULL OR submit_retry_at IS NOT NULL`；`submit_retry_at IS NULL OR request_json IS NOT NULL`

索引：
- UNIQUE (约束) (delegate_address)
- UNIQUE te_delegations_one_open_request (<expr>) WHERE request_json IS NOT NULL
- te_delegations_slot (venue, network, status)

### `te_live_deployments` — 实盘部署名册

**实盘部署名册**（ADR-0320 §6，SIG-90）：所有者在手机上批过的「开实盘」授权。一行 = 一次授权，`grant_id` 即批它的那张 `live_deployment` 审批的 id（手机会话在 App 直开时是执行环境另发的 id）。`strategy_deployment` 来源的写只认名册里 `live` 的部署（只减仓的写也要过），名册外 / 已退役 / 币或网络对不上一律 `deployment_not_granted`。

聚合：LiveDeploymentGrant · 主键：(grant_id) · 引入：trade_execution/3

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `grant_id` | TEXT | PK | 授权 id（= `live_deployment` 审批 id，或 App 直开时的新 UUID） | trade_execution/3 |
| `deployment_id` | TEXT | UQ | 绑定的 strategy 实盘部署 id；`granted` 时为 NULL，strategy 首笔写带 `grantId` 来时绑上 | trade_execution/3 |
| `network` | TEXT | NOT NULL · CHECK(network IN ('mainnet', 'testnet')) | 授权时的 HL 网络（在用委托的网络，无委托 = 部署网络）；写时网络对不上即拒 | trade_execution/3 |
| `coin` | TEXT | NOT NULL | 被批的币（确认卡上的币，与部署的币不分大小写比对） | trade_execution/3 |
| `script_version` | TEXT |  | 被批的策略版本 id（审计用）；来源是照模拟部署另建时可能为 NULL | trade_execution/3 |
| `status` | TEXT | NOT NULL · CHECK(status IN ('granted', 'live', 'retired')) | granted（已批、等 strategy 绑部署）/ live（已绑、允许写）/ retired（作废） | trade_execution/3 |
| `granted_at` | TEXT | NOT NULL | 授权时刻（ISO） | trade_execution/3 |
| `expires_at` | INTEGER | NOT NULL | `granted` 的作废时刻，**INTEGER epoch ms**（授权后 10 分钟）；绑定后不再看 | trade_execution/3 |
| `bound_at` | TEXT |  | 绑部署的时刻（ISO）；`granted` 为 NULL | trade_execution/3 |
| `retired_at` | TEXT |  | 退役时刻（ISO）；未退役为 NULL | trade_execution/3 |
| `retire_reason` | TEXT | CHECK(retire_reason IN ('expired', 'stopped', 'start_failed', 'revoked')) | expired（没绑就到期）/ stopped（部署停止）/ start_failed（启动没成）/ revoked（所有者在手机上撤销） | trade_execution/3 |

表级 CHECK：`status != 'granted' OR (deployment_id IS NULL AND retired_at IS NULL)`；`status != 'live' OR (deployment_id IS NOT NULL AND bound_at IS NOT NULL AND retired_at IS NULL)`；`(status = 'retired') = (retired_at IS NOT NULL AND retire_reason IS NOT NULL)`

索引：
- UNIQUE (约束) (deployment_id)
- te_live_deployments_open (status) WHERE status != 'retired'

### `te_marks` — 节拍标记

DO 节拍与续期提醒要记住的几个值（按名字一行）：委托巡检的下一拍、strategy 报来的实盘部署数、所有者 user_id（alarm 唤醒时拿不到 DO 名）。

聚合：Marks · 主键：(name) · 引入：trade_execution/2 · WITHOUT ROWID

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `name` | TEXT | PK | `delegation_sweep_at` / `live_deployment_report` / `owner_id` | trade_execution/2 |
| `value_json` | TEXT | NOT NULL · CHECK(json_valid(value_json)) | 值（JSON） | trade_execution/2 |
| `updated_at` | TEXT | NOT NULL | 最后写入时刻（ISO） | trade_execution/2 |

### `te_routine_trade_grants` — Routine 交易授权

**Routine 交易授权**（ADR-0320 §7，SIG-91）：一行 = 一条 Routine 的「允许自动下单」（预算 + 起算时刻）。键是 bot 那边的 `routine_id`（不挂外键，两边不在同一命名空间）。开与调高只在手机会话经 execution HTTP 写，关与调低三端都行；bot 在删 Routine / 触发器改成 webhook 时经 RPC 撤销。闸读它判 Routine 来源的写能否闸内自动，已花额度按执行账本（`routine_id` + `auto` + `submitted_at >= since`）现算；调用方申报的 claims 里没有预算字段。

聚合：RoutineTradeGrant · 主键：(routine_id) · 引入：trade_execution/4 · WITHOUT ROWID

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `routine_id` | TEXT | PK | bot 的 Routine id（逻辑引用） | trade_execution/4 |
| `budget_usd` | TEXT | NOT NULL | 预算（USD 十进制字符串，平台上下限内） | trade_execution/4 |
| `since` | TEXT | NOT NULL | 预算起算时刻：新开 / 调高重新起算，原值重提与调低沿用（已花不因调低清零） | trade_execution/4 |
| `updated_at` | TEXT | NOT NULL | 最近一次写入时间 | trade_execution/4 |

### `te_run_claims` — 来源事实快照

调用方（bot）申报的来源 Run **收紧类事实**快照（ADR-0320 §2 D1）：入口、模型来源、污染、在场 skill、端点上下文、Routine 的授权 / task 可信 / skill 钉住 / webhook 来件。同一 Run 后一次覆盖前一次；批准 / 执行时写管线按 Run 读回，执行环境不回调 bot。

聚合：RunClaims · 主键：(run_id) · 引入：trade_execution/2 · WITHOUT ROWID

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `run_id` | TEXT | PK | bot 的 Run id（没有 Run 的写调用为 `call:<toolCallId>`） | trade_execution/2 |
| `claims_json` | TEXT | NOT NULL · CHECK(json_valid(claims_json)) | `StoredRunClaims`（zod 校验后落库） | trade_execution/2 |
| `updated_at` | TEXT | NOT NULL | 最近一次申报时刻（ISO） | trade_execution/2 |

### `te_trading_policy` — 交易策略（单行）

所有者级的**交易策略**：审批档位 + 闸维度（`policy_json`）+ kill switch，名下 bot 共用。没有行 = 默认策略（每笔确认档）且 kill switch 没拉。

聚合：TradingPolicy · 主键：(id) · 引入：trade_execution/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `id` | INTEGER | PK · CHECK(id = 1) | 固定为 1 | trade_execution/1 |
| `policy_json` | TEXT | NOT NULL · CHECK(json_valid(policy_json)) | 档位与闸维度（形状归 domain `TradingPolicySchema`），每次读都重新校验，坏形状回落默认；只拉过 kill switch 的行里是写入当时的默认策略 | trade_execution/1 |
| `kill_switch_engaged` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(kill_switch_engaged IN (0, 1)) | 1 = kill switch 已拉：拒绝全部新写意图（含已挂确认卡的批准），不碰链上已挂单 | trade_execution/1 |
| `kill_switch_changed_at` | TEXT |  | 最近一次拉 / 解除的时间；从没动过为 NULL | trade_execution/1 |
| `kill_switch_changed_by` | TEXT | CHECK(kill_switch_changed_by IN ('mobile', 'web', 'desktop')) | 拉 / 解除它的会话签发端；与上一列同空同有 | trade_execution/1 |
| `updated_at` | TEXT |  | 策略最近一次保存时间；行只因 kill switch 建出来、策略从没存过时为 NULL | trade_execution/1 |

表级 CHECK：`(kill_switch_changed_at IS NULL) = (kill_switch_changed_by IS NULL)`

### `te_venue_executions` — 执行账本

**执行账本**：一行一次带身份的 venue 写尝试，key = 由 `approval_id`（批量下单再加序号 `leg`）确定性派生的 HL cloid；单笔写一张审批一行，`hl__place_orders` 一个 action 里每笔一行（v38，SIGLA-2209）。`submitted` 在发出前一刻置位，之后无论结局（含 DO 被驱逐）都只按 cloid 回读、永不重发。只管幂等，不是成交权威。 策略部署来源（SIGLA-2041）的 cloid 改由 strategy 的 `liveCloidOf`（部署 + 幂等键 + 腿）派生，重发同一个键按 cloid 读回原行、不重复下单。

聚合：VenueExecution · 主键：(client_order_id) · 引入：trade_execution/1

| 字段 | 类型 | 约束 | 含义 | 迁移 |
|---|---|---|---|---|
| `client_order_id` | TEXT | PK | venue 客户端单号（HL cloid，`hlCloidOf(approval_id)`；批量下单 `hlCloidOf(approval_id, leg)`；最高位恒 1） | trade_execution/1 |
| `approval_id` | TEXT | NOT NULL | 对应审批（逻辑引用）：与 `leg` 一起唯一——一张审批每笔至多一次尝试 | trade_execution/1 |
| `leg` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(leg >= 0) | 该审批里的第几笔（0 起）：单笔写恒 0（v38 前的存量行补 0）；批量下单按入参顺序 0..N-1，各自推进、各自结案 | trade_execution/1 |
| `bot_id` | TEXT |  | 所属 bot（不挂外键：bot 表在另一个 Worker；删 bot 不清账本，账本是交易审计记录，行里的 bot_id 变成软引用，SIG-92）。策略部署来源的写为 NULL，改记 `deployment_id` | trade_execution/1 |
| `deployment_id` | TEXT |  | 策略部署来源（SIGLA-2041）时发起这笔写的 strategy 实盘部署 id；bot 来源为 NULL。与 `bot_id` 至少有一个（表级 CHECK） | trade_execution/1 |
| `venue` | TEXT | NOT NULL | 哪个 venue | trade_execution/1 |
| `network` | TEXT | NOT NULL · CHECK(network IN ('mainnet', 'testnet')) | mainnet / testnet（= 委托网络） | trade_execution/1 |
| `account` | TEXT | NOT NULL | 被代理账户（master 地址） | trade_execution/1 |
| `status` | TEXT | NOT NULL · CHECK(status IN ('pending', 'submitted', 'settled', 'unresolved')) | pending（已登记、确定没发出）→ submitted → settled \| unresolved | trade_execution/1 |
| `request_json` | TEXT | NOT NULL · CHECK(json_valid(request_json)) | 发出去的 wire 内容（不含签名），回读 / 交易用量统计用 | trade_execution/1 |
| `outcome_json` | TEXT | CHECK(outcome_json IS NULL OR json_valid(outcome_json)) | settled / unresolved 的结论；pending / submitted 为 NULL | trade_execution/1 |
| `created_at` | TEXT | NOT NULL | 登记时间 | trade_execution/1 |
| `updated_at` | TEXT | NOT NULL | 最近一次推进时间 | trade_execution/1 |
| `submitted_at` | TEXT |  | 置 submitted 的那一刻，action 预算 / 当日累计 / Routine 自动下单预算都按它计；没发出过为 NULL（v14 前的存量非 pending 行按 `updated_at` 补） | trade_execution/1 |
| `routine_id` | TEXT |  | 来源 Run 所属 Routine（SIG-91，账本自带来源列，不联审批表）：Routine 自动下单已花额度按 `routine_id` + `auto` 现算；非 Routine 来源为 NULL | trade_execution/4 (ALTER) |
| `auto` | INTEGER | NOT NULL · DEFAULT 0 · CHECK(auto IN (0, 1)) | 策略放行（闸内自动执行、没经人审）的那笔为 1；Routine 自动下单预算只数这些（0 / 1） | trade_execution/4 (ALTER) |

表级 CHECK：`(outcome_json IS NULL) = (status IN ('pending', 'submitted'))`；`bot_id IS NOT NULL OR deployment_id IS NOT NULL`

索引：
- UNIQUE (约束) (approval_id, leg)
- te_venue_executions_open (status) WHERE status IN ('pending', 'submitted')
- te_venue_executions_routine_auto (routine_id, submitted_at) WHERE routine_id IS NOT NULL AND auto = 1
- te_venue_executions_submitted (network, submitted_at) WHERE submitted_at IS NOT NULL

## 写路径

| 操作 | 写哪些表 | 原子性 | 文件 | 说明 |
|---|---|---|---|---|
| RoutineTradeGrantRepository.set / revoke | `te_routine_trade_grants` | single | `contexts/trade-execution/src/infrastructure/sqlite/repositories/RoutineTradeGrantRepository.ts` | 会话面 `setRoutineGrant`（开 / 调高只手机）；bot 删 Routine / 改 webhook 经 RPC `revokeRoutineGrant` |
| VenueExecutionRepository.register | `te_venue_executions` | single | `contexts/trade-execution/src/infrastructure/sqlite/repositories/VenueExecutionRepository.ts` | `ON CONFLICT DO NOTHING`，已有即不再尝试 |
| VenueExecutionRepository.advance | `te_venue_executions` | single | `contexts/trade-execution/src/infrastructure/sqlite/repositories/VenueExecutionRepository.ts` | 按 `nextExecution` 条件推进 |
| TradingPolicyRepository.savePolicy / setKillSwitch | `te_trading_policy` | single | `contexts/trade-execution/src/infrastructure/sqlite/repositories/TradingPolicyRepository.ts` | 单行 upsert；首次只拉 kill switch 时连默认策略一起写入 |
| DelegationRepository.saveDek | `te_delegation_dek` | single | `contexts/trade-execution/src/infrastructure/sqlite/repositories/DelegationRepository.ts` | 首次写入或 KEK 轮换重包 |
| DelegationRepository.create | `te_delegations` | single | `contexts/trade-execution/src/infrastructure/sqlite/repositories/DelegationRepository.ts` | 插入 requested：密文 + 签发请求 |
| DelegationRepository.attachRequest | `te_delegations` | single | `contexts/trade-execution/src/infrastructure/sqlite/repositories/DelegationRepository.ts` | 给没有未完结请求的委托挂请求（撤销 / 续签） |
| DelegationRepository.saveSubmission / clearSubmission | `te_delegations` | single | `contexts/trade-execution/src/infrastructure/sqlite/repositories/DelegationRepository.ts` | 扣着 / 挡着的提交与退避 |
| DelegationRepository.recordSubmitFailure / clearSubmitFailure | `te_delegations` | single | `contexts/trade-execution/src/infrastructure/sqlite/repositories/DelegationRepository.ts` | 记下或清掉最近一次 HL 明确拒绝（名额满 / 其它未识别）。没有记录时 clear 不动 updated_at |
| DelegationRepository.markExpiryNoticed | `te_delegations` | single | `contexts/trade-execution/src/infrastructure/sqlite/repositories/DelegationRepository.ts` | 到期前 7 天提醒，只推一次 |
| DelegationRepository.transition | `te_delegations` | single | `contexts/trade-execution/src/infrastructure/sqlite/repositories/DelegationRepository.ts` | 条件 UPDATE：进 active 清请求，进 revoking / 终态同时销毁 key |
| DelegationRepository.setRemovalWatch / clearRemovalWatch | `te_delegation_removal_watch` | single | `contexts/trade-execution/src/infrastructure/sqlite/repositories/DelegationRepository.ts` | 顶替成功后盯旧地址；核到注销 / 超 1 h 删行 |
| migrateNamespaces | `schema_migrations` | batch | `packages/do-sqlite/src/migrate.ts` | DO 构造期按 `TRADE_EXECUTION_MIGRATIONS` 跑 |
| ExecutionApprovalRepository.create | `te_approvals` | single | `contexts/trade-execution/src/infrastructure/sqlite/repositories/ExecutionApprovalRepository.ts` | 建卡（同 bot 同意图未结算的至多一张，部分唯一索引兜底） |
| ExecutionApprovalRepository.transition | `te_approvals` | single | `contexts/trade-execution/src/infrastructure/sqlite/repositories/ExecutionApprovalRepository.ts` | 以读到的旧状态乐观并发迁移，`version` +1；结算后同一同步段入 outbox 投 `approval.changed` |
| WriteAuditRepository.append | `te_audit_events` | single | `contexts/trade-execution/src/infrastructure/sqlite/repositories/WriteAuditRepository.ts` | 只追加 |
| RunClaimsRepository.save | `te_run_claims` | single | `contexts/trade-execution/src/infrastructure/sqlite/repositories/RunClaimsRepository.ts` | 每次 agent 写意图先落快照（upsert） |
| MarkRepository.set / delete | `te_marks` | single | `contexts/trade-execution/src/infrastructure/sqlite/repositories/MarkRepository.ts` | 委托巡检拨拍、strategy 报部署数、DO 名回读 |
| LiveDeploymentRepository.grant | `te_live_deployments` | single | `contexts/trade-execution/src/infrastructure/sqlite/repositories/LiveDeploymentRepository.ts` | `ON CONFLICT DO NOTHING`：批准重试幂等 |
| LiveDeploymentRepository.bind | `te_live_deployments` | single | `contexts/trade-execution/src/infrastructure/sqlite/repositories/LiveDeploymentRepository.ts` | `granted` → `live`，旧状态条件 |
| LiveDeploymentRepository.retire / expireDue | `te_live_deployments` | single | `contexts/trade-execution/src/infrastructure/sqlite/repositories/LiveDeploymentRepository.ts` | 退役（保留第一次原因）；节拍把过期没绑的退役 |

## 跨库 / 链上引用（无外键）

- `te_delegations.delegate_address` ↔ Hyperliquid `extraAgents`（`approveAgent` 批出的 agent）：是否仍有效以链上为准
- `te_delegations.principal` ↔ Hyperliquid Master Wallet：= owner.master_address
- `te_venue_executions.client_order_id` ↔ Hyperliquid 订单 cloid：回读 `orderStatus` 用；成交以 HL 为准
- `te_venue_executions.deployment_id` ↔ strategy-owner-do 的部署（同一所有者的 StrategyOwner DO）：不同存储，没有外键；strategy 经 `TradeExecutionRpc` 发写时自报，执行环境凭名册核对它是否在册（SIG-90），并用它记出处和派生 cloid（SIGLA-2041）
- `te_approvals.bot_id` ↔ BotOwner DO `bot_bots.bot_id`：不同 Worker 的库，没有外键；删 bot 不删审批与账本
- `te_approvals.approval_id` ↔ BotOwner DO `bot_approvals.approval_id`（`authority = execution` 的投影）：投影按 `approval.changed` / `approvals(ids)` 对账推进

## 保留与清理

- `te_routine_trade_grants`：关 / 撤销即删行；Routine 删除或改成 webhook 时 bot 经 RPC 撤；随硬删
- `te_venue_executions`：不删（交易用量与 Routine 预算按它现算）；随 bot 级联删
- `te_trading_policy`：不删；随硬删
- `te_delegations`：不删：终态行保留（key 已销毁），地址不复用；随硬删
- `te_delegation_dek`：不删；随硬删
- `te_delegation_removal_watch`：核到旧地址已注销、换了网络或盯满 1 h 即删行
- `te_approvals`：永不删除（审批是交易留痕）；所有者硬删的跨 Worker 清理待 SIG-92 / SIG-48
- `te_audit_events`：只追加，不删；同上待硬删编排
- `te_run_claims`：按 Run 覆盖，不单独清理；待硬删编排
- `te_marks`：按名字覆盖；委托巡检撤拍即删该行
- `schema_migrations`：迁移版本行，不清理
- `te_live_deployments`：不删：退役行保留作审计；随所有者硬删（待 SIG-92 / SIG-48 的跨 Worker 清理）

## 敏感度

| 字段 | 级别 | 说明 |
|---|---|---|
| `te_delegations.key_ciphertext` | secret | 能替所有者在 HL 签 L1 action 的私钥密文 |
| `te_delegations.key_nonce` | secret | 同上 |
| `te_delegation_dek.dek_wrapped` | secret | 解开全部委托 key 的 DEK |
| `te_delegations.submission_json` | secret | 扣着没发、nonce 未用的 master 签名；泄露即可被抢先提交 |
| `te_venue_executions.request_json` | personal | 发出的下单内容 |
| `te_delegations.delegate_address` | public | 链上公开 |
| `te_approvals.intent_json` | personal | 交易意图（币种 / 方向 / 金额 / master 地址） |
| `te_run_claims.claims_json` | personal | 污染来源域名、在场 skill、webhook 来件信号 |

未列出的字段视为 internal。

## 业务流程

### 🧾 聊天里下一笔每笔确认的单

1. bot 经 `TradeExecutionRpc.request` 提交写意图 → `te_run_claims` 落来源快照
2. 写管线报价、过闸（读 `te_trading_policy` / `te_delegations`）→ `te_approvals` 建 pending 卡、`te_audit_events` 记意图 / 报价 / 闸
3. 手机 `POST /approvals/:id/answer` 批准 → 执行：`te_venue_executions` 登记单号、签名提交、回读结案；`te_approvals` 迁 executed（version +1）
4. 同一同步段入 outbox → alarm 投 `approval.changed` → bot 推进投影、挂回执

## 设计要点

- **🔐 委托 key 只在这里**：委托根 `DELEGATION_KEK` 与 attestation key 只绑 apps/execution；bot / strategy 只能经端口提交写意图，端口上没有执行 / 回读。
- **📮 收紧类事实由调用方报、放宽类自己读**：`te_run_claims` 只存会让闸更严的事实；委托、档位、额度、kill switch 永远读本库（ADR-0320 §2 D1）。

## 关系图

```mermaid
erDiagram
  te_venue_executions ||..o{ te_approvals : "approval_id"
  schema_migrations {
    TEXT namespace PK
    INTEGER version PK
    TEXT applied_at
  }
  te_approvals {
    TEXT approval_id PK
    TEXT bot_id
    TEXT routine_id
    TEXT source_deployment_id
    TEXT kind
    TEXT action
    TEXT intent_hash
    TEXT intent_json
    TEXT preview_json
    TEXT source_run_id
    TEXT source_tool_call_id
    TEXT reason_codes_json
    TEXT taint_sources_json
    TEXT skills_in_context_json
    INTEGER deadline
    TEXT status
    TEXT result_json
    TEXT decided_by
    INTEGER version
    TEXT created_at
    TEXT updated_at
    TEXT resolved_at
  }
  te_audit_events {
    INTEGER seq PK
    TEXT bot_id
    TEXT approval_id
    TEXT stage
    TEXT detail_json
    TEXT at
  }
  te_delegation_dek {
    INTEGER id PK
    BLOB dek_wrapped
    INTEGER kek_version
    TEXT created_at
  }
  te_delegation_removal_watch {
    INTEGER id PK
    TEXT network
    TEXT address
    INTEGER since
  }
  te_delegations {
    TEXT delegation_id PK
    TEXT venue
    TEXT network
    TEXT principal
    TEXT delegate_address UK
    TEXT scope
    INTEGER valid_until
    TEXT status
    TEXT end_reason
    BLOB key_ciphertext
    BLOB key_nonce
    TEXT request_json
    TEXT request_attestation
    INTEGER request_expires_at
    TEXT submission_json
    INTEGER submit_attempts
    INTEGER submit_retry_at
    TEXT expiry_notice_at
    TEXT created_at
    TEXT updated_at
    TEXT activated_at
    TEXT submit_failure
    INTEGER submit_failure_at
  }
  te_live_deployments {
    TEXT grant_id PK
    TEXT deployment_id UK
    TEXT network
    TEXT coin
    TEXT script_version
    TEXT status
    TEXT granted_at
    INTEGER expires_at
    TEXT bound_at
    TEXT retired_at
    TEXT retire_reason
  }
  te_marks {
    TEXT name PK
    TEXT value_json
    TEXT updated_at
  }
  te_routine_trade_grants {
    TEXT routine_id PK
    TEXT budget_usd
    TEXT since
    TEXT updated_at
  }
  te_run_claims {
    TEXT run_id PK
    TEXT claims_json
    TEXT updated_at
  }
  te_trading_policy {
    INTEGER id PK
    TEXT policy_json
    INTEGER kill_switch_engaged
    TEXT kill_switch_changed_at
    TEXT kill_switch_changed_by
    TEXT updated_at
  }
  te_venue_executions {
    TEXT client_order_id PK
    TEXT approval_id
    INTEGER leg
    TEXT bot_id
    TEXT deployment_id
    TEXT venue
    TEXT network
    TEXT account
    TEXT status
    TEXT request_json
    TEXT outcome_json
    TEXT created_at
    TEXT updated_at
    TEXT submitted_at
    TEXT routine_id
    INTEGER auto
  }
```
