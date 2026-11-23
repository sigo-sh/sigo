---
status: accepted
date: 2026-10-30
supersedes: []
amends:
  - 0218-bot-write-action-pipeline
superseded_by: []
amended_by:
  - 0292-tainted-run-autonomy-funds-never-own-write-additive-inert
codified_in: []
---

# 0220. Bot venue 第三方文本：三级信任、按实际输出污染、污染跟模型上下文走

Date: 2026-10-30

## Status

Accepted（[SIGLA-1819](https://linear.app/forsigner/issue/SIGLA-1819) grilling 会话，大佬确认全部推荐项）。§1 – §3 与 §5 的 prompt 规则已落地（SIGLA-1821，首个迁移 `hl__get_account`）；§4 上下文级污染与 §5 确认卡提示已落地（SIGLA-1834：harness 每次模型调用扫描输入 transcript 里的 untrusted 标记，写意图带 `tainted_context` 过闸；卡片标「读过第三方文本」，「`<venue>` + 市场或 token ID」明细待第一个带 (c) 字段的 venue 读 tool 接入时补）。spec 见 [`docs/bot/tool-architecture.md`](../bot/tool-architecture.md) §4。

修订 [ADR-0218](./0218-bot-write-action-pipeline.md) §7 的污染口径：从「本 Run 读过 untrusted 内容」改为「本次模型调用的输入上下文里有 untrusted 包装内容」（§4）。§7 其余（污染即强制 `needs_approval`）不变。

部分取代：SIGLA-1659「HL 研究 tool 的结果可信、不包装」。venue tool 的结构化字段仍可信，自由文本字段改为 untrusted（§1）。

## 修订（2026-11-05，长对话压缩）

[ADR-0242](./0242-bot-long-thread-cold-archive-compaction-and-recall.md) §10、§11 修订。§4 的规则不变，补充和改写如下：

- 摘要不在 `context.messages` 里，污染扫描要覆盖它（`beforeTurn` 和 `contextTainted` 回退两处）。清理和折叠不算移出上下文，只有压缩才算。
- 新增持久、可传递的 Run 级污染位，取代 Consequences 里「按消息记录 untrusted 标记」的设想。摘要隔离污染 Run 的助手文本，占位不写域名。
- **作废**下文 Consequences 最后一条「Routine 会降级为审批，可以放在单独的 bot 里」。Routine 改用窄视图后，同一 bot 的聊天读过网页不再让 Routine 降级。
- **作废**下文 Considered Options「Routine Run 用不带聊天历史的独立上下文」的否决理由。窄视图仍写回线程，不与 ADR-0218 冲突。

## 修订（2026-11-14，connector 内容）

[ADR-0292](./0292-tainted-run-autonomy-funds-never-own-write-additive-inert.md) 修订：Run 级污染位扩成带来源的「污染来源」集合，确认卡列出来源；§1 的三级信任扩到 connector 输出（自加 MCP 输出整段 (c)）；污染 Run 里追加型、内容惰性的自有写可以自动执行。§4 对资金写的规则不变。

## Context

- venue 读 tool 会原样带回第三方撰写的文本：HIP-1 token `fullName`、Polymarket / predict.fun 题面与规则、pump.fun 币名与描述、ERC-20 `name` / `symbol`。
- HL 实测（mainnet `spotMeta`，2026-10-30）：511 个 token，`name` 最长 6 字符、全是字母数字；`fullName` 有 371 个，最长 50 字符，内容是任意句子（如 `"Hyperliquid is a CEX with a couple of extra steps"`）。[官方文档](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/deploying-hip-1-and-hip-2-assets)对两者只给类型 `string`，没有长度或字符集约束，所以 6 字符只是现状。ERC-20 `symbol` / `name` 链上可以是任意字符串。
- ADR-0218 §7 规定污染 Run 之后的写一律人审。如果 venue 文本一律算污染，预测市场 Routine 永远不能闸内自动写，现有 HL spot 读也会污染。
- 业界（[SIGLA-1812](https://linear.app/forsigner/issue/SIGLA-1812)）：只有 Gemini（`<untrusted_context>` 包裹并转义闭合标签）和 OpenClaw（`<<<EXTERNAL_UNTRUSTED_CONTENT>>>` 包裹，`resultContentSource:"network"` 时整个 turn 标污染）在 tool 输出层做了不可信标记，其余几家都没有。
- 一个 bot 只有一条 session（`bot.sessionName`），聊天 Run 和 Routine Run 共用同一份历史。现有 `readUntrusted` 按 Run 打，前一个 Run 读进来的网页内容，下一个 Run 的模型仍然看得到，但下一个 Run 没被标污染。

## Decision

### 1. 出参字符串分三级

| 级 | 内容 | 处理 |
|---|---|---|
| (a) 结构化 | 数值、枚举、协议 ID、地址、时间 | 可信，原样输出 |
| (b) 短标识 | HL `name`、ERC-20 / SPL `symbol` | 防腐层用白名单清洗（字符集 + 长度，如 `^[A-Za-z0-9._-]{1,16}$`，具体正则归实现票）；通过的不包装、不污染；**不通过的按 (c) 处理**（fail-closed） |
| (c) 自由文本 | HL `fullName`、PM / predict 题面与规则、pump.fun `name` 与描述、ERC-20 `name` | 用每次调用随机的 nonce 标记包装，内容里形似标记的串先剥掉；会让上下文变成污染状态（§4） |

网页类 tool（`web_search` / `fetch_url`）是「整段都是 (c)」的特例。

### 2. 只有输出里真有自由文本才污染，自由文本按需取

- venue 的列表和概要 tool 默认只返回 (a)(b)。自由文本走显式入参（如 `includeText: true`）或单独的详情 tool，具体形状归 [Tool 注册、发现与懒加载](https://linear.app/forsigner/issue/SIGLA-1810) 与 [HL MVP 首批 tool 清单](https://linear.app/forsigner/issue/SIGLA-1811)。
- 污染看实际输出：结果里有非空的 (c) 字段才算，不看 tool 能不能输出自由文本。
- Routine 在创建时按 venue 原生 ID 钉住市场，题面在创建确认卡上已经给用户看过，自动跑时不再读题面。

### 3. 由外壳声明、构建器统一执行

- 每个 venue tool 在出参 schema 里声明哪些字段是 (b) `symbolText`、哪些是 (c) `untrustedText`，挂在 ADR-0216 的事实表上。
- ADR-0219 §3 的共享外壳构建器按声明统一清洗、包装、生成 nonce，并算出本次结果的污染位。tool 实现代码不能自己决定。
- 现有 `webProtocol` 的 untrusted 包装收编进同一个构建器。

### 4. 污染跟模型上下文走

本次模型调用的输入上下文里只要还有任何 untrusted 包装内容（包括历史里前面 Run 读进来的），本 Run 就算污染。直到那段内容被压缩或移出上下文窗口，同一 bot 的后续 Run（含 Routine）都不能闸内自动写。

### 5. 用户看得到、模型被告知

- 确认卡和 inbox 审批卡在现有「来源域名」之外，加上「读过第三方文本：`<venue>` + 市场或 token ID」。
- system prompt 的 untrusted 规则从「网页 tool」扩到「所有被包装的字段」。
- 策略闸理由码增加 `tainted_context`，Routine 因此降级为审批时能说清原因。

### 6. 不做字段级数据流追踪

只做上下文级污染位，加上 ADR-0218 §3 的「确认卡由意图结构渲染，不由模型复述」。不判断「下单参数是否来自 untrusted 字段」。

## Considered Options

- **venue 文本整段算污染**（照搬 OpenClaw「网络来源一律污染」）：所有 venue 读 tool 都会污染，Routine 自动写形同虚设。否决。
- **字段级包装但不污染**：包装只是给模型的提示，挡不住注入；资金动作不能只靠 prompt。否决。
- **清洗不通过就置 `null`**：攻击者能借此隐藏标识，且违背 ADR-0219 §2「`null` 只表示读不到或不适用」。否决，改为降到 (c)。
- **污染只按 Run 算**（ADR-0218 §7 原口径）：共享 session 下前一个 Run 读进来的内容会漏进下一个 Run。否决。
- **Routine Run 用不带聊天历史的独立上下文**：能避免聊天污染 Routine，但要推翻 ADR-0218「回执追加进 bot 线程、下一轮从历史里看到」。否决。
- **CaMeL 式按值溯源**：要改造 harness，Think / ThinkHarness 都不支持；收益只是让一部分被污染的写能自动执行。暂不做。

## Consequences

- 每个 venue DTO 要多声明一层字段信任级；漏声明的字符串字段默认按 (c) 处理（实现票落成闸或测试）。
- harness 要能判断模型输入上下文里是否还有 untrusted 包装段（比如按消息记录 untrusted 标记，压缩时同步）。现有网页类 tool 的同一漏洞一并修掉。
- 在同一 bot 里聊天读过题面或网页后，Routine 会降级为审批，直到那段内容移出上下文。用户想保持 Routine 自动写，可以把它放在单独的 bot 里。
