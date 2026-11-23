---
status: accepted
date: 2026-11-13
supersedes: []
amends:
  - 0221-bot-tool-packs-registry-and-deferred-loading
superseded_by: []
amended_by:
  - 0292-tainted-run-autonomy-funds-never-own-write-additive-inert
  - 0299-connector-content-retention-audit-and-restricted-data-models
codified_in: []
---

# 0290. 影响级别由 Sigla 清单定；按 bot × 连接授予；发出永远逐次确认，自有写可开自动

Date: 2026-11-13

## Status

Accepted（[影响级别与审批：对外写的档位与按 bot 授予](https://linear.app/forsigner/issue/SIGLA-2367)，map [Connector：交易员个人 Agent 接入外部服务](https://linear.app/forsigner/issue/SIGLA-2360)。大佬授权 agent 按最佳实践代拍，不考虑存量负担）。尚未实现。

**取代** [ADR-0221](./0221-bot-tool-packs-registry-and-deferred-loading.md) §4「每个 bot 启用哪些 venue」（ADR-0288 已标为泛化，本 ADR 给出细则）。承接 [ADR-0288](./0288-connector-manifest-native-or-mcp-runtime-in-owner-do.md) §3（`ToolEffect` 新增 `external_write`）与 [ADR-0289](./0289-connection-auth-self-built-sealed-in-owner-do.md) §5（写 scope 按需增量授权）。写管线的形状沿用 [ADR-0218](./0218-bot-write-action-pipeline.md)；资金写的闸、审批档位、委托授权（ADR-0217）与手机确认（ADR-0201 / ADR-0207）不变。读过第三方内容后的自治程度归 [读过 connector 内容后资金写与对外写还能自治多少](https://linear.app/forsigner/issue/SIGLA-2368)，本 ADR 只说在它定之前沿用现行污染规则；已由 [ADR-0292](./0292-tainted-run-autonomy-funds-never-own-write-additive-inert.md) 定稿，§5 第 4 条按它修订。

依据：[竞品 connector 架构调研](https://github.com/berthlab/berth/blob/research/connector-competitors/docs/research/connector-competitors.md)（SIGLA-2362）的「读写分级 / 审批」与「后台任务」两栏。

## Context

ADR-0288 把对外写（发邮件、写 Notion、发帖）定为一种新的影响级别，没有定它怎么审批。要回答五件事：影响级别由谁说了算；对外写有几种确认方式；按什么粒度给 bot 授权；确认卡长什么样；它和资金写的闸、手机确认怎么分开。

竞品的做法：

- **Claude** 让 MCP annotation 直接决定权限：只读免确认，destructive 次次确认。**OpenAI** 警告「标了只读也可能写」，annotation 只用来呈现；ChatGPT 的自加 MCP 新 action 默认关闭，批准后冻结。
- **ChatGPT** 给用户四档：Always ask / Allow read / Allow low-risk / Allow all（最后一档标 elevated risk），2026-09 起默认 Allow low-risk。
- **Meta Muse** 把 tool 分成 read / write / sensitive write。sensitive write（付款、发邮件）每次都问，不能设 Always allow；「Allow once」绑定当次展示的确切参数。
- **MausBot** 另做一个「对外发送」分类器，按 bot 设 Sending on your behalf = ask | allow，默认 ask；自加 MCP 永不预批。
- **Grok Bot** 的 routine 与后台工作发的邮件一律停在草稿，后台卡片 30 分钟过期。

这些做法有三点共识：分级以服务端为准；「发给别人」比「写进自己的空间」危险得多，前者不给 Always allow；授权按 bot 给。

Sigla 的情况：资金写已有完整的写管线（意图 → 策略闸 → 审批 → 执行账本 → 审计）和两档审批档位；调松资金权限只能在手机上做。对外写不动资金，但发出去收不回，选错账号也是事故。

## Decision

### 1. 影响级别只由 Sigla 清单决定

- 每个 tool 的影响级别写在 Sigla 的 Connector 清单里（ADR-0288 §1）。运行时只认清单，不看 MCP annotation。
- **官方目录**（native 或 MCP 实现）：由 Sigla 逐个 tool 标注，进代码评审。
- **所有者自加 MCP**：冻结清单时每个 tool 的初值一律是**对外写·发出**（§2），不论 annotation 怎么写。`readOnlyHint: true` 只在批准界面上显示为「server 声称只读」。所有者可以逐个 tool 把级别改为只读或自有写，改动记审计事件。永远不能是资金写（ADR-0288 §3 装配期断言）。复核界面与 diff 重批的细则归 [所有者自加远端 MCP 的边界](https://linear.app/forsigner/issue/SIGLA-2369)。
- **一个 tool 一个级别**。会按参数跨级别的 tool 必须拆开，例如日历「建事件」与「邀请参会人」拆成两个 tool。目录不收读写混合的万能 tool 和任意 HTTP 代理 tool（Claude 目录同规则）。

### 2. 对外写分两类：自有写与发出

清单里每个对外写 tool 必须标明属于哪一类：

| 类 | 判据 | 例子 |
|---|---|---|
| **自有写**（`own`） | 只写进所有者自己的空间，别人看不到（除非所有者自己分享过那个空间），在对方服务里能撤销或改回 | 建 / 改 Notion 页、建 Drive 文件、建没有参会人的日历事件、存 Gmail 草稿、打标签、发 Telegram 消息给所有者自己 |
| **发出**（`send`） | 会到达所有者以外的人或公开可见，发了收不回 | 发邮件、发帖、给别人发消息、发会议邀请、在共享频道评论 |

判据是「会不会到达所有者以外的人」，不按 HTTP 动词，也不按服务名。收件人被 tool 固定为所有者本人的，算自有写。判不清的一律算发出。

### 3. 按 bot × 连接授予

- **连接授予**：每个（bot, 连接）一条，取值 `off | read | write`。不需要连接的 connector（公开数据）按（bot, connector）记，只有 `off | read`。
- `off`：这个 bot 看不到该连接的任何 tool，也不出现在它的连接名单里。`read`：只暴露只读 tool。`write`：读写 tool 都暴露。
- 多个连接时 tool 的 `connection` 枚举（ADR-0288 §5）只列该 bot 授予了对应级别的连接。一个 bot 不能用工作邮箱发信，就把工作邮箱对它设为 `read`。
- **对外写的确认方式**是 `write` 授予上的一个附加项：`ask`（每次确认，默认）或 `auto_own`（自有写自动执行）。**发出永远逐次确认，没有任何开关能改**。没有「全自动」这一档。
- **HL 也走同一套授予**，取代 ADR-0221 §4 的「启用的 venue」：HL 连接对 bot 授予 `off | read | write`。`write` 只表示这个 bot 能造交易写意图；能不能自动执行仍完全由交易策略的审批档位与策略闸决定（SIGLA-1833），确认方式附加项对 HL 不适用。新 bot 的 HL 授予由模板给默认值，沿用现状为 `write`。
- **默认值**：新建连接时，「连接」页让所有者勾选给哪些 bot，默认全部勾为 `read`；`write` 永不是默认。新建 bot 时，模板给 HL 的默认授予，其余连接默认 `read`。
- **调整不限端**：授予的升降、确认方式的切换，三端都能做。手机专属只保留给资金权限（解除 kill switch、切闸内自动、调高额度、委托授权的签与交），对外写不动资金，不加这道门。
- Routine 用它所属 bot 的授予，不另设开关；bot 与 Routine 只能比所有者设置更严这一原则不变。

### 4. 开写与增量授权：在打开 `write` 的那一端、那一刻发起

- 所有者把某个连接对某个 bot 设为 `write` 时，服务端检查该连接已授予的 scope 是否覆盖这个 connector 写 tool 所需的 scope。不够就**在同一个操作里**发起增量授权（ADR-0289 §4 的授权流，Google 带 `include_granted_scopes=true`），从所有者正在操作的那一端走：mobile 用系统认证会话，web 用弹窗，桌面用系统浏览器。
- 授权回调成功后授予才落为 `write`；取消或失败则保持原级别。所需 scope 已经够（另一个 bot 已经开过写）就直接生效。
- 聊天里，模型只看得到授予级别以内的 tool，系统提示里的连接名单标出每个连接对本 bot 的授予级别。所有者要 bot 做一件需要更高授予的事时，模型调核心层的 `propose_connection_grant(connection, level)`，生成一张**持久变更**确认卡（ADR-0218 的 `persistent_change`，24 h）。批准那一端在批准时走上面的同一套检查，必要时就地发起增量授权。Routine 来源的 Run 不挂这个 tool（同其他 propose 类 tool）。
- 授予已是 `write`、但 scope 后来在对方被收回时，调用返回 `connection_needs_scope` 与补授权卡（ADR-0289 §5），不降授予。

### 5. 对外写走同一条写管线

```
写 tool → 对外写意图 → 对外写闸 → 审批（external_write）→ 执行 → 回执卡
```

- **对外写意图**：`{ connector, connection, tool, args }`。参数按清单 schema 规范化后取哈希，作为意图身份；参数一变就是另一个意图（同 ADR-0218）。
- **对外写闸**是纯函数，结论为 `allow / needs_approval / deny`。按顺序判：
  1. 连接授予不是 `write`，或连接不可用：`deny`（正常情况下这种 tool 不会暴露，这一条是兜底）。
  2. 发出：`needs_approval`。
  3. 自有写，且确认方式为 `ask`：`needs_approval`。
  4. 自有写，且 `auto_own`：以下任一成立即 `needs_approval`，否则 `allow`。
     - 本 Run 是污染 Run，且 tool 不是追加型、或写入内容不惰性、或本 Run 污染下已自动写满 10 次（[ADR-0292](./0292-tainted-run-autonomy-funds-never-own-write-additive-inert.md) §6 修订，原为「污染即转人审」）。
     - 模型来源不是 `preset`（ADR-0241 §5）。
     - 该（bot, 连接）当日自动写次数已到上限。上限缺省 100，进 KV `BOT_CONFIG`，到上限转人审，不拒。
- **审批**：新增 `ApprovalKind = "external_write"`，绑定意图哈希。聊天来源与 Routine 来源时长都缺省 24 h，清单可以给单个 tool 声明更短的时长。三端都能批准与拒绝。批准执行的是存下来的那份意图；批准时重跑一次闸（授予可能已被收回）。
- **执行账本**同 ADR-0218：发请求前一刻置 `submitted`。对方提供幂等键的就用审批 id 派生；DO 被驱逐、中途断开后起来的尝试记为 `unresolved`，**永不重发**。回执卡写明结果未知，并告诉所有者去对方服务里核对（例如 Gmail「已发送」）。
- **审计事件**：意图、闸结论、谁在哪端批准（含编辑过的字段）、执行结果。只记对方返回的对象 id 作引用，不存正文。
- kill switch 属于交易策略，仍只拦资金写。对外写的急停手段是把授予降为 `read` 或 `off`。降级立即生效，已挂的确认卡在批准时重跑闸被拒。

### 6. 确认卡

- 卡按存下来的意图渲染，不用模型复述。卡上必须显示：connector、**连接别名与外部账号**（例如 `work · alice@corp.com`）、动作、全部参数。发出类卡用醒目样式标「将发给他人，发出后无法撤回」。
- **官方目录 tool** 在清单里声明专用的 card kind（`gmail.send` 显示发件账号、收件人 / 抄送 / 密送、主题、正文全文、附件名）。清单可以声明可编辑字段（收件人、主题、正文），所有者改完再批准即执行改过的意图，审计记下原值与改后值（[ADR-0299](./0299-connector-content-retention-audit-and-restricted-data-models.md) §6 修订：只记收件人类字段的原值与改后值、被编辑过的字段与正文哈希，不存主题与正文）。
- **自加 MCP** 统一用 `mcp.write` 通用卡：显示 server host、tool 名、server 给的 description（按 untrusted 内容展示）、完整参数 JSON。不可编辑，不渲染 server 提供的 UI。
- 按钮：发出类只有「拒绝 / 批准」。自有写类多一个「批准，并让此 bot 在这个连接上自动执行自有写」（即把确认方式切成 `auto_own`）；卡来自污染 Run 时不显示这个按钮，避免注入内容诱导所有者放权。
- Routine 来源的卡挂在该 Run 的线程消息上，并推一条定位到它的通知（同 SIGLA-1835）。

### 7. 与资金写的分界

| | 资金写 | 对外写·发出 | 对外写·自有写 |
|---|---|---|---|
| 只存在于 | `kind: venue` 的官方清单 | 任何清单 | 任何清单 |
| 授予 | （bot, HL 连接）`write` | （bot, 连接）`write` | （bot, 连接）`write` |
| 能否自动执行 | 由交易策略的审批档位、策略闸、Routine 自动下单四条件决定 | 永不 | 确认方式为 `auto_own` 且过对外写闸 |
| 调松在哪端 | 只在手机 | 无可调 | 三端 |
| 审批时长 | 聊天 5 min / Routine 30 min（报价会过时） | 24 h，清单可更短 | 24 h，清单可更短 |
| 签名 | 委托 key，在（venue, 网络）串行队列里签 | 无，`ConnectorHttp` 携带连接凭据 | 同左 |

## Considered Options

- **信任 MCP annotation 决定权限（Claude 的做法）**：否决。OpenAI 自己警告标了只读也可能写；Sigla 已经在 ADR-0288 定了清单才是契约。
- **对外写只有一档，统一一个确认开关（MausBot 的 ask / allow）**：否决。存 Notion 草稿和给客户发邮件的代价不对称，一个开关只能二选一：要么写 Notion 也次次问，要么发邮件也能自动。
- **发出也允许「总是允许」或低风险自动（ChatGPT 的 Allow low-risk）**：否决。发出收不回，选错连接也是事故；交易员的 bot 大量时间在 Routine 里无人值守。Muse 的 sensitive write 不可 Always allow 与 Grok Bot 后台邮件只停草稿，都指向同一结论。
- **Routine 里的对外写只出草稿（Grok Bot）**：否决作为通则。草稿只覆盖邮件，覆盖不了发帖、消息与 MCP；待确认卡已经做到「人按了才发」，还能编辑，并且三端都能批。connector 自己提供草稿 tool 的（存 Gmail 草稿），那个 tool 本身就是自有写，可以自动。
- **按（bot, connector）授予而不是按连接**：否决。同一 connector 的两个账号（工作 / 个人）风险不同，「这个 bot 能读工作邮箱但只能用个人邮箱发」只有按连接才表达得了。
- **连接是账号级、名下所有 bot 都能用（Grok Bot）**：否决。所有者的多个 bot 职能不同（ADR-0221 的职能说明），最小权限要求逐个授予。
- **开写的调整只允许在手机上做（同资金权限）**：否决。手机专属保护的是资金；发出每次都要人批，`auto_own` 只能写所有者自己的空间，再加一道手机门只是增加摩擦。
- **把未授予的写 tool 照样暴露，调用时返回「未授予」**：否决。白占上下文（SIGLA-2373 的预算问题），还诱导模型反复试探；改用 `propose_connection_grant` 确认卡，所有者一键升级。
- **把对外写也纳入交易策略的 kill switch**：否决。kill switch 是资金的急停，语义要单纯；对外写已有逐连接降级，降级立即生效。

## Consequences

- `ToolEffect` 新增 `external_write`；清单的 tool 事实表新增 `externalWriteClass: "own" | "send"`（对外写必填，其余不得有），可选 `cardKind`、`editableFields`、`approvalTtlMs`、`requiredScopes`。注册表断言：对外写必有类；资金写只在 `kind: venue`。
- `ApprovalKind` 新增 `external_write`；`ApprovalService` 的时长表、执行表、回执补上这一种。新增对外写闸纯函数与执行账本的对外写分支。
- 所有者 DO SQLite 新增 `connection_grants`（bot_id, connection_id 或 connector_id, level, write_mode, 更新时间）；`bots` 表上的启用 venue 字段删除，由 HL 连接的授予取代。无存量用户，不留兼容列。
- 新增核心层 tool `propose_connection_grant`（`persistent_change`）、通用卡 `mcp.write`、错误码无新增（复用 `connection_unavailable` / `connection_needs_scope`）。
- 新增客户端端点：列出 / 修改连接授予；修改时可能返回「需增量授权」并携带授权 URL。三端的界面归 [「连接」页与授权流（三端）](https://linear.app/forsigner/issue/SIGLA-2371)。
- 系统提示的连接名单要带授予级别与确认方式；tool 暴露按授予过滤，和 SIGLA-2373 的预算方案一起实现。
