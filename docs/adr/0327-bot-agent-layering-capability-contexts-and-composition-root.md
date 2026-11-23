---
status: accepted
date: 2026-11-18
supersedes: []
amends:
  - 0102-directory-four-buckets-and-slicing-constitution
  - 0221-bot-tool-packs-registry-and-deferred-loading
superseded_by: []
amended_by:
  - 0363-bot-layering-dependency-table-revision-and-closing-gate
codified_in: []
---

# 0327. bot 按 agent 分层重切：5 个能力 context + 核心 + 2 个包，`apps/bot` 是唯一组合根

Date: 2026-11-18

## Status

Accepted（2026-11-18，SIG-51 打磨会话代拍板，大佬授权「不背历史包袱、按最佳实践代拍板」）。落地票 SIG-51（父）及其子票。

- **承** [ADR-0320](./0320-trade-execution-environment-own-context-and-worker.md)：交易写、委托、策略闸、执行账本与 HL 读写 tool 归 `contexts/trade-execution`（SIG-47），本 ADR 不重划这部分边界。
- **承** [ADR-0321](./0321-generic-approval-protocol-package.md)：审批生命周期在 `packages/approval-protocol`，本 ADR 只消费；`agent-tooling` 依赖它，反向禁止。
- **承** [ADR-0323](./0323-trading-kernel-platform-runtime-trading-signer-single-source-and-root-gate.md) §5：新 context 的 `.` 门出生即满足包根门规则，不进 baseline。现 `@sigla/bot` 包根收窄归 SIG-112，本 ADR 不重复。
- **修订** [ADR-0221](./0221-bot-tool-packs-registry-and-deferred-loading.md) §1 / [ADR-0288](./0288-connector-manifest-native-or-mcp-runtime-in-owner-do.md) §2：tool 契约与注册断言从 `contexts/bot/src/domain/tools/` 移到 `packages/agent-tooling`；`ToolEffect` 与可见性门控从闭合联合改为开放声明（§3）。
- **修订** [ADR-0102](./0102-directory-four-buckets-and-slicing-constitution.md) §2 的目标态：`contexts/` 加 5 个、`packages/` 加 3 个（§1）。
- 冷归档落 R2 与所有者存储硬上限另见 [ADR-0328](./0328-bot-cold-archive-to-r2-and-owner-storage-hard-cap.md)。

## Context（2026-11-18 实测，develop `11c136f369`）

- `contexts/bot` 1037 个文件、18.1 万行，占全部 context 约三分之一。`.` 门两壳 495 个文件在用，`/server` 门 `apps/bot` 174 个、`apps/desktop` 15 个、`apps/server` 7 个文件在用；另有 `/extension` 门（Chrome 扩展用的桌面金融站点判定）。
- `apps/bot/src/owner/BotOwner.ts` 4178 行，同时是 RPC 面、alarm、连接管理与 35+ 服务的装配点；`apps/bot/src/owner/thinkRuntime.ts` 4360 行，其中 `ThinkAgentRuntime` 一个类约 3400 行，污染追踪、no-training 路由、tool 前后钩子都在类里，没有单测入口。
- `contexts/bot/src/domain/tools/` 约 1.2 万行 + `domain/connectors/hl/` 约 2 千行，把所有能力的 tool 定义收在核心；`toolFacts.ts` 的 `ToolEffect` 列举 `venue_write` / `computer_effect` / `desktop_action` / `external_write`，`ToolFacts` 带 `requiresComputer` / `requiresSkills` / `requiresSkillWrites`——每加一种能力都要改核心。
- 非交易代码对交易 context 的依赖：`application/RoutineService.ts`、`application/ConditionCheckService.ts`（Routine 价格 / 保证金率条件读 perps / portfolio）、`application/ownerAccount.ts`（研究 tool 的账户总览拼 perps + spot + portfolio）、`application/strategy/**` 与 `domain/tools/strategy/**`（策略 tool 调 `@sigla/strategy/server`）。
- `OwnerDatabase`（`infrastructure/sqlite/ownerDatabase.ts`）一个聚合装 47 个仓储，一条迁移序列 v1–v80（`infrastructure/sqlite/schema/v01-10` … `v71-80`），`schema_migrations` 只有一个版本号。
- 执行端：云电脑已是独立 DO `BotComputer`（`apps/bot/src/computer/`），桌面节点的表（`desktopNodes` / `desktopActions` / `desktopApprovers` / `desktopCommands`）仍在 `BotOwner` 的 SQLite 里。import 图上执行端是干净的叶子（引核心 37 处、被核心引 8 处，路径分桶有误分）。

## Decision

### 1. 目标拓扑

| 单元 | 包名 | 内容 | 允许依赖 |
|---|---|---|---|
| `packages/approval-protocol` | `@sigla/approval-protocol` | ADR-0321，SIG-84 落地 | zod |
| `packages/agent-tooling` | `@sigla/agent-tooling` | tool 契约、事实表、内置包与 Connector 清单的类型、注册断言、定义 token 估算、untrusted 标记与文本信任、卡片 kind 登记契约、`RunSource` 词表 | approval-protocol、zod |
| `packages/do-sqlite` | `@sigla/do-sqlite` | DO SQLite 的 `OwnerStorage`、行编解码、**按命名空间**的迁移 runner（§4） | 无业务依赖 |
| `packages/agent-harness` | `@sigla/agent-harness` | 运行循环端口、上下文预算、压缩算法、tool 预算、已加载集 LRU、tool 前后钩子链（§6） | agent-tooling、approval-protocol |
| `contexts/bot`（核心） | `@sigla/bot` | 所有者、Bot、模板、画像、线程（含客户端线程副本与同步）、Run、提案、Channel、污染、平台额度与配额、压缩记录与归档存储 | 上面四个包、shared-kernel、users、conversation-store |
| `contexts/model-access` | `@sigla/model-access` | provider 目录、模型槽、BYOK 凭证信封、托管路由（含 no-training 路由）、模型错误分类 | agent-tooling、shared-kernel |
| `contexts/connectors` | `@sigla/connectors` | 连接、授予、草稿、OAuth、外部服务 Connector（Gmail / Calendar / Drive / Notion / Telegram connector / 自加 MCP）、`external_write` 执行与审批种类、connector 留存 | agent-tooling、approval-protocol、do-sqlite |
| `contexts/skills` | `@sigla/skills` | Skill 内容、官方 skill、导入导出、用量、`read_skill` / `save_skill` | agent-tooling、do-sqlite |
| `contexts/routines` | `@sigla/routines` | Routine、条件与检查节拍、webhook、Routine 视图输入、`propose_routine*` tool | agent-tooling、do-sqlite |
| `contexts/execution-target` | `@sigla/execution-target` | 云电脑与桌面节点：领域、tool 包、桌面审批签名、沙箱档位、`computer_effect` 审批种类 | agent-tooling、approval-protocol、do-sqlite |

- **规则一：能力 context 之间互不依赖，也不依赖核心**。它们要的核心事实（发起 Run、写提案、读 Run 污染、推送）与彼此的事实（Routine 邮件条件要读 Gmail）都声明成本 context 的端口，由 `apps/bot` 实现并注入。
- **规则二：核心不依赖任何能力 context，也不含任何具体 tool 定义**。核心只认 `agent-tooling` 的契约。
- **规则三：任何非 trade-execution 的 bot 单元不依赖交易 context**（perps / spot / portfolio / outcome / strategy / trade-execution）。Routine 价格条件经 routines 的 `MarketConditionReader` 端口，由 `apps/bot` 用 `@sigla/trade-execution/server` 的 HL 读实现；研究 tool 的账户总览随 HL 读 tool 归 trade-execution（ADR-0320）。
- **规则四：`apps/bot` 是唯一组合根**：注册全部 tool 包与 Connector 清单、实现全部跨 context 端口、组合全部迁移集。
- **策略 tool**（`application/strategy/**`、`domain/tools/strategy/**`）归 `contexts/strategy` 的 `/server` 门发布 `STRATEGY_TOOL_PACK`。理由：它们只是 strategy 领域给 agent 的入口，与 trade-execution 发布 HL tool 包同理；放进 bot 任何单元都会让该单元依赖 strategy。开实盘的审批种类 `live_deployment` 归 trade-execution（ADR-0320 §6），策略 tool 只经端口提议。

### 2. 门

| 单元 | `.`（两壳） | `/server`（Worker 与 Electron 主进程） | 其它 |
|---|---|---|---|
| 核心 `bot` | 线程 store / 同步 / 聊天 hook、`BotRuntime` 注入口 | 用例、仓储工厂、迁移集、端口类型 | `/testing` |
| `model-access` | 模型设置 hook | 路由、凭证、目录、迁移集 | `/testing` |
| `connectors` | 连接管理 hook | Connector 清单、用例、仓储、迁移集、审批种类声明 | `/testing` |
| `skills` | skill 管理 hook | tool 包、用例、仓储、迁移集 | `/testing` |
| `routines` | Routine hook | tool 包、用例、端口、仓储、迁移集 | `/testing` |
| `execution-target` | 云电脑面板 hook | tool 包、`BotComputer` 用例、桌面节点协议、`desktopSandboxProfile`、`verifyDesktopApprovalSignature` | `/extension`（从 bot 搬来，零依赖纯函数）、`/testing` |
| 四个包 | 只有 `.`，React-free | — | `agent-tooling` 另开 `/testing`（假 tool 包） |

- `.` 门出生即满足 ADR-0323 §5（只导出类型、`use*`、`*Provider`、`create*Runtime` / `*RuntimeSlot` / `bind*`），`arch:root-gate` 对新包不设 baseline。
- **客户端线程副本留在核心**：`domain/calculators/threadView*`（纯投影）、`application/client/`（同步协议与回放）、`infrastructure/client/`（transport）、`headless/thread/`（store 与 hook）。理由：线程是核心实体，副本只是它的客户端投影；能力在线程里出的卡由各能力在 `.` 门发布卡片解码 schema 与 hook，核心按 `cardKind` 分派（同 ADR-0321 §3 的审批卡）。
- 能力的客户端代码（`application/client/connectors|skills`、`infrastructure/client/skills`、`headless/hooks/{connections,skills,routine,computer}`）随能力搬走。

### 3. `agent-tooling` 的开放契约（design-it-twice）

- **A · 搬家不改形**：`ToolEffect`、`ApprovalKind`、`requires*` 照现状闭合，原样进包。每加一种能力仍要改公共包，且包里会出现 `venue_write`、`desktop_action` 这类具体能力名，与规则二矛盾。
- **B（选定）· 开放声明**：
  - `ToolEffect` 收为三类：`"read"`、`"unattended"`（有副作用、不建审批：现 `computer_local` / `desktop_action`）、`{ approval: K }`（建审批，`K` 是持有能力在 `ApprovalKindSpec` 里声明的种类：`venue_write` / `persistent_change` / `computer_effect` / `external_write` …）。`recovery` 照旧由 effect 推导：`read` 可重跑，其余只报告。
  - 能力特有的事实（`externalWriteClass`、`editableFields`、`taintedAuto`、`policyDimensions`、`approvalTtlMs`）进 `facts.ext: Readonly<Record<string, unknown>>`，由持有能力的 zod schema 在装配期校验；harness 与核心不读 `ext`。
  - `requiresComputer` / `requiresSkills` / `requiresSkillWrites` 改为 `requires: readonly CapabilityGate[]`（`CapabilityGate` 是品牌字符串，能力自己声明，如 `"execution-target.computer"`、`"skills.available"`、`"skills.writes"`）；`ToolScope` 改为 `enabledGates: ReadonlySet<CapabilityGate>`，由组合根按权益与设置算出。
  - 现在按 tool 名特判的地方（`thinkRuntime.ts` 的 `RESTRICTED_COMPUTER_TOOLS`、`budgetExemptTool`、`computerTaintSource` / `desktopTaintSource`）改为事实表字段（`taintSource` 已有，另加 `budgetExempt`），由持有能力声明。
  - 注册断言（名字规则、常驻集定额、connector 单 tool 上限、卡片 kind 已登记、`ext` 校验）进包；**可见集计算**（按 `RunSource`、授予、`enabledGates` 求本 step 可见 tool）也进包，因为它只读契约与 `ToolScope`，不读核心状态。
- **不变量**：搬迁与改形期间给模型的 tool 定义逐字节不变——`toolDefinitions.snapshot.test.ts` 的快照不得改动。改 `ToolEffect` 形状只动 Sigla 侧元数据，不进模型可见的 description / schema。

### 4. 存储：一个 DO、每 context 一套表与迁移集

- **context 不等于 DO**：除云电脑（已是 `BotComputer`）外，核心与 4 个能力仍住同一个 `BotOwner` DO。理由：同一所有者的这些状态要在同一事务里改（如批准提案同时建 Routine 与写线程），拆 DO 会把本地事务变成跨 DO 的最终一致，没有收益。桌面节点的表归 execution-target，物理上仍在 `BotOwner`（节点 WebSocket 连的就是所有者 DO）。
- `packages/do-sqlite` 的 runner 按命名空间迁移：`schema_migrations(namespace TEXT, version INTEGER, applied_at TEXT, PRIMARY KEY(namespace, version))`；每个迁移集 `{ namespace, migrations }` 各自从 v1 连续递增；`migrateNamespaces(storage, sets, now)` 依组合根给的顺序逐集跑，每个版本独立事务（沿用现 runner 的失败即抛、只进不退）。
- **表名前缀 = 命名空间**：`bot_`、`model_`、`conn_`、`skill_`、`routine_`、`xt_`（execution-target）。trade-execution 在自己的 DO 里，不受此约束。runner 装配期断言：一个迁移集只建本前缀的表（解析 `CREATE TABLE` / `CREATE INDEX` 名），违反即启动失败。Think 的私有表 `cf_agents_*` 不归任何迁移集。
- `OwnerDatabase` 拆掉：每个 context 出 `create<Ctx>Repositories(storage, opts)`，`apps/bot` 组合成 `OwnerStores = { bot, model, connectors, skills, routines, executionTarget }`。跨 context 的同事务写由组合根的用例开 `transactionSync` 调多个仓储。
- **无存量用户**：所有迁移集从 v1 重写，不留旧版本链。testnet / mainnet 的 `BotOwner` 旧库：runner 检测到旧版 `schema_migrations`（无 `namespace` 列）即 `deleteAll()` 后从头迁，打结构化日志 `owner_storage_reset_legacy_schema`；这条分支在 SIG-51 收尾票删除。`apps/bot/src/doMigrations.snapshot.json` 改为按命名空间分段。

### 5. `BotOwner` 只留装配与转发：每 context 一个 `RpcTarget` 门面（design-it-twice）

- **A · 平铺转发**：`BotOwner` 保留现在约 185 个 RPC 方法，每个一行转发到用例。行数降了，但 RPC 面仍是一个随能力线性增长的大平面，加能力仍要改 `BotOwner`。
- **B（选定）· 分 context 门面**：`BotOwner` 的 RPC 面只剩每 context 一个方法，返回该 context 的 `RpcTarget` 门面（`owner.connectors()`、`owner.skills()`、`owner.routines()`、`owner.modelAccess()`、`owner.executionTarget()`、`owner.threads()` …），调用方用 promise pipelining（`stub.connectors().list(...)`）一跳完成。门面类住 `apps/bot/src/owner/facades/<ctx>.ts`，只做入参校验与转发到该 context 的用例；`BotOwner` 只剩构造（迁移、组装 `OwnerStores` 与服务）、`fetch` / WebSocket 分派、`alarm` 分派。Workers RPC 支持从 RPC 方法返回 `RpcTarget` 子类并按引用传递（<https://developers.cloudflare.com/workers/runtime-apis/rpc/#class-instances>），DO stub 同样适用。
- alarm：每个 context 声明自己的到期查询与处理器（`AlarmParticipant { nextDueAt(): number | null; fire(now): Promise<void> }`），`BotOwner.alarm` 取最小到期时间并分派。
- 验收口径：`BotOwner.ts` ≤ 800 行，且不含业务分支（只有装配与分派）。

### 6. `thinkRuntime` 拆成可单测的纯模块

`ThinkAgentRuntime` 留在 `apps/bot`，作为 `agents` SDK（Think）的适配器；三类安全不变量各成纯模块，各有单测：

| 模块 | 落点 | 职责 |
|---|---|---|
| 污染账本 `TaintLedger` | `contexts/bot/src/domain/calculators/taint/` | 由 tool 结果与 `facts.taintSource` 累计 Run 污染、合并归档来源（ADR-0292 / ADR-0220）；纯函数，输入 tool 事件序列，输出污染来源集 |
| 模型路由 `ModelRoute` | `contexts/model-access/src/domain/routing/` | 按用途、托管 / BYOK、no-training 约束、熔断状态选 provider 与模型；纯函数 |
| tool 钩子链 `ToolHookChain` | `packages/agent-harness/src/hooks/` | before：可见性复核、配额、预算、审批路由（按 effect）；after：输出校验、untrusted 包装、污染上报、预算扣减。钩子由各能力与核心注册，链本身不认识具体能力 |

- 验收口径：`thinkRuntime.ts` ≤ 1500 行；三模块的单测覆盖现有 integration 测里断言的每条安全不变量（清单由该子票列出）。

### 7. 拆分顺序与每批 CI 绿判据

- 顺序：边界清单 → 迁移 runner（expand）→ 冷归档 R2（ADR-0328，独立切片）→ `agent-tooling`（契约开放化）→ 叶子 `execution-target` → `model-access` → `skills` → `connectors` → `routines` → 策略 tool 进 `contexts/strategy` → `BotOwner` 门面与 `thinkRuntime` 纯模块 → **`agent-harness` 最后**（先把它对核心 / 模型接入 / routines / 审批的依赖反转成端口）→ 收尾（依赖方向闸、删兼容分支）。各批串行，因为都改 `toolPacks.ts`、迁移组合与 `BotOwner` 装配。
- 跨父票前提：
  - 边界清单在 SIG-78 `done` 后开工（SIG-78 已判归 trade-execution / approval-protocol 的文件不进本清单）。
  - `agent-tooling` 在 SIG-84 `done` 后开工。
  - `connectors` 批在 SIG-87 `done` 后开工（HL connector 与写管线已离开 bot）；`routines` 批在 SIG-91 `done` 后（`autoTrade` 已离开 Routine）；策略 tool 批在 SIG-90 `done` 后。
  - 搬 `.` 门导出（headless / client）的批次在 SIG-112 `done` 后开工：先收窄、后搬家，新包不继承 baseline。
- **每批 CI 绿判据**（全部满足才算一批完成）：
  1. `pnpm check` 绿。
  2. `toolDefinitions.snapshot.test.ts` 快照不变（模型可见前缀逐字节不变）。
  3. `apps/bot/src/*.integration.test.ts` 断言不改、全绿；只允许改 import 与装配。
  4. `doMigrations.snapshot.json` 只有本批命名空间的段变化。
  5. 本批搬出的路径在 `contexts/bot/src` 下为空（按边界清单机械核对）。
  6. 不留转发 re-export（无兼容分支）。

### 8. 依赖方向机检（收尾批）

`arch:agent-layering` 探针（CI `pnpm check` 内）：读各单元 `package.json` 依赖与非测试值导入，按 §1 表的「允许依赖」列判；违反即红，指向本 ADR。豁免 cap = 0。与 ADR-0323 的 `arch:root-gate`、SIG-48 的 Worker DAG 闸并列，不合并。

## Considered Options

- **按 DO 拆（每能力一个 DO）**：把同所有者本地事务变成跨 DO 最终一致，且每个能力多一套驱逐 / 唤醒 / alarm。否决，见 §4。
- **能力 context 依赖核心（核心发布 `Run` / 提案端口给能力 import）**：省掉组合根的胶水，但能力之间会经核心间接耦合，核心改一处牵动全部能力。否决，选规则一的「端口由能力声明、组合根实现」。
- **一个 `agent-platform` 大包装 tooling + harness**：harness 依赖面远大于 tooling，合包会让只要契约的 trade-execution / strategy 被迫依赖 harness。否决，两包分开且 harness 最后做。
- **保留单迁移序列、只拆仓储**：拆了代码但表与迁移仍是一锅，加能力仍要在全局序列里抢号。否决，见 §4。

## Consequences

- `packages/` 加 3 个、`contexts/` 加 5 个；CONTEXT-MAP、各新 `CONTEXT.md`、根 `CLAUDE.md`「落点判据」由各批与收尾票同步。
- `apps/desktop`、`apps/mobile` 对执行端的 import 改从 `@sigla/execution-target/{server,extension}` 取；`apps/server` 对推送意图 schema 的 import 改从核心 `@sigla/bot/server` 取（不变）。
- testnet / mainnet 的 `BotOwner` 存储在 runner 批上线时清库一次（无存量用户）。mainnet 上线照常走部署门，清库前编排者向大佬确认一次。
- 子票约 14 张，见 SIG-51。
