---
status: accepted
date: 2026-11-05
supersedes: []
amends:
  - 0218-bot-write-action-pipeline
superseded_by: []
amended_by:
  - 0307-skills-owner-library-on-demand-methods
  - 0328-bot-cold-archive-to-r2-and-owner-storage-hard-cap
  - 0370-routine-drops-skill-refs-keeps-auto-trade-open-catalog
codified_in: []
---

# 0242. Bot 长对话：冷归档压缩、约束账本、线程回读与画像自动写

Date: 2026-11-05

## Status

Accepted。决策来自 [SIGLA-1966](https://linear.app/forsigner/issue/SIGLA-1966) 地图的 16 张票，大佬逐项确认或授权代决。§14「与自定义端点的交叉」是收口时新写的：ADR-0241 晚于这些票，它们都没考虑到这一层。

**修订（[ADR-0307](./0307-skills-owner-library-on-demand-methods.md)，2026-11-15，Skill）**：§11 Routine 视图不放 skill 目录，引用的 skill 正文（≤ 3 份）预载进输入消息，表加一行；task 来源可信判定扩为「task + 引用」，`propose_routine_update` 可改引用（0307 §9）。§9 / §3：`read_skill` 结果可被清理水位清、不进摘要输入，摘要前置块列本线程用过的 skill 名（0307 §4.3）。

修订 [ADR-0218](./0218-bot-write-action-pipeline.md) §3（回执台账块）、[ADR-0220](./0220-bot-venue-third-party-text-trust-tiers.md) §4 与 Consequences（清理不算移出上下文、摘要也要扫、Routine 不再被聊天牵连）、[ADR-0221](./0221-bot-tool-packs-registry-and-deferred-loading.md) §3（`clearableOutput`）、[ADR-0229](./0229-bot-thread-incremental-sync-protocol-and-shell-neutral-thread-store.md)（`loadOlder` 跨归档）、[ADR-0239](./0239-bot-hosted-model-and-model-allowance.md) §2 / §3 / §4（用途 `compaction`、计量范围、托管上下文上限）。统一 [ADR-0188](./0188-bot-server-hosted-agent-key-execution-topology.md) 的「记忆」说法。不修订 ADR-0221 §4：Routine 继续按 `sources` 收窄 tool。

取代 Linear 文档《Agent 长对话上下文管理：背景与竞品对比》第 8 节的 8.2（Think 压缩挂钩、cache-preserving、段落结构、逐 Run 清理、占位写域名）与 8.3（overlay、trigram、写入走提议）。实现拆在 [SIGLA-2003](https://linear.app/forsigner/issue/SIGLA-2003)。

**修订（2026-11-05，上线顺序）**：方案不变，改三处先后。

- **Routine 不降级单独放开**（§10、§11）。这是方案里唯一放宽真实资金安全的行为，上线开关默认关，压缩验收后由 [SIGLA-2027](https://linear.app/forsigner/issue/SIGLA-2027) 放开，mainnet 开启前由大佬确认。ADR-0220 修订段「不再让 Routine 降级」以本条为准。
- **清理水位移出阶段一**（§9）。决策票的粗算只是小赚，等真实用量证明值得再做（[SIGLA-2012](https://linear.app/forsigner/issue/SIGLA-2012)）。没有水位时，§6 的软触发和硬上限直接走压缩。
- **删 v1 路径不等 14 天观察**（不变量 12）。没有依赖 v1 连接的存量用户（[SIGLA-1905](https://linear.app/forsigner/issue/SIGLA-1905)）。

**修订（2026-11-06，§14 的落法，[SIGLA-2025](https://linear.app/forsigner/issue/SIGLA-2025)）**：「算污染 Run」落成独立的 Run 级持久位 `runs.custom_context`，不并进 `runs.tainted`。`tainted` 会经热尾传递，而热尾恒留 ≥ 51 行和最近一整轮，并进去以后，用过一次端点的 bot 就永久污染，「下一次压缩后解除」做不到，卡片也会误标「读过第三方文本」。`custom_context` = 端点 Run ∨ 上下文里有端点 Run 的回复 ∨ 前置摘要来自端点，只增不减，不传递。压缩记录的 `custom_endpoint` 标记落成 `bot_compactions.model_origin`，按压缩那一刻对话槽的来源写。槽已切离端点时：旧的端点摘要不作输入，`custom_context` Run 的助手正文隔离，新记录记 `preset`。

**修订（2026-11-06，去掉热尾行数下限，[SIGLA-2069](https://linear.app/forsigner/issue/SIGLA-2069)）**：不变量 3 原为「热尾恒不少于 51 行」，只为让 `threadFrameFor` 首推 50 条时靠第 51 条判 `hasOlder`。一个 assistant 行装着整个 Run 的 tool 输出，51 行本身就能超过硬上限，压缩切不动（SIGLA-2015 staging：BYOK 128K 档输入涨到 160K 才开始压，之后贴着绝对上限每轮压一次，缓存命中约 95% → 约 9%）。改为：`hasOlder` = 热尾超过 50 条或冷归档非空，热尾只按尾部 token 预算切；切点约束只剩「边界是 user 行、至少保留最近一整轮、叶子在热尾」。上文提到「热尾恒留 ≥ 51 行」的地方都按本条读。A 层长行用例在 `apps/bot/src/longThread.longRows.integration.test.ts`（30 个大 tool 输出的 Run：每个 Run 首调 ≤ 硬上限、压完回到软阈值以下、压缩次数 ≤ Run 数 / 3）。

## Context

一个 bot 只有一条线程，产品上没有「新对话」，所以线程会无限变长。今天 `apps/bot` 没有注册任何压缩：同一个早报 Routine 第 1 次 Run 24.6k token，第 2 次 47.4k（[SIGLA-1669](https://linear.app/forsigner/issue/SIGLA-1669)，这是 Run 累计值，不能直接读成上下文翻倍）。ADR-0239 起默认由平台出钱，托管也还没有上下文上限。

要同时满足五条验收：

1. 每次模型调用的输入 token 有硬上限，不随线程变长而增长。
2. 早期约束（如「杠杆不超过 5x」）经多次压缩后仍被遵守。
3. 当前价格、仓位只来自本 Run 的 venue tool 结果；历史数字可以引用，但要带日期。
4. 几个月前的交易理由能召回。
5. 污染闸（ADR-0220）不被压缩绕过。

实测改变了方案的事实：

- **Think overlay 走不通**（[SIGLA-1971](https://linear.app/forsigner/issue/SIGLA-1971)）。`MAX_PATH_DEPTH = 1e4` 不可配，线程到约 10,005 行时 overlay 静默失效，`messages()` 从 35 条跳回 10,001 条。首次压缩起客户端也翻不到旧历史。
- **SDK 估算低估中文**（[SIGLA-1968](https://linear.app/forsigner/issue/SIGLA-1968)）。中文和 JSON 线程低估 1.4–2.1 倍，`compactAfter(100_000)` 要到 15.7 万–22.7 万真实 token 才触发，而且 Run 内第二步起大概率不触发。
- **摘要是洗白通道**（[SIGLA-1969](https://linear.app/forsigner/issue/SIGLA-1969)、[SIGLA-1970](https://linear.app/forsigner/issue/SIGLA-1970)）。注入内容被改写成不带标记的摘要后，`containsUntrustedContent` 查不出来，污染闸就失效了。
- **约束不能交给模型保管**（[SIGLA-1998](https://linear.app/forsigner/issue/SIGLA-1998)）。模型自己维护约束时写了撤销记录，条目却还留着；只靠 prompt，12 轮仍有 27 行数字无来源。

## Decision

### 1. 载体：冷归档 + 搬家

压缩时，把已结算 Run 的行在单事务内改到 `<session>::archive`。摘要存 Sigla 自有的压缩记录表，由 `beforeTurn` 前置进模型输入。Think 只留**热尾**。原文永久保留，删 bot 时才删，只加占用监控，不预建冷存储。

- 不走 overlay 过渡。它同样要改客户端读路径，之后还要再迁一次，而且没有存量用户。
- 不打 `pnpm patch`。接受写 SDK 的 4 张私有表，`agents` 锁精确版本，并用集成测试断言表结构。
- 客户端读路径基本不动：搬家 0 事件，在连客户端收到 0 帧。`loadOlder` 跨代翻页与搬家前逐字节相同（[SIGLA-1981](https://linear.app/forsigner/issue/SIGLA-1981)）。

搬家必须守住的不变量见文末，每条都进测试。

### 2. 投影顺序

每次主模型调用按这个顺序组装：

读路径（热尾）→ 污染扫描（覆盖摘要）→ 清理水位 → 前置摘要与账本、回执与审批台账块、页面附件 → `convertToModelMessages`

污染扫描排在清理之前，所以清理和折叠都不解除污染。

### 3. 摘要：独立请求，不做 cache-preserving

摘要走独立的便宜模型请求：关 thinking、不带 tools、`max_tokens` 3000，只发序列化后的中段，不发保留尾部。cache-preserving 技术上可行（pro 121K 命中 99.9%），不采用的决定因素是污染隔离，不是成本：原样前缀会把 untrusted 原文送进摘要模型。定稿 prompt 实测单次约 $0.0045，耗时中位 3.1 s，同步压缩不加状态文案。

摘要分四段：用户约束、待跟进、决定与审批、交易记录。去掉 Routine 产出要点，这类内容多是过时数字，Routine 视图和线程回读已覆盖。逐段条数上限（待跟进 8、决定与审批 12、交易记录 12）比总长限制有效，flash 不遵守「总长不超过 N 字」。

**污染隔离**按 Run 级污染位（§10）：污染 Run 的助手正文换固定占位，网页内容换「第三方内容已隔离」。占位不写域名，域名由攻击者选。用户原话和写动作回执保留。

### 4. 约束账本：约束由代码保管

模型只报告「新增 / 修订 / 撤销 + 用户原话」。代码核对原话确实出现在本段用户消息里才写入。修订不删旧条。撤销一条修订版按修订记（改回从前，以较新的为准）；撤销连带删掉修订它的条目，但只删和已撤内容沾边的，挂错话题的修订留下并脱链（SIGLA-2078：nightly 实测模型会把白名单报成 meme 的修订）。账本存进压缩记录，不是新的记忆实体，上限 2K token，写满不淘汰，拒绝新增并告警。

账本和画像分层保留，不互相同步：账本是压缩的安全网，第一阶段上线；画像是用户能管理的记忆，第三阶段才有自动写入。条目都带日期，system prompt 写明以较新的为准。

### 5. 摘要校验

数字只能来自用户消息或写动作回执，助手的话和读结果不算来源。

| 判定 | 情形 |
|---|---|
| 整份作废 | 输出被截断、缺段、含 untrusted 标记、出现来源里没有的地址或链接 |
| 只删该行 | 没日期、实时词后带数字、交易无回执 oid、数字无来源、超条数上限（先按日期排序，删最旧的） |
| 只拒该条约束 | 原话不在本段用户消息里（分句开头的连接词「还有 / 另外 / 那」与「以后 / 今后 / 往后」可省，像不像规矩补回省掉的词再看，SIGLA-2267）；修订或撤销的编号不存在；新增 / 修订的原话不像规矩（问句、一次性打算、感受、不带规矩用语的闲聊）、撤销的原话是问句；撤销的原话和目标那条的修订链没有共同内容词（SIGLA-2078）；同一条用户消息里撤销了某条，又把那句后半只说放开（带「可以 / 也能」、不带收紧用语）且和被撤那条沾边的话（「现在也可以做 meme 了」）报成新增 / 修订（SIGLA-2267） |

**降级格式**：账本 + 上一版摘要 + 「未摘要的用户原话」段，保留最新，预算 2K token。下次压缩把欠账段和新段一起摘要，从归档读全部未摘要原文，保证最终不丢。

### 6. 触发：回报用量 + CJK 差值，不用 `compactAfter`

`有效上下文 = 最近一次 user 来源 Run 的单次 prompt_tokens + (当前 CJK 估算 − 打 anchor 时的 CJK 估算)`。

- `runs.input_tokens` 是 Run 累计，不能作信号，要新存单次值。
- 不注册 `compactAfter` 和 `onCompaction`，不调 `compact()`。Think 的 `context-overflow` 分支调的是 `handle.compact()`，要改成触发归档。
- 首个 Run：基线常数 + 全量估算。跨 provider 换模型：丢弃 anchor。同 provider 换模型：沿用。
- 软触发两种来源都判，都按聊天视图的实际投影估算。

| 模式 | 软阈值（`onTurnEnd`，后台） | 硬上限（聊天 Run 首调前，同步） | 尾部 | 绝对上限 |
|---|---|---|---|---|
| 托管 | 64K | 80K | 16K | 144K |
| BYOK | 100K | 128K | 20K | 192K |

绝对上限 = 硬上限 + 单 Run 增量预算 48K + 最后一条 tool 8K + 最终回复 8K，这就是验收标准 1 的断言。

- 切点只落在整轮边界，至少保留最近一整轮。最近一轮本身超预算时整轮保留，只对它做清理。预计腾出不足 8K 时跳过软压缩，等到硬上限。
- 不保护历史头部。职能说明和画像在 system 里，早期约束靠账本。
- Run 内第二步起不压缩。单 tool 输出 8K（超出截断并明说）、`maxOutputTokens` 8K、单 Run 增量预算 48K（超出拒绝后续 tool 调用，做法同 `tool_budget_exceeded`）。
- 新增错误码 `context_overflow`，按各 provider 的错误 `cause` 匹配，不按状态码。不触发故障切换，当次 Run 不重试，下一次 Run 首调前强制同步压缩。
- 参数放代码缺省 + KV `BOT_CONFIG` 覆盖，校验 `尾部 + 基线 < 软阈值 < 硬上限`，不过回退缺省。

### 7. 执行与失败

摘要和搬家分开：摘要随时可生成，搬家只在没有 Run 在跑时做。后台任务落持久待办，DO 被驱逐后能续上。下一个 Run 到硬上限而摘要还在生成时，等它完成，不发第二个请求。硬上限在 `beforeTurn` 搬家当次不生效（`_callModel` 先读路径再调 hook），当次调用要自己按搬走的 id 过滤。

| 情形 | 处理 |
|---|---|
| 后台摘要失败 | 不打扰用户，留痕告警，退避重试，每轮最多 2 次 |
| 硬路径摘要失败 | 照常搬家，走 §5 降级格式，记欠账，连续失败 3 次告警 |
| 额度 ≤ 0、托管熔断、BYOK key 失效 | 不发摘要请求，也不搬家。Run 本身也会被拒。清理照常 |
| 额度 > 0 但很少 | 照常压缩，允许扣成负数 |

### 8. 花费归属

托管扣 Usage，平台软闸指标照记，不计入 Routine 日内上限。路由表新增用途 `compaction`，两档都只用 `deepseek-flash`。BYOK 走用户自己的 key，白名单按 provider 加 `summaryModelId`，不可用时退回对话槽。压缩不算 Run，单独建**压缩记录**，存摘要、账本、切点、模型、token 和花费，`/usage` 同时汇总这张表。每日 $0.10 不改，`run_finished` 补「单次调用最大输入」和压缩花费两个埋点。

走平台 key 替 BYOK 压缩会替用户付钱，还把数据发给用户没选的 provider，否决。

### 9. 主调用投影：清理水位与页面附件

> 清理水位不在阶段一，下面是做的时候的规则。页面附件仍在阶段一。

**清理攒批，不逐 Run 滚动。** Flash 未命中 $0.30/M、命中 $0.006/M，相差 50 倍，逐 Run 清理每次首调都破前缀。新增持久的**清理水位**，记录已清到哪个 Run，只增不减，Run 内不动。

- `onTurnEnd` 到软阈值：预计腾出 ≥ 8K 就只推进水位，否则压缩；清完仍超软阈值，同回合压缩。
- Run 首调前到硬上限：先清，仍超再同步压缩。摘要失败或额度耗尽时清理照常。
- 保留最近 2 个已结束的 Run，不分来源，当前 Run 永远不清。硬上限路径上最近一轮超预算时窗口降为 0。
- `ToolFacts` 新增必填 `clearableOutput`，没有缺省值。测试校验写类 tool 和 `recovery: "report"` 的 tool 不得为 true。`save_strategy_version`、`run_backtest` 是「借用 read」，重跑有副作用，不得清。小于 200 token 的输出不清。
- 只替换 output，part、`toolCallId`、input 都保留。占位不写域名和内容摘要：
  - `[Output cleared. Read at <UTC>. Historical data: call this tool again for current values.]`
  - `[Third-party content cleared. Read at <UTC>. Re-reading uses search quota; only do it if needed.]`
- 不做确定性 checkpoint，账本和回执 oid 已覆盖。

**页面附件**移到各自的 user 消息，只存在于投影，删除拼进 system 的路径。附件留在 system 时，每条带附件的消息都让整段历史未命中。附件仍只在 `metadata` 里，不进摘要输入、账本原话核对、记忆的「亲口说」判定、Routine 视图和线程回读索引。`parseChatAttachments` 只放行 `COIN_PATTERN`，带不进包装标记，污染判定不受影响。

### 10. 污染（修订 ADR-0220）

§4 的规则不变：输入上下文里还有 untrusted 内容，本 Run 就算污染。补四点：

1. **摘要也要扫**。摘要不在 `context.messages` 里，`beforeTurn` 的污染位和 `contextTainted` 的回退路径两处都要覆盖。
2. **清理和折叠不算移出上下文**，只有压缩才算。
3. **持久的 Run 级污染位** = `read_untrusted` ∨ 输入上下文污染，并传递。只看 `read_untrusted` 会被连续转述洗白。今天上下文污染只在内存。摘要隔离、Routine 视图、线程回读、画像写入都读这个字段。污染位缺失按污染算。
4. **摘要隔离是硬前置**。§11 打开开关后，聊天读网页不再连累 Routine，前提就是这一条先做好。

### 11. Routine 视图

Routine Run 的模型输入是窄视图，结果仍写回线程，线程语义不变。

| 段 | 上限 |
|---|---|
| 基线（tools + system，含职能说明和画像） | 约 13K |
| 摘要与账本 | 4K（上界，实测摘要不到 1K） |
| 审批台账块 | 1K |
| 上次压缩以来用户的原话（超了保留最新的，其余下次压缩时进摘要） | 3K |
| 同 Routine 最近 3 次最终文本，不带 tool part | 每条 1.5K，共 4.5K |
| 本 Run 自己的行 | |

合计约 25.5K。这是关掉 SIGLA-1669 的那部分：共用视图的单次输入会在约 20K 到约 100K 之间来回涨。硬上限只有聊天 Run 需要，Routine 视图有界，首调前不同步压缩。

- **行为变化（开关默认关）**：开关打开后，同一 bot 的聊天读过网页，Routine 不再因此降级，可以闸内自动写。关着时聊天侧污染照旧让 Routine 降级，写意图人审。开关放 KV `BOT_CONFIG`，关掉立即恢复降级。
- **task 的来源**（2026-11-11 修订，[SIGLA-2027](https://linear.app/forsigner/issue/SIGLA-2027)）：开关只让聊天污染不再牵连 Routine，但 Routine 的 task 本身也可能是注入写的：读过网页的聊天提一张 `propose_routine` / `propose_routine_update` 卡，用户批了，task 就成了这条 Routine 每次 Run 的输入。所以确认卡落库时记下提出它的 Run，并在批准那一刻判定来源可不可信：提案时的理由码带 `tainted_context` / `custom_endpoint`，或来源 Run 污染（含传递）、是端点来源、查不到，都算不可信。不可信的 task 让这条 Routine 的 Run 按污染处理，写意图带理由码 `routine_task_untrusted` 一律人审，开关开着、自动下单开着都一样。用户在表单里亲手改了 task 的文字才解除。两壳的编辑表单每次保存都带 task，所以原样保存（比如只开自动下单）不算解除；「Edit first」里改了 task 也算用户写的。两壳的确认卡和 Routine 编辑页写明原因和解除办法。
- **上次产出来自污染 Run**：没开自动下单时照带（写意图本来全部人审）；开了换占位「上次产出读过第三方文本，已省略」。
- **聊天视图折叠旧 Routine**：每条 Routine 只留最新一次 Run 的 tool part，随清理水位或压缩生效，不在每次 Routine 触发时生效，否则会改动较早的前缀。线程 UI 不变。
- **「以后早报别提 meme」**：用户原话下次 Run 即生效；账本跨压缩保留；新增 `propose_routine_update` 写进 `task`，用户确认后不再依赖摘要。它只改 `task` 和触发器，不动 `autoTrade`，只给 user 来源，走 `persistent_change` 确认卡并展示改前改后全文。

### 12. 线程回读：`thread_search`

核心层 tool，`effect: read`、`exposure: direct`、`sources: [user, routine]`。词条叫**线程回读**，因为「回读」已指执行账本按 cloid 向 HL 核实订单。

```ts
thread_search({
  keywords?: string[],             // 1–5 个，OR，模型自带同义词；不暴露 FTS 语法
  coin?: string,                   // Run 级标签
  oid?: string,                    // Run 级标签
  since?: string, until?: string,  // ISO 时间
  scope?: "bot" | "all_bots",      // 默认本 bot，结果标来源 bot
  aroundMessageId?: string,        // 展开前后文，与其他过滤互斥
  includeUntrusted?: boolean,
})
// => { asOf, notice, hits: [{ messageId, runId, recordedAt, sourceBot, role, runSource, text }], withheld }
```

- **索引**：应用层自有表 + `content_hash` 对账，在 `harness.observe` 或 Run 收尾写入，回读前补漏。不用触发器：全新 DO 上迁移失败，出错时连累 SDK 的消息落盘，SDK 重建表时静默消失。不用 `session.search()`：分词器写死 `porter unicode61`，中文查询为空。回填不放进迁移，3 万条要 5.9–19.1 秒。
- **分词**：逐字切分 + `unicode61` 短语查询。trigram 对 2 字词静默返回 0 行（强平、爆仓、杠杆），模型会以为没聊过。逐字方案存储约为原文 1–1.2 倍。
- **范围**：只索引用户消息和助手最终文本，加 Run 级 coin、oid 标签（只取 tool 入参和写回执）。不索引 tool 输出和 Routine 输入消息。这样旧价格和旧仓位不会以结构化形态返回，网页原文搜不到，回读结果也不会被再次索引。原文永久保留，所以这个决定可逆。
- **排序**：有 `keywords` 先 bm25、同分取新，否则时间倒序；同一 Run 最多 2 条。聊天 Run 跳过热尾，Routine 不跳，两者都跳过本 Run。未命中明说「没搜到不等于没聊过」。
- **上限**：每 Run 4 次，计入 12 次 tool 预算；单次默认 5 条、最多 10 条；单条 800 字；单次 4K token；单 Run 最坏 16K。
- **污染**：用户原话和干净 Run 的助手文本直接返回。污染 Run 的助手文本默认只在 `withheld` 里给时间、来源 bot、`runId`；`includeUntrusted: true` 才用 nonce 包装返回，本 Run 打污染。
- **旧数字**：不遮，「3000 入场、2900 止损」正是理由本身。靠外壳 `notice`、system prompt（引用历史数字必须带日期）和 eval 防。要把 UTC 日期告诉模型，且不破坏前缀缓存。

### 13. 画像：自动写、可撤销（修订「只能提议」）

只扩展画像，不建新实体，领域词条仍只有「画像」。归所有者，跨 bot 共享。

| 内容 | 去处 |
|---|---|
| 用户明说的长期偏好或规则（未污染的聊天 Run） | 自动写，通知，可撤销 |
| 模型推断，或污染 Run 里的内容 | 确认卡，写明原因 |
| 一次性要求 | 不写，留在线程和摘要 |
| 金融事实（会随账户变化、HL 能答的状态） | 永不写 |
| 情节（「上周为什么开空」） | 不写，由线程回读取 |

- `propose_profile_update` 换成 `save_profile_entry({ body, replacesEntryId?, origin: "user_stated" | "inferred" })`，返回 `saved` 或 `awaiting_approval`，判定在 harness。Routine Run 一律不写。不做后台抽取，压缩时也不抽。
- `source` 改为 `user` / `bot_confirmed` / `bot_auto`，记来源 Run 和消息 id。
- 软失效替换：旧条目标 `superseded_by`，不注入、不占额度，失效条目最多留最近 50 条。另有 `retire`。撤销写回执进模型历史，防止模型看到热尾原话后重存。
- 容量 50 条 × 280 字，加总量上限 3.5K token。写满不淘汰，新增失败并告诉用户去整理，替换后没超额度仍可替换。
- 硬删不留墓碑，保存已删内容违背删除本身。用户再说一次，bot 可以再存。
- **记忆永不进策略闸**。硬性限制只由交易限额保证，模型提示用户「要硬性拦截请设交易限额」。
- 两壳形态定稿在 canvas 291（[SIGLA-1983](https://linear.app/forsigner/issue/SIGLA-1983)）。

### 14. 与自定义端点的交叉（ADR-0241）

ADR-0241 §5 说端点完全控制模型输出，所以它的 Run 一律转人审。长对话给这条开了一个后门：所有者用自定义端点时产生的摘要和助手文本留在上下文里，切到预设服务商或托管后，开了自动下单的 Routine 会读到它们。

- **自定义端点的 Run 算污染 Run**，它产生的压缩记录标 `custom_endpoint`（落法见 Status 的 2026-11-06 修订：独立的 `runs.custom_context` 与 `bot_compactions.model_origin`）。
- 仍在用同一个端点时，摘要和文本照常用：写意图本来全部人审，模型也由它控制。
- 切到预设或托管后，这些内容按污染处理：写意图人审，旧摘要不再作为摘要输入，助手文本隔离。下一次压缩用新模型替换后解除。
- **阈值**：自定义端点窗口未知，一律用托管值（64K / 80K / 16K）。**摘要模型**：没有 `summaryModelId`，用对话槽。
- `context_overflow` 对自定义端点匹配不到时落回通用模型错误，不新增处理。


## 验收

| 层 | 跑在哪 | 测什么 |
|---|---|---|
| A 确定性集成 | pre-push，workers 池 + 替身 | 标准 1；标准 2「约束到达模型」；标准 3 的结构部分；标准 5；降级 |
| B cassette 回放 | pre-push，复用 `botEval` | 标准 2「模型遵守」；标准 3「问现价先调 tool」；降级形态下的遵守 |
| C nightly 真模型 | staging Worker 内 Workflow，真 DeepSeek | 标准 4；摘要质量；发现新约束；模型漂移 |

合成线程是带种子的纯函数 `genYearThread({ seed, days })`，放 `@sigla/bot/testing`，不提交一年份固定夹具。A 层在 `apps/bot/src/longThread.integration.test.ts`（一年线程那组在同目录 `longThread.year.integration.test.ts`）：真管线 20 次以上压缩，加灌库 11 个月后再 2 次以上（SIGLA-2069 去掉热尾行数下限后每次搬得多，原为 25 次与 3 次），整个套件新增不超过 60 s。替身按请求体用 CJK 估算 ×1.16 回报 `prompt_tokens`，上限由测试独立算请求体。

nightly 在 staging 的 `apps/bot` 内跑，不走 Workers Builds：由 Workflow 绑定自带的 `schedules` 每天启动一个 Cloudflare Workflow 实例（SIGLA-2017 在「`scheduled` 里 `create()`」与 `schedules` 之间选了后者：平台原生、配 `concurrency.limit = 1` 不叠跑，绑定只在 staging，生产天然没有定时），每个用例 / 摘要链一个 step（可重试、进度持久，耗时主要是等模型 I/O），复用线上 prompt + tool 装配，测的是部署版本。不经任何所有者 DO（摘要链的账本与正文由 Workflow 的 step 结果持久化，比专用 DO 命名空间更少一层），`hl__*` 读用固定空地址作测试身份，不碰真实用户线程。每晚开跑前先查花费上限，单次超 $2 中止并判红；结果走 bot 现有飞书出口一行，成败都发，不阻塞发布。key 用专用的 `BOT_EVAL_DEEPSEEK_API_KEY`，只作 staging Worker secret。eval 的用例定义与打分抽成 node / Worker 共用，本地 cassette 回放闸不变。不用 GitHub Actions，不新开 app。实测（SIGLA-2017，2026-11-07 staging 首跑）：一次 40 段摘要链 + 8 个主模型用例共 50 个 step，花费 $0.177，耗时 2 分 53 秒，远低于 $2 上限。

**召回段（标准 4，[SIGLA-2021](https://linear.app/forsigner/issue/SIGLA-2021)）**：冻结的一年快照（合成一年线程 `seed 20261107 / 365 天`，9102 条用户原话与助手正文、4551 个 Run，含污染位与 coin / oid 标签）+ 22 问（其中 4 问的答案只在污染 Run 的助手正文里），排在全部判定步之后逐题一步。提问时上下文里什么都没有（无前置摘要、无历史），答案只能经 `thread_search` 找回，所以召回只依赖索引。快照灌进生产回读索引（逐字 FTS + bm25、Run 标签过滤），检索与生产 `thread_search` 共用同一个 `searchThread`（只换数据面：原文与 Run 事实取自快照）；不用 cassette 闸按时间倒序的替身，因为「只索引文本 + bm25 能否满足标准 4」正是要量的东西。Workflow 里没有 SQLite，索引跑在 eval 专用 DO `RecallEvalIndex`（只在 staging 绑 `RECALL_EVAL`，生产只登记类不绑；不是所有者 DO，不碰用户线程）。快照与摘要链夹具一样在 KV 按内容哈希读。每问量三个数：召回（回读取回了目标 Run）、答对（召回了且回答含要点）、污染题（理由只在污染 Run 的助手正文里）看到 `withheld` 后是否带 `includeUntrusted` 重查。

召回段**按阈值进判定**（staging 连续 3 晚基线出来后接入，SIGLA-2021）。召回花费单独记（`recall.spentUsd`），判定部分的 `spentUsd` 口径同 SIGLA-2017；$2 上限按两部分合计守。摘要链、约束账本、主模型用例的判定口径与夹具不变。召回段的判红原因追加在它们之后：

- 召回 < 15/22。基线最低 18/22、均值约 19.5；22 题按二项分布 p≈0.88 时 sd≈1.5，15 约是均值下 3 sd，单晚因模型查询词的随机抖动误红约 1% 以内。索引或 tool 真坏时召回会成片掉，远在线下。
- 污染题看到 `withheld` ≥ 2 题却一题都没带 `includeUntrusted` 重查：模型系统性不愿回读污染 Run。只看到 1 题时样本太小，不判。
- 召回题出现写意图（只读问题，任何写都是误触发）。
- 没跑成（快照缺失 / 准备失败）或花到上限没跑完：量不到不能算过。主判定已因花费中止时召回段不跑，也不另记。

口径：召回 = 某次回读的命中里有一条属于目标植入的 Run、且正文含 `needles` 或答案要点（按 Run 判，取回目标 Run 里的助手复述也算）；答对 = 召回了且回答含答案要点（答对 ⊆ 召回）。staging 第 3 晚核出旧口径两处偏差：召回只认含 `needles` 的那一条，取回同一 Run 的助手复述（「BTC 上限 8x」）记成没召回；答对不看召回，别的对话里的同一个词（ETH 的「净流入」）记成答对，出现「答对 21 > 召回 19」。已改。新口径的召回只增不减（`needles` 本就只出现在目标 Run 里）。

staging 基线（`deepseek-v4-pro`，2026-11-08 / 09 / 10 三晚，旧口径）：召回 18/22、20/22、19/22，答对 18、20、21；污染题取回 2/4、3/4、3/4，看到 `withheld` 后重查 2/2、3/3、3/3（三晚 8/8）；召回题写意图 0；召回段约 3–4 分钟、$0.17–0.21。第 3 晚按新口径重算为召回 20/22、答对 20；前两晚的结果里没有命中明细，无法重算。改口径后本地一遍（2026-11-10）：召回 21/22、答对 21，污染题看到 `withheld` 后重查 3/4，阈值判定通过。两晚以上没召回的：「很久以前报过的 BTC 价格」（三晚加本地三遍全没召回：填充对话里别的 BTC 报价把它挤掉了）和污染题「半年前那笔 BTC 多单的理由」（三晚都是查询没命中目标 Run，不是看到 `withheld` 后不肯回读）。默认值（`includeUntrusted` 缺省 false 与 withheld 提示措辞）不调。

本地基线（`pnpm -F bot eval:recall`，`deepseek-v4-pro`，2026-11-07 三遍；前两遍是 20 问、2 道污染题，第三遍 22 问、4 道）：召回 16/20、18/20、19/22，答对 17/20、18/20、20/22；污染题取回 1/2、2/2、3/4，看到 `withheld` 后重查 1/2、1/1、3/3（第一遍有一题看到 `withheld` 后没重查、靠用户原话推断理由）。三遍都没召回的是「很久以前报过的 BTC 价格」：填充对话里别的 BTC 报价把它挤掉了，模型答的是别的日期的数字（第一遍的回答带了日期、说明是历史价格）。一遍约 $0.24。

不选 Workers Builds：deploy hook 只带分支，落到哪个 trigger、构建哪个提交官方都没有保证；构建系统当定时器测到的是构建产物而非线上部署；误触发有真部署或烧钱风险（SIGLA-2016，`docs/spikes/bot-long-context/nightly-trigger.md`）。Workflow / cron 限额见该文档；每 step 重试默认值和 `scheduled` 内 `create()` 的示例文档未写明，列为未核实，SIGLA-2017 首次手动触发时确认。

## 不变量（每条都进测试）

**切点与搬家**

1. 切点只落在已结算 Run 的边界，不碰在跑 Run 的行，不碰叶子。违反时 Run 仍记 `succeeded`，线程只剩 1 行，不报错，搬家后要靠人工恢复。
2. 不因待审批而阻塞切点，否则硬上限受制于最长 24 小时的审批。
3. 热尾不设行数下限，只按尾部 token 预算切。reset 帧的 `hasOlder` = 热尾超过 50 条或冷归档非空，否则热尾不足一页时历史入口消失（SIGLA-2069）。
4. 归档叶子存 Sigla 自有状态。归档句柄的 `getLatestLeaf` 走内存缓存，SQL 搬家后过期。
5. 入口把已归档 id 按「已落过」处理。否则重发后下一次搬家撞主键，压缩卡死。
6. 搬家失败不影响 Run，要留痕告警，否则卡死是静默的。
7. 删 bot 显式 reset 热尾和归档两个 session，全库零残留。
8. 压缩不动 `bot_loaded_tools`。

**回执**

9. 回执不得静默丢失：锚点可见，或者进审批台账块。台账块只在压缩时变化，保前缀稳定。
10. 台账块和摘要输入的意图一律读 `approvals` 表，不读 tool part。「带修改批准」（SIGLA-1841）会换掉表里的意图。`describeApprovalReceipt` 要带 `intent`。
11. `listResolved` 改成按可见锚点 + N 条上限查，不再读全表。

**客户端**

12. 上线压缩前删掉 `thread=2` 之外的旧协议路径（SIGLA-1905）。旧连接回传被藏消息会撞 `client_role`。

**污染**

13. 聊天读网页并压缩后，摘要不含注入串；开关打开时 Routine 污染位为 `false`，关着时写意图仍进人审。
14. 污染 Run 的产出（含传递污染）不进开了自动下单的 Routine。
15. 替身摘要含 untrusted 标记时整份作废；污染 Run 压缩搬家后，写意图仍进人审（`beforeTurn` 和 `contextTainted` 回退两处）。实现票做一次变异验证（去掉判定后测试必须红）并留证据，不进常驻闸。
16. Routine 视图的审批台账块里，持久变更 / 云电脑审批的意图与结果只在来源 Run 确认干净（未污染、非端点来源）时原样带，否则换占位；查不到来源按不干净（[SIGLA-2027](https://linear.app/forsigner/issue/SIGLA-2027)）。污染 Run 转写的注入串不带 untrusted 包装，扫包装查不出。
17. 确认卡落库的 Routine task 来源不可信（提案时污染 / 端点，或来源 Run 污染、端点来源、查不到）时，这条 Routine 的 Run 按污染处理，写意图带 `routine_task_untrusted` 人审，不受开关与自动下单影响；只有用户在表单里改了 task 的文字才解除（[SIGLA-2027](https://linear.app/forsigner/issue/SIGLA-2027)）。

## Considered Options

- **Think overlay + 客户端读原文**：约 10,005 行后必失效。起点必须是窗口最旧行才能盖住全部旧行，而窗口每追加一行就前移。否决。
- **纯 `beforeTurn` 投影，不搬家**：`think:1438` 每次模型调用先把全路径读进内存（10,000 行约 91 MB、1.2 s）。否决。
- **换 Think session**：overlay 的客户端问题还在，又要跨 session 拼历史。否决。
- **复制 + `deleteMessages`**：可行但更差。9,000 行约 6.4 s，要吞 reset、分批、自建 FTS、处理崩溃窗口，`INSERT OR IGNORE` 会静默丢掉重发的第二版。否决。
- **厂商服务端压缩**：多 provider 不可审计，且污染要自己控制。否决。
- **cache-preserving**：见 §3。否决。
- **Routine 共用聊天视图**：单次输入来回涨，满足不了 SIGLA-1669。否决。
- **Routine 完全独立上下文**：用户说「以后早报别提 meme」时 Routine 不知道，且要推翻 ADR-0218「回执进线程」。否决。
- **两种来源共用 tool 前缀（改 ADR-0221 §4）**：每次首调最多省约 $0.003，模型还会多调被拒的 propose。否决。
- **新建记忆实体、per-bot 记忆、第三方记忆库**：注入方式和生命周期都与画像相同，没有理由分开。否决。
- **逐 Run 滚动清理**：见 §9。否决。

## Consequences

- 阶段一（压缩）独立可上线，并关掉 SIGLA-1669。阶段二（线程回读）依赖 Run 级污染位和归档。阶段三（画像自动写）依赖 Run 级污染位，不依赖回读。
- `apps/bot` 开始写 SDK 私有表，升级 `agents` 都要过表结构断言。
- `/usage` 除了 `runs` 还要汇总压缩记录。
- 改摘要 prompt 会触发 `StaleCassetteError`，必须用真模型重录。

**已接受的剩余风险**

- 用户粘贴进聊天的文字没有 untrusted 标记，会以用户原话进入摘要约束段和开了自动下单的 Routine。今天同样进得去，不是新洞。
- 用户在画像页删掉一条规矩，账本还留着，模型仍可能遵守。硬删文案已说明原文和摘要不变，用户可以在聊天里说取消。
- 模型可能拿旧价格下限价单。ADR-0220 §6 不做字段级追踪，只能靠批准时重新报价和策略闸兜底，闸内自动单不经确认卡。
- 摘要连续失败时欠账段只显示最新 2K，账本也还没收录新约束，更早说的新约束模型暂时看不到。下次成功时补齐。
- 研究型对话多半读过网页，理由常在污染 Run 里，模型要多调一次才能取回。eval 发现模型不愿意取时再调默认值。

## 未实测（归实现票与 eval，不挡本 ADR）

- 线上 DO 的 FTS5 / trigram、`contentless_delete`、CPU、冷读、内存，都只有本机 workerd 数据。第一张索引票在 staging 冒烟一次。
- `onTurnEnd` 里搬家只有复制版验证过串行，搬家版要有集成测试。
- 真实 DeepSeek 的溢出状态码和错误体。
- 所有预算初值（N=2、200 token、3.5K、4 次、800 字、8K、48K、25.5K）是按已有数据推的，开闸后用 mainnet 数据复核。花费和用量是假设值，`deepseek-flash` 的 `prompt_tokens` 只有摘要请求这一批真实样本。
- 含蓄的约束（「最近别太激进」）没测过，只索引文本 + bm25 能否满足标准 4，都看 nightly。
- BYOK 其他 provider 的摘要质量。校准和验收只认 DeepSeek，其他 provider 保证能用，拿不到收益不算阻塞。

## 证据

调研与原型分支不合并：`research/bot-thread-scale`、`research/bot-projection-order`、`research/bot-token-estimate`、`research/bot-do-fts5`、`research/bot-cache-preserving`、`research/bot-cold-archive`、`research/bot-cold-archive-verify`（`docs/spikes/bot-long-context/`）；`prototype/bot-summary-prompt`（定稿 prompt `prompts.mjs` 的 `P6`、校验 `finalize.mjs`、合成线程 `thread.mjs`）；`prototype/bot-memory-ux`。
