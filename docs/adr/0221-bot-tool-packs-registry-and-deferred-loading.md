---
status: accepted
date: 2026-10-30
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0257-bot-computer-tool-surface-and-model-side-shape
  - 0288-connector-manifest-native-or-mcp-runtime-in-owner-do
  - 0290-connector-effect-class-grant-and-external-write-approval
  - 0293-owner-added-remote-mcp-boundary
  - 0294-connector-tool-exposure-fixed-resident-budget-and-namespaced-search
  - 0295-connections-page-owner-hub-and-per-shell-auth-handoff
  - 0327-bot-agent-layering-capability-contexts-and-composition-root
codified_in: []
---

# 0221. Bot tool 注册：按 venue 打包、事实表推导、token 阈值触发的延迟加载、卡片按 kind 渲染

Date: 2026-10-30

## Status

Accepted（[SIGLA-1810](https://linear.app/forsigner/issue/SIGLA-1810) grilling 会话。大佬授权 agent 按最佳实践决策、不考虑存量负担，agent 一轮摆出全部推荐项后定案）。部分实现：§6 卡片 kind 管道已落地（SIGLA-1821，首个迁移 `hl__get_account`）；§5 延迟加载与 `tool_search` 已落地（SIGLA-1825：上下文窗口取模型名单 `contextWindow`，名单外的模型窗口未知按超阈值处理；定义 token 按 4 字符 ≈ 1 token 估；已加载集落 DO SQLite `bot_loaded_tools`；未加载的 deferred 调用由 AI SDK 按 unavailable tool 拒掉）。spec 见 [`docs/bot/tool-architecture.md`](../bot/tool-architecture.md) §5。

§1 / §2 / §4 部分 Superseded by [ADR-0288](./0288-connector-manifest-native-or-mcp-runtime-in-owner-do.md)：注册单位由 Tool 包改为 Connector 清单；「启用的 venue」泛化为按 bot 授予 connector，细则见 [ADR-0290](./0290-connector-effect-class-grant-and-external-write-approval.md)（§4 由它取代）。§3 事实表、§5 延迟加载、§6 卡片管道不变。

§5 修订 by [ADR-0293](./0293-owner-added-remote-mcp-boundary.md) §5：所有者自加 MCP 的 tool 恒为 deferred，不受 10% 阈值影响；加载其定义即给 Run 记污染来源 `mcp`。

§5 Superseded by [ADR-0294](./0294-connector-tool-exposure-fixed-resident-budget-and-namespaced-search.md)：10% 窗口阈值作废，`exposure` 声明恒生效；常驻集装配期定额（≤ 30 个 / ≤ 12k token）；`tool_search` 按 connector 分组列名、入参 `query | names`、每 Run 5 次；已加载集限额 + LRU；Anthropic / OpenAI 走原生延迟加载。

补全 ADR-0216 §4 留下的事实表其余字段；回答 ADR-0219 留下的两个问题：schema 单一来源放在哪、卡片怎么渲染。

## 修订（2026-11-05，长对话压缩）

[ADR-0242](./0242-bot-long-thread-cold-archive-compaction-and-recall.md) §9、§12 修订 §3：事实表新增必填字段 `clearableOutput`（布尔，无缺省值），注册表断言写类 tool 和 `recovery: "report"` 的 tool 不得为 true。核心层新增 `thread_search`。§4 不变，Routine 继续按 `sources` 收窄 tool。

## 修订（2026-11-09，云电脑工具面）

[ADR-0257](./0257-bot-computer-tool-surface-and-model-side-shape.md) §2 修订 §3：`effect` 新增 `computer_local`（只改云电脑内部状态、外部不可见，推导 `recovery: report`，不建 Approval）；`computer_effect` 收窄为云电脑里对外可见的副作用（浏览器发帖 / 提交表单等），仍对应同名 Approval kind。

## Context

- 现状（可推翻）：11 个 tool 平铺，在 `apps/bot/src/owner/thinkRuntime.ts` 里每轮全量注入，裁剪靠硬编码名单（`ROUTINE_ACTIVE_TOOLS` / `USER_TOOLS_WITHOUT_WEB`）。bot 没有 tool 或 venue 开关。卡片按 tool 名过滤（`RESEARCH_TOOL_NAMES`、`propose_*`）。
- ThinkHarness 在每次模型 step 前都调用 `beforeTurn`，返回的 `activeTools` 逐 step 生效（`agents/harness/think` 0.30），所以不换底座就能做逐 step 可见集。
- BYOK 有四家 provider（anthropic / openai / deepseek / openrouter），任何只有某一家模型才有的服务端特性都不能当作依赖。
- 业界做法（[SIGLA-1805](https://linear.app/forsigner/issue/SIGLA-1805)、[SIGLA-1812](https://linear.app/forsigner/issue/SIGLA-1812)）：
  - 组织：AgentKit `ActionProvider` 和 GOAT plugin 都是「venue 即插件」。
  - 声明：Codex 用 `ToolExposure` 六态 + registry 保留名与撞名检查，pi 用 `exposure` 五态，OpenClaw 用事实表声明 tool 属性。
  - 懒加载：Codex / pi / OpenClaw 用 BM25 tool_search（top-8）。openbot 在搜索描述里内联全量名单（< 4000 字符），强匹配直接回 schema。Claude Code 的 ToolSearch 在 tool 定义超过上下文 10% 时自动开启。Anthropic 文档说 30–50 个 tool 后选择质量下降。
  - 渲染：pi 按 tool 渲染（`renderResult`）。

## Decision

### 1. 注册单位是 Tool 包

每个层或 venue 一个 **Tool 包**：`{ id, layer, venue?, tools: 契约[], executor, policyDimensions?, cardKinds }`。核心层、账户层各一个包，每个 venue 一个包。`apps/bot` 装配时列包，不列单个 tool；加一个 venue 就是加一个包，再加一行装配。

用纯数据加函数，不用类加装饰器（AgentKit / GOAT 的写法）：契约要能被单测、注册表校验和客户端解码器直接读到。

### 2. 契约单一来源在 `contexts/bot`

- 纯契约放 `contexts/bot/src/domain/tools/<pack>/`：名字、description、入参 zod、出参 zod（含 ADR-0220 的字段信任级）、事实表。
- 执行放 `contexts/bot/src/application/<pack>/`，读和签名都只经 venue context 的 `/server` 门。没有 `/server` 门的 venue 先开门。
- venue context **不**知道 bot 的存在（CONTEXT-MAP 上是 Conformist），不开 `/bot` 门，不写 description。description 是 bot 的 prompt 工程和产品文案，变更节奏属于 bot。

### 3. 事实表字段

ADR-0216 已定 `layer` / `venue` / `chain`，本 ADR 补全：

| 字段 | 取值 | 说明 |
|---|---|---|
| `effect` | `read` \| `venue_write` \| `persistent_change` \| `computer_effect` | 后三种都走 ADR-0218 管线，对应同名 `Approval` kind |
| `recovery` | 由 `effect` 推导，不手填 | `read` 推导为 `rerun`，其余推导为 `report` |
| `concurrency` | `parallel` \| `serial` | `serial` 按（venue, network）排队，对应 ADR-0218 的签名队列 |
| `networks` | `mainnet` / `testnet` 子集 | |
| `exposure` | `direct` \| `deferred` | 见 §5 |
| `sources` | `user` / `routine` 子集 | 取代硬编码名单 |
| `taintSource` | 布尔，或由出参 schema 推导 | 网页类恒为 true；venue 类按 ADR-0220 字段级别推导 |
| `cardKinds` | 该 tool 可能产出的卡片 kind | |
| `policyDimensions` | 仅 `venue_write` | 该 venue 声明的闸维度（ADR-0218） |

注册表在装配时断言以下几条，任一不通过就让 Worker 启动失败，单测同样覆盖：

- 名字全局唯一，并匹配 `^[a-zA-Z0-9_-]+$`。
- 前缀与 `layer` / `venue` 一致。
- 非 `read` 的 tool 不能是 `rerun`。
- `cardKinds` 都已在卡片注册表中登记。

包是静态的，只有可见集逐 step 变化。不照搬 Codex 每 step 重建 registry 的做法。

### 4. 每个 bot 启用哪些 venue

- 每个 bot 带一个 **启用的 venue** 白名单。模板给默认值，用户可以在 bot 设置里改。MVP 默认 `["hl"]`。
- 核心层与账户层恒开。网页检索仍受 quota 和 paused 约束。
- 账户层汇总只汇总已启用的 venue。
- 职能说明（instructions）**永远不参与** tool 门控。它是自由文本，可能被注入。
- 写能力不在这里门控，归委托授权与策略闸管（ADR-0217 / 0218）。启用 venue 只决定「看得到哪些 tool」。
- Routine 只能用所属 bot 的集合，再按事实表 `sources` 收窄，不能自行扩展。

### 5. 发现与延迟加载（provider 无关）

- **直出集**：核心层、账户层，加各启用 venue 中 `exposure: direct` 的 tool。
- **延迟集**：启用 venue 中其余的 tool。`tool_search` 是核心层 tool：
  - 对 name + description 做 BM25，返回 top-8，命中项直接附完整入参 schema。
  - description 内联当前可见范围内的全量限定名清单（≤ 4000 字符），模型不搜索也知道有哪些 tool。
- **已加载集**：搜索命中的 tool 加入线程级已加载集。从下一个 step 起，由 `beforeTurn` 的 `activeTools` 放出。线程内只增不减，换 bot 配置时才重算，以保 prompt cache 前缀稳定（pi 把加载记录写进 transcript）。
- **触发**：直出集加已加载集的 tool 定义 token 超过当前模型上下文窗口的 10% 时，`deferred` 声明才生效；没超过时 `deferred` 也直出，`tool_search` 不出现。阈值按 token 而不按个数（同 Claude Code），少数大 schema tool 也算得进去。
- **预算**：`tool_search` 不占 tool 预算，单独上限为每个 Run 3 次。
- **不做**：
  - `tool_call` 代理调用（openbot）：真名调用才保得住逐 tool 的 zod 校验、事实表推导和审计名。
  - Anthropic `defer_loading`：BYOK 下其他 provider 用不了。
  - Code Mode（opencode / Goose / CF）：模型写的代码里藏着写调用，审批看不清，和 ADR-0218 单入口冲突。

### 6. 卡片按 kind 渲染，与 tool 名解耦

- 任何 tool 的出参 `cards[]` 都是判别联合，`kind` 带命名空间：`hl.position` / `hl.order` / `hl.market` / `core.source` / `account.holding` 等。
- 卡片 zod 解码器放 `contexts/bot` 的 `.` 门，三个壳共用。线程读模型扫描所有 tool part 的 `output.cards`，不再按 tool 名过滤。
- 各壳只维护 `kind → 组件` 映射。遇到未知 kind 或解码失败，走通用兜底卡：显示 tool 名加摘要，不可点，不崩。这样新 Worker 和老 App 可以共存。
- kind 只做加法：新字段一律 optional，有破坏性改动就开新 kind。
- 审批卡由 `Approval` 实体驱动（ADR-0218），不看 tool 名。
- 不照搬 pi 按 tool 渲染：同一种卡来自多个 tool（持仓卡既来自 `hl__get_account`，也来自 `get_portfolio` 的明细），而且要三个壳加多个 App 版本共存。

## Considered Options

- **逐 tool 平铺注册**（现状、AgentKit MCP 适配器）：加 venue 时要散改多处，闸维度和执行适配器没有归属。否决。
- **venue context 开 `/bot` 门自发布 tool**：App 侧 context 会背上 prompt 变更，并且依赖方向反了。否决。
- **全量注入**（Gemini / Cline / OpenHands / CF Think）：venue 增多后 tool 选择质量下降，前缀也会变长。只在阈值内保留它作为退化形态。
- **按个数定阈值（30）**：不能反映 schema 体积。改用 token 阈值。
- **只给所有者级 venue 开关，或全开**：不同职能的 bot（盯盘 / 复盘 / 预测市场）需要不同 venue 面，全开会稀释选择。否决。

## Consequences

- 现有 tool 迁移进三个包（核心 / 账户 / `hl`）。`ROUTINE_ACTIVE_TOOLS` / `USER_TOOLS_WITHOUT_WEB` 改由事实表 `sources` 推导。`threadModel` / `proposalModel` 不再按名单过滤。
- `bots` 表加启用 venue 字段，模板加默认值，bot 设置加开关 UI（三壳）。
- 卡片 kind 改为带命名空间，壳侧 `botCardHref` 按新 kind 映射，并补上兜底卡。
- 哪些 HL tool 是 `direct`，归 [HL MVP 首批 tool 清单](https://linear.app/forsigner/issue/SIGLA-1811)。
- 将来接入 MCP / 外部 connector 时，它们以包的形式进注册表，默认 `deferred` + `taintSource`（同 Codex 对 MCP 的默认）。是否接入仍在地图的 fog 里。
