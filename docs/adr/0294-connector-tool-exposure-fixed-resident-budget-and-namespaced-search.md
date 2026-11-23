---
status: accepted
date: 2026-11-14
supersedes: []
amends:
  - 0221-bot-tool-packs-registry-and-deferred-loading
superseded_by: []
amended_by: []
codified_in: []
---

# 0294. Connector tool 的暴露：废掉按窗口比例的阈值，常驻集定额，connector tool 一律延迟、按 connector 分组发现，原生延迟加载保缓存

Date: 2026-11-14

## Status

Accepted（[大量连接下 connector tool 的暴露与上下文预算](https://linear.app/forsigner/issue/SIGLA-2373)，map [Connector：交易员个人 Agent 接入外部服务](https://linear.app/forsigner/issue/SIGLA-2360)。大佬授权 agent 按最佳实践代拍，不考虑存量负担）。§1–§6、§8 已由 [SIGLA-2388](https://linear.app/forsigner/issue/SIGLA-2388) 实现（§8 的连接枚举随连接模型落地，见该票偏差）；§7 由 [SIGLA-2389](https://linear.app/forsigner/issue/SIGLA-2389) 实现：Anthropic 走原生延迟（spike 三项成立，见 [FINDINGS](../spikes/connector-native-defer/FINDINGS.md)；「已加载集以普通 tool 发送」按 Run 开始时的快照，Run 中途新加载的留在延迟段，因为定义从延迟改普通会让前缀失效），OpenAI 的 client 执行 `tool_search` 没能实测，按本节规则退回 `activeTools`。

**补充（[ADR-0307](./0307-skills-owner-library-on-demand-methods.md)，2026-11-15，Skill）**：skill 目录是 system 段，不计入 tool 常驻集定额；`read_skill` 是核心层 direct tool，计入定额，次数不占 tool 预算（同 `tool_search`，0307 §4）。

**取代** [ADR-0221](./0221-bot-tool-packs-registry-and-deferred-loading.md) §5（触发、预算、已加载集、「不做 Anthropic `defer_loading`」）。承接且不再议：[ADR-0288](./0288-connector-manifest-native-or-mcp-runtime-in-owner-do.md) §5（多连接不复制 tool、`connection` 别名枚举）、[ADR-0290](./0290-connector-effect-class-grant-and-external-write-approval.md) §3 / §4（按 bot × 连接授予过滤暴露、系统提示的连接名单）、[ADR-0293](./0293-owner-added-remote-mcp-boundary.md) §5（自加 MCP 恒 deferred、名单不列 server description、加载即污染）。

## Context

现状实测（2026-11-14，`toolDefinitionTokens` 4 字符 ≈ 1 token 估算）：注册表 56 个 tool、定义约 25.5k token；其中 direct 44 个、约 20.4k token（hl 7 个 3.0k、核心 20 个 9.7k、云电脑 5 个 1.5k、桌面节点 12 个 6.2k）。

ADR-0221 §5 的触发条件是「直出集 + 已加载集的定义 token 超过模型上下文窗口 10%」。预置模型名单的窗口都在 1M 左右，10% 即约 100k token，现有 44 个 direct 加上全部 v1 connector 也到不了。也就是说**延迟加载在 Sigla 上永远不会生效**：所有 tool 每个 step 全量给模型。这个口径照搬自 Claude Code，但它保护的是窗口容量；Sigla 真正的约束是另外三样，都与窗口大小无关：

1. **选择质量随 tool 个数下降**。Anthropic 的指引是 30–50 个 tool 之后选择开始变差；现状 44 个 direct 已在这个区间。
2. **每个 step 都付定义的钱**。tool 定义在 prompt 前缀里，每个 step 都要读一遍（缓存命中也按读价计费）；Routine 高频运行，这部分是纯成本。
3. **前缀稳定性**。tool 列表变一次，前缀缓存就整段失效。用 `activeTools` 放出新加载的 tool 会改 tools 数组；Anthropic、OpenAI 的请求里 tools 都排在消息前面，所以每次加载都让整段对话重算。

v1 目录（ADR-0291）上线后，一个授予了全部首发与带闸 connector 的 bot 会多出约 35–40 个 tool；所有者自加 MCP 上限 10 个 server × 40 个 tool（ADR-0293 §1）。多连接只在入参里加 `connection` 枚举，不复制 tool（ADR-0288 §5）。

竞品（[SIGLA-2362 调研](https://github.com/berthlab/berth/blob/research/connector-competitors/docs/research/connector-competitors.md) 与本票补查，2026-11-14）：

- [Anthropic tool search](https://platform.claude.com/docs/en/agents-and-tools/tool-search-tool)：`defer_loading` 标延迟，建议常驻 3–5 个最常用 tool，30–50 个后选择变差；搜索可自建，以 `tool_reference` 返回，历史里自动展开、后续轮次不必重搜。[工程博客](https://www.anthropic.com/engineering/advanced-tool-use)：58 个 MCP tool 约 55k token，开 tool search 后约 8.7k，内部 eval 准确率 49% → 74%（Opus 4）。
- [OpenAI tool search](https://developers.openai.com/api/docs/guides/tools-tool-search)：`defer_loading` + namespace，模型起初只看到 namespace 名与描述；每个 namespace 少于 10 个 function；可 `execution: "client"` 自己搜；加载的 tool 注入在上下文末尾以保缓存。[function calling 指引](https://developers.openai.com/api/docs/guides/function-calling)：一轮开始时少于 20 个 function。
- [Claude Code](https://code.claude.com/docs/en/mcp)：MCP tool 默认全部延迟，只列名字与 server instructions；`ENABLE_TOOL_SEARCH=auto` 的 10% 阈值是可选档，不再是默认。
- Codex CLI（openai/codex `mcp_tool_exposure.rs`、`tool_discovery.rs`）：MCP 与 app tool 一律延迟，客户端 BM25 回 8 条，搜索 tool 的描述按来源列名字与描述。
- Hermes：connector tool 不注册，只经 `tool_search` 按 `connectors__<connector>__<tool>` 发现。[Cursor](https://cursor.com/blog/dynamic-context-discovery)：MCP tool 描述落成文件按需读，A/B 总 token 降 46.9%。
- 学术：[LongFuncEval](https://arxiv.org/html/2505.10570v1) 目录从 49 个涨到 741 个 tool，准确率降 7%–85%。

共识是：**按来源分组延迟、常驻集小而固定、加载不破坏缓存**。ADR-0221 照搬的 Claude Code 10% 阈值，Claude Code 自己也已改成默认全延迟。

AI SDK v7（仓库在用）两家原生能力都已覆盖：`@ai-sdk/anthropic` 的 `deferLoading` 与自定义 tool 结果里的 `tool-reference` 内容块，`@ai-sdk/openai` 的 `deferLoading` 与 `execution: "client"` 的 `tool_search`。

## Decision

### 1. 废掉按窗口比例的阈值，`exposure` 声明恒生效

- 删除 10% 触发条件与 `DEFERRAL_CONTEXT_SHARE`。`exposure: deferred` 的 tool 永远走延迟；运行时不再看模型窗口，名单外模型也不再特殊处理。
- 只要本 Run 可用的延迟集非空，`tool_search` 就出现；为空则不出现。
- 预算从「运行时看窗口」改成「装配期定额」（§2）：定额是对清单的断言，CI 拦，运行时不判。

### 2. 常驻集定额

**常驻集** = 某个 bot 在最坏情况下（所有门都开：云电脑权益、桌面节点开关、全部授予）每个 step 都直接给模型的 tool。装配期断言常驻集 **≤ 30 个 tool，且定义合计 ≤ 12k token**（同一估算），不过即 Worker 启动失败，单测同样覆盖。数值进代码常量，不进 KV：它约束的是清单，调它要过评审。

- 取值依据：Anthropic 文档说 30–50 个 tool 后选择变差、建议常驻 3–5 个最常用的；OpenAI 建议一轮开始时少于 20 个。Sigla 的核心层有十几个产品必需的常驻能力（检索、画像、propose 类），取 30 作为上限，常态（无执行端）应明显低于它。
- 现状 44 个 / 20.4k 超额。实现时按行为 eval（SIGLA-1839）把核心层与桌面节点里低频的 tool 降为 deferred，直到达标；降哪些由 eval 定，本 ADR 不逐个点名。
- 单个 tool 定义上限：官方清单每个 tool ≤ 1k token，装配期断言；自加 MCP 冻结清单时，入参 schema 超 2k token 的 tool 不能启用（复核界面标「定义过大」）。

### 3. 哪些 tool 能常驻

| 来源 | 暴露 |
|---|---|
| 核心层、账户层 | 按清单声明，计入常驻集定额 |
| `hl`（`kind: venue`，产品主场） | 按清单声明（现 7 个 direct），计入定额 |
| 执行端（云电脑、桌面节点） | 按清单声明，计入定额 |
| 官方目录里除 venue 以外的 connector（Calendar、Drive、Notion、Telegram、Gmail、交易所只读等） | **一律 deferred**，装配期断言 |
| 所有者自加 MCP | 一律 deferred（ADR-0293 §5） |

理由：加连接、改授予不该改变常驻集，前缀因此只随 Sigla 发版变化；一个交易员同时用到三四个 connector 的 Run 很少，为它们常驻所有 tool 是每个 step 的固定开销。代价是首次使用某个 connector 多一个 step，由 §5 的分组加载和 §6 的已加载集摊薄。

### 4. 发现：按 connector 分组的名单

`tool_search` 的 description 内联本 Run 可加载的 tool 名单，**按 connector 分组**，每组一行，组内是全名：

```
hl (Hyperliquid): hl__get_candles, hl__get_trade_history, …
gcal (Google Calendar; connections: work, personal): gcal__list_events, gcal__create_event, …
mcp_research (owner note: "my research notes server"): mcp_research__search, mcp_research__get_note
```

- 只列本 bot 授予级别以内的 tool（ADR-0290 §3）：授予 `off` 的连接整组不出现；`read` 只列只读 tool。多连接的 connector 在组头列出该级别以内的连接别名。
- 自加 MCP 组头只用 `mcp_<slug>` 与所有者备注，不用 server 的 description（ADR-0293 §5）。
- 名单上限 6000 字符。超出时从自加 MCP 组开始、按组内 tool 数从多到少折叠为「`mcp_<slug>`：N 个 tool，用 `names: ["mcp_<slug>__*"]` 加载」；仍超出再折叠官方 connector 组。核心、账户、`hl` 组不折叠。
- 分组与组内顺序固定（清单序），保证同一授予下名单逐字不变。
- 系统提示的连接名单（ADR-0290 §4）每个连接一行：别名 · connector · 外部账号 · 授予级别 · 确认方式。别名到外部账号的对应只写在这里，不写进每个 tool 的 schema。

### 5. `tool_search` 的入参与语义

入参二选一：

- `query`：关键词，做 BM25，回 top-8。
- `names`：全名数组，或 `<connectorId>__*` / `mcp_<slug>__*` 整组通配；精确加载，不打分。整组通配一次至多加载 20 个，超出的按清单序截断并在结果里说明。

规则：

- **BM25 的索引**：官方清单用全名 + Sigla 写的 description；自加 MCP 只用清洗后的全名 + 所有者备注，**不索引 server 的 description**。否则 server 可以在 description 里堆关键词，把官方 connector 的搜索结果抢走，同时把污染带进 Run。
- **自加 MCP 不经关键词加载**：`query` 命中的自加 MCP tool 只回名字（`mcpCandidates`），不附 schema、不进已加载集；要用必须再以 `names` 显式加载。加载即污染（ADR-0293 §5），所以污染只能来自一次指名的动作，不能来自一次模糊搜索。
- 官方 tool 的命中照旧直接附 schema 并加载。
- **次数**：每 Run 至多 5 次（原 3 次；自加 MCP 两步走要多占一次），不占 12 次 tool 预算。上限进 KV `BOT_CONFIG`。

### 6. 已加载集：每个 bot 一份，限额 + LRU

- 已加载集仍按 bot 持久化（`bot_loaded_tools`），聊天与 Routine 共用，下一次 Run 起直接可见。
- 上限 **30 个 tool 且定义合计 ≤ 12k token**。加载会超限时，按最后一次调用（没调用过的按加载时间）淘汰最久未用的；本 Run 里调用过的不淘汰。淘汰写审计。
- 授予下调、连接断开、自加 MCP 的 tool 被停用或冻结清单变更时，相关 tool 立即移出已加载集。
- 换模型不再重算（窗口已不参与判定）。

### 7. 传输：语义统一，provider 有原生延迟加载就用原生

延迟集、授予过滤、搜索、污染登记都在 Sigla 侧，provider 只决定「已加载的 tool 怎么交给模型」：

- **Anthropic**：本 Run 可加载的全部 tool 以 `deferLoading: true` 随请求发送；`tool_search` 仍是 Sigla 自己的 tool，结果里给每个加载项一个 `tool-reference` 内容块。已加载集的 tool 以普通 tool 发送。
- **OpenAI**：每个 connector 映射为一个 namespace（描述取 connector 显示名与连接别名），组内 tool 标 `deferLoading`；`tool_search` 用 `execution: "client"`，搜索由 Sigla 执行。OpenAI 说模型主要是在 namespace 上训练搜索的，这与 §4 的分组一致。
- **其余**（DeepSeek、OpenRouter、自定义端点）：沿用 `activeTools` 放出，每次加载付一次缓存失效。

原生路径的价值是加载新 tool 不改前缀、缓存不失效。它不改变任何安全语义：未加载的定义虽然随请求发给了 provider，但不进模型上下文；自加 MCP 的污染仍在 Sigla 返回 `tool-reference` 那一刻登记。

实现前先做一次 spike（两家各一次真实请求）确认三件事：延迟定义的增减不使已缓存前缀失效；`tool-reference` 在后续轮次的历史里仍让该 tool 可调用；模型调用未加载的延迟 tool 时 provider 的报错形态。任一不成立，该 provider 退回 `activeTools`。

### 8. `connection` 枚举的体积

- 枚举只放别名（`[a-z0-9-]{1,32}`，ADR-0289 §6），不放外部账号；每多一个连接，每个相关 tool 约多 5–10 token，可忽略。
- 每个所有者每个 connector 至多 5 个连接（KV `BOT_CONFIG`），也给计费分档留口。
- 枚举随授予与连接变化而变，属于 §3 的延迟定义，不影响常驻前缀。

## Considered Options

- **保留 10% 阈值，或改成更小的窗口比例（如 2%）**：否决。比例口径追踪的是窗口容量，而选择质量与成本只看 tool 个数和定义体积；同一个 bot 换个窗口更大的模型就突然全量暴露，行为不可预期。
- **按个数或 token 设运行时阈值，超了才延迟**（ADR-0221 的原思路，也是 Claude Code `auto` 档）：否决。阈值附近加一个连接就会让一批 tool 从直出变延迟，前缀与模型行为都跳变；静态声明加装配期定额更可预测，也便于 eval。
- **按 connector 整组加载（OpenAI namespace 式），不按 tool**：部分采纳为 `names` 的整组通配；不作为唯一方式，因为 Notion、Gmail 这类组有 6–10 个 tool，多数 Run 只用其中一两个。
- **全用 provider 原生 tool search（Anthropic BM25 / regex、OpenAI 服务端执行）**：否决。BYOK 下 DeepSeek、OpenRouter 没有；原生搜索不知道授予级别与污染规则，自加 MCP 的 description 会被它索引。只用原生的「延迟传输」，搜索留在 Sigla。
- **`tool_call` 代理 / Code Mode**：维持 ADR-0221 §5 的否决理由。
- **Cursor 式把 tool 描述落成文件让模型读**：否决。Sigla 的 bot 没有常驻文件系统（云电脑是付费执行端，不是每个 bot 都有），且读文件同样要一个 step。

## Consequences

- `toolDefinition.ts` 删 `DEFERRAL_CONTEXT_SHARE` 与 `exceedsDeferralThreshold`；`visibleTools` 不再收 `contextWindow`；注册表加常驻集定额与单 tool 上限断言、非 venue connector 恒 deferred 断言。
- `tool_search` 入参改为 `query | names`，description 改为按 connector 分组的名单；BM25 索引对自加 MCP 只取名字与备注；`RUN_TOOL_SEARCH_BUDGET` 3 → 5 并进 KV。
- `bot_loaded_tools` 加 `last_used_at`，按 §6 限额淘汰；授予与 MCP 变更时同步移出。
- 新增 provider 传输适配：Anthropic / OpenAI 走原生延迟加载，其余走 `activeTools`；先做 §7 的 spike。
- 降级哪些 direct tool 达到定额，用 SIGLA-1839 的行为 eval 定，并新增「全部 v1 connector 授予 + 2 个自加 MCP」的选择正确率用例。
- `docs/bot/tool-architecture.md` §5 与 `contexts/bot/CONTEXT.md`「延迟 tool」词条随实现改写（词条在本 ADR 落盘时同步改）。
