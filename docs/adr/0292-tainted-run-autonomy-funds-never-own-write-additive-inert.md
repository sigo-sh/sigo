---
status: accepted
date: 2026-11-14
supersedes: []
amends:
  - 0220-bot-venue-third-party-text-trust-tiers
  - 0290-connector-effect-class-grant-and-external-write-approval
superseded_by: []
amended_by: []
codified_in: []
---

# 0292. 读过外部内容之后：资金写仍要人审，发出照旧，自有写在追加型 + 惰性内容下可以自动

Date: 2026-11-14

## Status

Accepted（[读过 connector 内容后资金写与对外写还能自治多少](https://linear.app/forsigner/issue/SIGLA-2368)，map [Connector：交易员个人 Agent 接入外部服务](https://linear.app/forsigner/issue/SIGLA-2360)。大佬授权 agent 按最佳实践代拍，不考虑存量负担）。尚未实现。

**修订** [ADR-0290](./0290-connector-effect-class-grant-and-external-write-approval.md) §5 对外写闸第 4 条（「本 Run 是污染 Run」整条转人审）。**修订** [ADR-0220](./0220-bot-venue-third-party-text-trust-tiers.md)：Run 级污染位扩成带「污染来源」的集合（§1），三级信任扩到 connector 输出（§2）。资金写的污染规则（ADR-0218 §7、ADR-0220 §4）不变。术语见 `contexts/bot/CONTEXT.md`「污染」「污染来源」「惰性内容」。

依据：[竞品 connector 架构调研](https://github.com/berthlab/berth/blob/research/connector-competitors/docs/research/connector-competitors.md)（SIGLA-2362）「注入防护」「后台任务」两栏；公开的 agent 安全框架：Simon Willison「lethal trifecta」（私有数据 + 不可信内容 + 对外通信三者齐备即可外泄）、Meta「Agents Rule of Two」（不可信输入、敏感数据 / 系统、改状态或对外通信三者最多占二，否则要人在环）、Google DeepMind CaMeL（[arXiv 2503.18813](https://arxiv.org/abs/2503.18813)，特权 / 隔离双模型 + 值级溯源）；以及 2025 年针对 Gemini 的日历邀请注入攻击（邀请标题与描述里藏指令）。

## Context

现行规则（ADR-0220 §4）：模型输入上下文里有任何 untrusted 内容，本 Run 所有写意图一律人审。connector 接入后，邮件、文档、日程、群消息都是 untrusted 内容。照现行规则，「每天早上读邮箱、把要点记进 Notion」这类 Routine 永远不能自动执行，ADR-0290 的 `auto_own` 在最常见的场景里失效。

要回答：能不能按来源分信任（自己写的 Notion vs 陌生人来信）；能不能按连接或按字段放行；哪些组合永远要人确认。

竞品：

- **Meta Muse**「tainted egress」：读过用户数据的进程失去自动放行。
- **MausBot** read-and-draft Routine：只读加草稿，「nothing it reads can make it send, accept or delete anything」。
- **Grok Bot**：Auto Review 只把本人消息算请求；后台邮件一律停草稿。
- **OpenClaw**：网络来源整个 turn 标污染。
- 没有一家按「内容作者是不是用户本人」放行。

各次攻击能造成的伤害不同，放宽也应按伤害分：

| 读过外部内容后被诱导做的事 | 伤害 | 能否收回 |
|---|---|---|
| 资金写 | 直接亏钱 | 否 |
| 发出 | 外泄私有数据、冒充所有者发言 | 否 |
| 自有写·覆盖 / 删除 / 移动 / 标已读 | 毁掉或藏起所有者的数据（例：把交易所的安全提醒标成已读） | 难 |
| 自有写·新建 / 追加 | 往所有者空间里塞内容；若内容带会自动加载的外链图片或 bot 拼出来的链接，可被用作外泄通道或钓鱼 | 能（删掉即可） |

最后一行的两种剩余风险都在写入的**内容**上，可以机器检查，不必靠人。

## Decision

### 1. 污染位扩成污染来源集合

- Run 级污染位（ADR-0242 §10）改为持久、可传递的**污染来源**集合：每项 `{ kind, connector?, connection?, ref }`，`kind ∈ web | venue_text | connector | mcp | computer | desktop | custom_endpoint`，`ref` 是对方对象的 id 或 URL（邮件 id + 发件地址、Notion 页 id、网页域名），**不存正文**。集合非空即污染，判定口径与传递规则不变（缺失按污染算）。
- 所有确认卡（资金写、对外写、持久变更）在污染时列出来源，例如「本次读过：Gmail · work · 来自 alerts@x.com 的邮件；网页 · coindesk.com」，取代笼统的「读过第三方文本」。

### 2. connector 输出按字段分级，沿用 ADR-0220 三级

- 官方目录 connector 的清单（ADR-0288 §1）为每个输出字段声明 (a) 结构化 / (b) 短标识 / (c) 自由文本，由共享外壳构建器统一执行，漏声明按 (c)。只有结果里真有非空 (c) 字段才污染。
- 例：Gmail 的 id、时间、系统标签、未读数、DKIM / SPF 结果是 (a)，发件 / 收件地址按邮箱格式清洗后是 (b)，主题、摘要、正文、附件名是 (c)；Calendar 的起止时间、参会人状态、「是否本人创建」是 (a)，标题、描述、地点是 (c)；Notion / Drive 的 id、时间是 (a)，标题与正文是 (c)。
- 列表 / 概要 tool 默认只回 (a)(b)，正文按需取（同 ADR-0220 §2）。这样「我今天有几封交易所来信、几点有会」不污染。
- **自加 MCP 的输出整段是 (c)**，所有者不能改。

### 3. 不按来源作者分信任，也不给「信任这个连接」开关

所有者自己的 Notion、Drive、日历里的自由文本照样是 (c)。理由：

- 作者只能粗粒度证明（页级 `last_edited_by`），证明不了每段文字；
- 所有者自己贴进来的网页剪藏、转存的邮件，作者是所有者，内容是第三方的；
- 日历邀请、共享文档、Notion 共享页的内容由别人写，却出现在所有者的空间里，日历邀请注入已有实战案例。

### 4. 资金写：污染即人审，不变

- 污染 Run 的资金写意图恒 `needs_approval`，闸内自动与 Routine 自动写都不例外（ADR-0218 §7、ADR-0220 §4 原样）。
- 不做隔离模型抽取（CaMeL 的 quarantined LLM：无 tool 的模型读 untrusted 内容、只吐 schema 限定的布尔 / 数字）来让资金写自动：攻击者照样能控制那个布尔，只是被限制在 Routine 预先写好的动作里；而按邮件内容自动动钱的需求本身罕见，收益抵不上把攻击面接进资金写的风险。
- 交易 Routine 想保持自动：不读 connector 正文（只用 §2 的 (a)(b) 字段，或干脆不碰 connector）。Routine 视图互相隔离（ADR-0220 修订），读邮件的 Routine 与下单的 Routine 分开建，后者不受前者污染。由事件触发的 Routine（[connector 事件能否触发 Routine](https://linear.app/forsigner/issue/SIGLA-2375)），触发事件里的 (c) 字段同样污染。

### 5. 发出：永远逐次确认，不变；污染时卡上多两条警示

- 不论污染与否都是 `needs_approval`（ADR-0290 §2）。
- 污染时卡上额外标出（只提示，不拦）：
  - **新收件人**：收件地址既不是所有者本人的账号，也没在本线程所有者亲口发的消息里出现过。
  - **来路不明的链接**：正文里的 URL 没在本 Run 的污染来源内容或所有者消息里原样出现过（即由模型拼出来的，典型外泄手法是把私有数据塞进查询串）。

### 6. 自有写：污染下仍可自动，但要同时满足三条

对外写闸（ADR-0290 §5）第 4 条改为：自有写且确认方式为 `auto_own` 时，以下任一成立即 `needs_approval`，否则 `allow`：

1. 模型来源不是 `preset`（不变；自定义端点造成的污染不在本节放宽范围）。
2. 该（bot, 连接）当日自动写次数已到上限（不变，缺省 100）。
3. 本 Run 污染，并且下面任一成立：
   - **tool 不是追加型**。清单为每个自有写 tool 声明 `taintedAuto: "additive" | "never"`，缺省 `never`。只有「新建 / 追加、不改已有对象」的 tool 能标 `additive`：新建 Notion 页、往页尾追加块、新建 Drive 文件、新建无参会人日程、存 Gmail 草稿、加标签、给自己发 Telegram。覆盖、删除、归档、移动、改名、标已读、移除标签一律 `never`。改共享设置不是自有写（会让别人看到，按发出）。**自加 MCP 的 tool 恒为 `never`**，所有者不能改。理由码 `tainted_context`。
   - **内容不惰性**。写入内容过惰性内容检查才算惰性：(i) 不含任何会被对方服务或客户端自动加载的外部资源（外链图片、embed、bookmark、按 URL 导入的文件；Telegram 关闭链接预览）；(ii) 内容里每个 URL 都在本 Run 的污染来源内容或所有者消息里原样出现过。检查是 connector 防腐层按清单 schema 做的纯函数，不过即理由码 `tainted_payload`。
   - **本 Run 污染下已自动执行的自有写达到 10 次**（KV `BOT_CONFIG`，按 Run 计，超出转人审）。理由码 `tainted_run_cap`。

确认卡上「批准并开启自动」按钮在污染时仍不显示（ADR-0290 §6 不变）。

### 7. 污染 Run 不能放宽任何权限

- 污染 Run 里，凡是会放宽权限的持久变更提议直接 `deny`（理由码 `tainted_context`），不出确认卡：`propose_connection_grant` 升级授予或切 `auto_own`、给 Routine 开「允许自动下单」或调高预算、调松交易限额。
- 模型收到拒绝后告诉所有者去设置页改，或在一个干净的对话里再提。
- 不放宽权限的持久变更（建一个不自动下单的 Routine、改职能说明）照常出卡。
- 理由：注入最有价值的目标是让所有者亲手给它放权；一张由注入内容诱导出来的卡，所有者很难识别。

### 8. 一览

| 污染 Run 里的写 | 结论 |
|---|---|
| 资金写 | 恒人审 |
| 发出 | 恒人审（同未污染）+ 新收件人 / 来路不明链接警示 |
| 自有写·`never` 型（覆盖 / 删除 / 标已读，及所有自加 MCP） | 人审 |
| 自有写·`additive` 型、`auto_own`、preset 模型、内容惰性、未超两个上限 | 自动 |
| 放宽权限的持久变更 | 拒绝 |

## Considered Options

- **维持现状：污染即所有写人审**：读邮件记笔记的 Routine 全部卡在审批，`auto_own` 在 connector 的主场景里失效；而新建 / 追加型的伤害可收回、剩余风险可机检，一刀切只增摩擦不增安全。否决。
- **按内容作者分信任（自己写的 Notion 可信）**：见 §3，作者证明不了内容。否决。
- **按连接放行（所有者勾「信任这个连接」）**：把判断甩给所有者，而所有者没法知道邮箱里有没有一封注入邮件；竞品无一家这样做。否决。
- **CaMeL 式值级溯源 / 隔离模型抽取，让资金写也能自动**：见 §4。harness（agents SDK Think）不支持值级溯源；隔离抽取的布尔仍受攻击者控制，接进资金写得不偿失。ADR-0220 §6 的「不做字段级数据流追踪」仍成立；本 ADR 只对 URL 这一种外泄载体做「原样出现」检查，不做一般化的数据流追踪。否决。
- **污染下自有写只出草稿（MausBot read-and-draft / Grok Bot 后台草稿）**：草稿本身就是一种追加型自有写，已被 §6 覆盖；把所有自有写都降为草稿会废掉 Notion / Drive / 日历这些本来就是「写给自己」的 connector。否决作为通则。
- **污染下自有写用模型分类器审核（Grok Bot Auto Review、Muse 分类器）**：分类器与被攻击的模型同类，可被同一段注入绕过；可作为日后的附加层，不作为放行依据。暂不做。
- **污染 Run 的放权提议出卡让所有者批**：见 §7。否决。

## Consequences

- 清单（ADR-0288 §1）：输出字段的信任级声明扩到所有 native connector；自有写 tool 新增必填 `taintedAuto`；注册表断言：`additive` 只出现在 `externalWriteClass: "own"` 的 tool 上，MCP 来源的 tool 恒 `never`。
- 防腐层：每个 native 自有写 tool 实现惰性内容检查（按其 payload schema 找出 URL 与可自动加载的资源）；Telegram 发送恒关链接预览。
- harness：Run 级污染位改为污染来源集合（持久、可传递）；URL 原样出现检查要能取到本 Run 上下文里的污染来源内容与所有者消息。
- 对外写闸纯函数按 §6 重写第 4 条；新增理由码 `tainted_payload`、`tainted_run_cap`；新 KV 键「污染 Run 自动自有写上限」缺省 10。
- 持久变更闸：放宽权限类提议在污染 Run 里 `deny`。
- 确认卡：所有种类在污染时列污染来源；发出卡加两种警示。
- ADR-0290 §5 第 4 条按本 ADR 改写；ADR-0220 加修订记录。
